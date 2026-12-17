import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { buildApp, redactedLogging } from '../src/app.js';
import { createMigratedDatabase } from './helpers/database.js';
import { createTestSigner } from './helpers/tokens.js';

describe('logging', () => {
  it('keeps tokens and personal data out of the logs', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });

    const signer = await createTestSigner();
    const database = await createMigratedDatabase();
    const db = database.db;
    const app = buildApp({
      db,
      verifyToken: signer.verifier,
      logger: { level: 'trace', stream, ...redactedLogging },
    });

    const token = await signer.sign({ email: 'person@example.test', name: 'Erika Beispiel' });
    await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } });
    await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: 'Bearer kaputt-123' },
    });
    const ticket = 'T'.repeat(43);
    await app.inject({ method: 'GET', url: `/media-tickets/${ticket}/content?download=true` });
    await app.close();
    await database.drop();

    const log = lines.join('');
    expect(lines.length).toBeGreaterThan(0);
    expect(log).not.toContain(token);
    expect(log).not.toContain('kaputt-123');
    expect(log).not.toContain('person@example.test');
    expect(log).not.toContain('Erika Beispiel');
    expect(log).not.toContain(ticket);
    expect(log).toContain('/media-tickets/[entfernt]/content');
  });
});
