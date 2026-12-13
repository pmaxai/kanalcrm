import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import type { TestProject } from 'vitest/node';
import type { DatabaseConfig } from '../../src/config.js';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: DatabaseConfig;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('no free port'));
      });
    });
  });
}

/** Starts a throwaway PostgreSQL 18 for the whole test run. No Docker needed. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const databaseDir = await mkdtemp(join(tmpdir(), 'kanalcrm-pg-'));
  // PostgreSQL refuses to run as root; embedded-postgres then uses a dedicated user, who needs access.
  const runningAsRoot = process.getuid?.() === 0;
  if (runningAsRoot) await chmod(databaseDir, 0o777);

  const port = await freePort();
  const password = 'test-only';
  const server = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'postgres',
    password,
    persistent: false,
    createPostgresUser: runningAsRoot,
    onLog: () => undefined,
  });
  await server.initialise();
  await server.start();

  project.provide('postgres', {
    host: '127.0.0.1',
    port,
    database: 'postgres',
    user: 'postgres',
    password,
  });

  return async () => {
    await server.stop();
    await rm(databaseDir, { recursive: true, force: true });
  };
}
