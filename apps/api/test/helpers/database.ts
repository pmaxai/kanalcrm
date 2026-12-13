import { randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import pg from 'pg';
import { inject } from 'vitest';
import type { DatabaseConfig } from '../../src/config.js';
import { createDatabase } from '../../src/db/database.js';
import { migrateToLatest } from '../../src/db/migrate.js';
import type { Database } from '../../src/db/schema.js';

export interface TestDatabase {
  config: DatabaseConfig;
  db: Kysely<Database>;
  drop: () => Promise<void>;
}

async function admin<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client(inject('postgres'));
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Creates an empty database of its own for one test file, so tests never share state. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `crm_test_${randomBytes(6).toString('hex')}`;
  await admin((client) => client.query(`CREATE DATABASE ${name}`));
  const config: DatabaseConfig = { ...inject('postgres'), database: name };
  const db = createDatabase(config);
  return {
    config,
    db,
    drop: async () => {
      await db.destroy();
      await admin((client) => client.query(`DROP DATABASE ${name} WITH (FORCE)`));
    },
  };
}

/** Like createTestDatabase, with all migrations applied: the state the API has after its start. */
export async function createMigratedDatabase(): Promise<TestDatabase> {
  const database = await createTestDatabase();
  await migrateToLatest(database.db);
  return database;
}

/** A database configuration that points to a port where nothing listens. */
export function unreachableDatabase(): Kysely<Database> {
  return createDatabase({ ...inject('postgres'), port: 1 });
}
