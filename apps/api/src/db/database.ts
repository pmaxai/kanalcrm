import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { DatabaseConfig } from '../config.js';
import type { Database } from './schema.js';

// DATE columns stay "YYYY-MM-DD" strings. As JS Date they would shift with the server's time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

/** A connection PostgreSQL ended while it waited in the pool; code and message only. */
export type ConnectionError = Error & { code?: string };

function logToConsole(error: ConnectionError) {
  console.error(
    `Datenbankverbindung im Pool getrennt (${error.code ?? 'ohne Code'}): ${error.message}`,
  );
}

export function createDatabase(
  config: DatabaseConfig,
  onConnectionError: (error: ConnectionError) => void = logToConsole,
): Kysely<Database> {
  const pool = new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: 10,
    connectionTimeoutMillis: 2000,
  });
  // PostgreSQL may end an idle connection, e.g. on a restart. Without a listener the pool's
  // 'error' event would end the process; the pool opens a new connection for the next query.
  pool.on('error', onConnectionError);
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

export async function isDatabaseReachable(db: Kysely<Database>): Promise<boolean> {
  try {
    await sql`SELECT 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}
