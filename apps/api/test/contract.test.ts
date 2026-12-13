import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { HTTP_METHODS, contract } from './helpers/contract.js';
import { unreachableDatabase } from './helpers/database.js';
import { createTestSigner } from './helpers/tokens.js';

/** Contract path "/users/{userId}/roles" as Fastify route "/users/:userId/roles". */
const toRoute = (path: string) => path.replace(/\{(\w+)\}/g, ':$1');

const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  HTTP_METHODS.filter((method) => item[method]).map((method) => ({
    key: `${method.toUpperCase()} ${toRoute(path)}`,
    method,
    path,
    operation: item[method] as unknown as { security?: unknown[]; 'x-roles'?: unknown },
  })),
);

describe('OpenAPI contract', () => {
  let app: FastifyInstance;
  const db = unreachableDatabase();

  beforeAll(async () => {
    const { verifier } = await createTestSigner();
    app = buildApp({ db, verifyToken: verifier });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await db.destroy();
  });

  it('has a route in the API for every operation in the contract', () => {
    const missing = operations
      .filter(
        ({ method, path }) =>
          !app.hasRoute({
            method: method.toUpperCase() as Uppercase<typeof method>,
            url: toRoute(path),
          }),
      )
      .map(({ key }) => key);
    expect(missing).toEqual([]);
  });

  it('declares x-roles for every operation that needs a login', () => {
    const undeclared = operations
      .filter(
        ({ operation }) => !(Array.isArray(operation.security) && operation.security.length === 0),
      )
      .filter(({ operation }) => operation['x-roles'] === undefined)
      .map(({ key }) => key);
    expect(undeclared).toEqual([]);
  });

  it('checks the same roles in the API as the contract states', () => {
    const fromContract = Object.fromEntries(
      operations.map(({ key, operation }) => [
        key,
        Array.isArray(operation.security) && operation.security.length === 0
          ? 'public'
          : operation['x-roles'],
      ]),
    );
    const fromApi = Object.fromEntries(
      operations.map(({ key }) => {
        const access = app.routeAccess.get(key);
        return [key, Array.isArray(access) ? [...access] : access];
      }),
    );
    expect(fromApi).toEqual(fromContract);
  });

  it('refuses to start with a route that declares no roles', async () => {
    const { verifier } = await createTestSigner();
    const other = buildApp({ db, verifyToken: verifier });
    expect(() => other.get('/ohne-rollen', async () => 'offen')).toThrow(/legt keine Rollen fest/);
    await other.close();
  });
});
