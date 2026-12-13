import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { createForeignSigner, createTestSigner, type TestSigner } from './helpers/tokens.js';

describe('GET /me and token checks', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;

  beforeAll(async () => {
    database = await createMigratedDatabase();
    signer = await createTestSigner();
    app = buildApp({ db: database.db, verifyToken: signer.verifier });
  });
  afterAll(async () => {
    await app.close();
    await database.drop();
  });

  const getMe = (authorization?: string) =>
    app.inject({
      method: 'GET',
      url: '/me',
      headers: authorization === undefined ? {} : { authorization },
    });

  async function expectUnauthorized(authorization?: string): Promise<void> {
    const response = await getMe(authorization);
    expect(response.statusCode).toBe(401);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expectMatchesContract('/me', 'get', response);
  }

  it('returns the identity from a valid access token', async () => {
    const token = await signer.sign({ sub: 'user-42', preferred_username: 'max.muster' });

    const response = await getMe(`Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      subject: 'user-42',
      username: 'max.muster',
      name: 'Test Technikerin',
      email: 'technikerin@example.test',
      roles: [],
    });
    expectMatchesContract('/me', 'get', response);
  });

  it('leaves out name and email when the token has none', async () => {
    const token = await signer.sign({ name: undefined, email: undefined });
    const response = await getMe(`Bearer ${token}`);
    expect(response.statusCode).toBe(200);
    expect(Object.keys(response.json() as object).sort()).toEqual(['roles', 'subject', 'username']);
  });

  it('rejects a request without token', async () => {
    await expectUnauthorized();
  });

  it('rejects other authorization schemes', async () => {
    await expectUnauthorized('Basic dXNlcjpwYXNz');
  });

  it('rejects a malformed token', async () => {
    await expectUnauthorized('Bearer kein-gueltiges-token');
  });

  it('rejects an expired token', async () => {
    await expectUnauthorized(`Bearer ${await signer.sign({}, { expiresIn: '-5m' })}`);
  });

  it('rejects a token from another realm', async () => {
    const token = await signer.sign({}, { issuer: 'https://crm.test/auth/realms/master' });
    await expectUnauthorized(`Bearer ${token}`);
  });

  it('rejects a token for another audience', async () => {
    await expectUnauthorized(`Bearer ${await signer.sign({}, { audience: 'account' })}`);
  });

  it('rejects a token signed with a foreign key', async () => {
    const foreign = await createForeignSigner();
    await expectUnauthorized(`Bearer ${await foreign()}`);
  });

  it('rejects an ID token', async () => {
    await expectUnauthorized(`Bearer ${await signer.sign({ typ: 'ID' })}`);
  });

  it('rejects a token without username', async () => {
    await expectUnauthorized(`Bearer ${await signer.sign({ preferred_username: undefined })}`);
  });

  it('answers unknown paths with 401 when not signed in and 404 when signed in', async () => {
    const anonymous = await app.inject({ method: 'GET', url: '/gibt-es-nicht' });
    expect(anonymous.statusCode).toBe(401);

    const token = await signer.sign();
    const signedIn = await app.inject({
      method: 'GET',
      url: '/gibt-es-nicht',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(signedIn.statusCode).toBe(404);
    expect(signedIn.headers['content-type']).toContain('application/problem+json');
  });
});
