import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { HTTP_METHODS, contract } from './helpers/contract.js';
import { unreachableDatabase } from './helpers/database.js';
import { createTestSigner } from './helpers/tokens.js';

describe('OpenAPI contract', () => {
  it('has a route in the API for every operation in the contract', async () => {
    const { verifier } = await createTestSigner();
    const db = unreachableDatabase();
    const app = buildApp({ db, verifyToken: verifier });
    await app.ready();

    const missing: string[] = [];
    for (const [path, operations] of Object.entries(contract.paths)) {
      for (const method of HTTP_METHODS) {
        if (!operations[method]) continue;
        if (
          !app.hasRoute({ method: method.toUpperCase() as Uppercase<typeof method>, url: path })
        ) {
          missing.push(`${method.toUpperCase()} ${path}`);
        }
      }
    }

    expect(missing).toEqual([]);
    await app.close();
    await db.destroy();
  });
});
