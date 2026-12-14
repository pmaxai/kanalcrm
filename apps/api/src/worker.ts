import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadWorkerConfig, type WorkerConfig } from './config.js';
import { createDatabase } from './db/database.js';
import { createGraphTransport } from './mail/graph.js';
import { sendDueMails, type WorkerLog } from './mail/worker.js';

/**
 * Worker: sends the queued mails over Microsoft 365. Runs as a container of its own from the API
 * image and only connects outwards (ADR 0015). The healthcheck looks at the heartbeat file.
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

while (!stop.signal.aborted) {
  await writeFile(HEARTBEAT_FILE, new Date().toISOString());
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

await db.destroy();
