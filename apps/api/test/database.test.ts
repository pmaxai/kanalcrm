import { sql } from 'kysely';
import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { createTestDatabase, type TestDatabase } from './helpers/database.js';

describe('Verbindungen zur Datenbank', () => {
  let database: TestDatabase | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    await database?.drop();
  });

  it('übersteht eine von PostgreSQL getrennte Verbindung im Pool', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    database = await createTestDatabase();
    await sql`SELECT 1`.execute(database.db);

    // Wie bei einem Neustart: PostgreSQL beendet die ungenutzte Verbindung des Pools.
    const admin = new pg.Client(inject('postgres'));
    await admin.connect();
    const ended = await admin.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [database.config.database],
    );
    await admin.end();
    expect(ended.rowCount).toBeGreaterThan(0);

    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    expect(String(logged.mock.calls[0]?.[0])).toMatch(
      /^Datenbankverbindung im Pool getrennt \(57P01\): /,
    );
    const { rows } = await sql<{ answer: number }>`SELECT 42 AS answer`.execute(database.db);
    expect(rows).toEqual([{ answer: 42 }]);
  });
});

describe('Logger für getrennte Verbindungen', () => {
  it('gibt API und Worker Code und Meldung, sonst nichts', async () => {
    const seen: { code?: string; message: string }[] = [];
    const config = { ...inject('postgres'), database: 'postgres' };
    const db = createDatabase(config, (error) =>
      seen.push({ code: error.code, message: error.message }),
    );
    try {
      const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(db);
      const admin = new pg.Client(inject('postgres'));
      await admin.connect();
      await admin.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid]);
      await admin.end();
      await vi.waitFor(() => expect(seen).toHaveLength(1));
      expect(seen[0]?.code).toBe('57P01');
    } finally {
      await db.destroy();
    }
  });
});
