import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createTestDatabase, unreachableDatabase, type TestDatabase } from './helpers/database.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createTestSigner } from './helpers/tokens.js';

describe('GET /health', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase();
  });
  afterAll(async () => {
    await database.drop();
  });

  it('reports ok without a token when the database is reachable', async () => {
    const { verifier } = await createTestSigner();
    const app = buildApp({ db: database.db, verifyToken: verifier });

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expectMatchesContract('/health', 'get', response);
    await app.close();
  });

  it('reports degraded with 503 when the database is unreachable', async () => {
    const { verifier } = await createTestSigner();
    const db = unreachableDatabase();
    const app = buildApp({ db, verifyToken: verifier });

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'degraded' });
    expectMatchesContract('/health', 'get', response);
    await app.close();
    await db.destroy();
  });
});
