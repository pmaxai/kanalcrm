import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadRegister, refreshLocations } from './addresses/register.js';
import { loadWorkerConfig, type WorkerConfig } from './config.js';
import { createDatabase } from './db/database.js';
import { osrmRouter, RoutingUnavailable } from './distances/osrm.js';
import { refreshRoutes } from './distances/visits.js';
import { createGraphTransport } from './mail/graph.js';
import { sendDueMails, type WorkerLog } from './mail/worker.js';
import { s3Storage } from './video-shares/storage.js';
import { syncVideoShares } from './video-shares/sync.js';

/**
 * Worker: sends the queued mails over Microsoft 365, copies videos of share links into the object
 * storage and deletes them again (ADR 0026), loads new releases of the BEV address
 * register, looks up the coordinates of properties, seats and branch offices (ADR 0020) and
 * calculates the distance of visits with the routing service (ADR 0021). Runs as a container of
 * its own from the API image and only connects outwards (ADR 0015). The healthcheck looks at the
 * heartbeat file, which a timer writes, so a long load of the register keeps it fresh.
 */
export const HEARTBEAT_FILE = '/tmp/kanalcrm-worker.alive';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'] as const;

/** JSON lines on stdout, like the API. Callers pass ids and codes only, never personal data. */
function createLog(level: WorkerConfig['logLevel']): WorkerLog {
  const threshold = LEVELS.indexOf(level);
  const write =
    (name: (typeof LEVELS)[number]) => (details: Record<string, unknown>, message: string) => {
      if (LEVELS.indexOf(name) < threshold) return;
      process.stdout.write(
        `${JSON.stringify({ level: name, time: new Date().toISOString(), msg: message, ...details })}\n`,
      );
    };
  return { info: write('info'), warn: write('warn'), error: write('error') };
}

const config = loadWorkerConfig();
const log = createLog(config.logLevel);
const db = createDatabase(config.database, (error) => {
  log.error({ error: { code: error.code, message: error.message } }, 'database connection ended');
});
const transport = config.graph ? createGraphTransport(config.graph) : undefined;
const stop = new AbortController();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    log.info({ signal }, 'shutting down');
    stop.abort();
  });
}

const shareStorage = config.shareStorage ? s3Storage(config.shareStorage) : undefined;

log.info(
  {
    mailSending: transport ? 'on' : 'off',
    routing: config.routingUrl ? 'on' : 'off',
    shareLinks: shareStorage ? 'on' : 'off',
  },
  transport ? 'worker started' : 'worker started, mail sending is not set up (MAIL_SENDER empty)',
);

const beat = () => writeFile(HEARTBEAT_FILE, new Date().toISOString()).catch(() => {});
await beat();
const heartbeat = setInterval(() => void beat(), 10_000);

/** Checks for a new release of the address register at most every hour. */
const REGISTER_CHECK_MS = 60 * 60 * 1000;
let registerCheckedAt = 0;

async function maintainAddresses(): Promise<void> {
  if (Date.now() - registerCheckedAt >= REGISTER_CHECK_MS) {
    registerCheckedAt = Date.now();
    await loadRegister(db, config.addressRegisterDir, log);
  }
  const looked = await refreshLocations(db);
  if (looked > 0) log.info({ addresses: looked }, 'locations looked up');
}

const router = config.routingUrl ? osrmRouter(config.routingUrl, 5000) : undefined;
/** After the routing service failed, the next try waits a minute, not just one round. */
const ROUTING_RETRY_MS = 60 * 1000;
let routingFailedAt = 0;

async function maintainRoutes(): Promise<void> {
  if (!router || Date.now() - routingFailedAt < ROUTING_RETRY_MS) return;
  try {
    const calculated = await refreshRoutes(db, router);
    if (calculated > 0) log.info({ visits: calculated }, 'distances calculated');
  } catch (error) {
    routingFailedAt = Date.now();
    // Only the kind of error: the coordinates belong to customers.
    if (error instanceof RoutingUnavailable) {
      log.warn({ error: { name: error.name, message: error.message } }, 'routing unavailable');
    } else {
      const { name } = error as Error;
      const code = (error as { code?: unknown }).code;
      log.error({ error: { name, code } }, 'distances not calculated');
    }
  }
}

while (!stop.signal.aborted) {
  try {
    await maintainAddresses();
  } catch (error) {
    // Database not migrated yet or files unreadable: try again later. No addresses in the log.
    const { name } = error as Error;
    const code = (error as { code?: unknown }).code;
    log.error({ error: { name, code } }, 'address register not maintained');
    // Next try in five minutes, not every round: a load is expensive.
    registerCheckedAt = Date.now() - REGISTER_CHECK_MS + 5 * 60 * 1000;
  }
  await maintainRoutes();
  if (shareStorage) {
    try {
      // Before the mails: a link ready now goes out in the same round.
      await syncVideoShares(db, shareStorage, log, { mediaDir: config.mediaDir });
    } catch (error) {
      const { name } = error as Error;
      const code = (error as { code?: unknown }).code;
      log.error({ error: { name, code } }, 'share links not processed');
    }
  }
  if (transport) {
    try {
      await sendDueMails(db, transport, log, undefined, { mediaDir: config.mediaDir });
    } catch (error) {
      // Database not reachable or not migrated yet: try again in the next round.
      const { name } = error as Error;
      const code = (error as { code?: unknown }).code;
      log.error({ error: { name, code } }, 'mail queue not processed');
    }
  }
  await sleep(config.pollSeconds * 1000, undefined, { signal: stop.signal }).catch(() => {});
}

clearInterval(heartbeat);
await db.destroy();
