import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadRegister, refreshPropertyLocations } from './addresses/register.js';
import { loadWorkerConfig, type WorkerConfig } from './config.js';
import { createDatabase } from './db/database.js';
import { createGraphTransport } from './mail/graph.js';
import { sendDueMails, type WorkerLog } from './mail/worker.js';

/**
 * Worker: sends the queued mails over Microsoft 365, loads new releases of the BEV address
 * register and looks up the coordinates of properties (ADR 0020). Runs as a container of its own
 * from the API image and only connects outwards (ADR 0015). The healthcheck looks at the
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

log.info(
  { mailSending: transport ? 'on' : 'off' },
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
  const looked = await refreshPropertyLocations(db);
  if (looked > 0) log.info({ properties: looked }, 'property locations looked up');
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
  if (transport) {
    try {
      await sendDueMails(db, transport, log);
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
