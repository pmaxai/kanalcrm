import { apnsSender } from './radio/apns.js';
import { buildApp, redactedLogging } from './app.js';
import { createTokenVerifier, remoteSigningKeys } from './auth.js';
import { loadConfig } from './config.js';
import { osrmRouter } from './distances/osrm.js';
import { createDatabase } from './db/database.js';
import { migrateToLatest } from './db/migrate.js';

const config = loadConfig();
// Logged by the app once it exists; until then nothing can end a pooled connection.
const db = createDatabase(config.database, (error) => {
  app.log.error(
    { error: { code: error.code, message: error.message } },
    'database connection ended',
  );
});

const app = buildApp({
  db,
  verifyToken: createTokenVerifier({
    issuer: config.oidc.issuer,
    audience: config.oidc.audience,
    keys: remoteSigningKeys(config.oidc.jwksUrl),
  }),
  initialAdmins: config.initialAdmins,
  mail: config.mail,
  // Short timeout: planning a visit waits for it; the worker catches up otherwise.
  router: config.routingUrl ? osrmRouter(config.routingUrl, 1500) : undefined,
  mediaDir: config.mediaDir,
  shareBucket: config.shareBucket,
  radio: config.radio,
  pushToTalk: config.apns ? apnsSender(config.apns) : undefined,
  logger: { level: config.logLevel, ...redactedLogging },
});

try {
  const applied = await migrateToLatest(db);
  app.log.info({ applied }, 'database migrations complete');
} catch (error) {
  app.log.fatal({ err: error }, 'database migrations failed');
  await db.destroy();
  process.exit(1);
}

await app.listen({ port: config.port, host: config.host });

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app
      .close()
      .then(() => db.destroy())
      .then(() => process.exit(0));
  });
}
