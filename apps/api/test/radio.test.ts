import { randomBytes } from 'node:crypto';
import { createServer, constants, type IncomingHttpHeaders } from 'node:http2';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { apnsSender, type PushToTalkSender } from '../src/radio/apns.js';
import type { RadioServer } from '../src/radio/token.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented values only; the secret is made per run, like in the CI stack. */
const SERVER: RadioServer = {
  url: 'wss://crm.example.test/funk',
  apiKey: 'kanalcrm-test',
  apiSecret: randomBytes(24).toString('hex'),
};
const NOW = new Date('2026-12-18T08:00:00Z');
const token = (digit: string) => digit.repeat(64);

/** Stands in for Apple: keeps what would have been pushed, and forgets some tokens. */
class FakePush implements PushToTalkSender {
  calls: { tokens: string[]; payload: Record<string, unknown> }[] = [];
  gone = new Set<string>();

  async send(tokens: string[], payload: Record<string, unknown>) {
    this.calls.push({ tokens: [...tokens].sort(), payload });
    return {
      sent: tokens.filter((value) => !this.gone.has(value)).length,
      gone: tokens.filter((value) => this.gone.has(value)),
    };
  }
}

describe('Funk, Kanal Zentrale', () => {
  let signer: TestSigner;
  let database: TestDatabase;
  let app: FastifyInstance;
  let push: FakePush;
  let as: ReturnType<typeof requestAs>;
  let colleague: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    // A second technician whose iPhone has the radio on; invented.
    colleague = (
      await database.db
        .insertInto('app_user')
        .values({
          subject: 'sub-kollege',
          username: 'kollege',
          name: 'Karl Kollege',
          roles: ['technician'],
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    push = new FakePush();
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => NOW,
      mail: { sender: undefined },
      radio: SERVER,
      pushToTalk: push,
    });
    as = requestAs(app, signer);
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  it('gibt Disposition und Technikern einen kurzen Zugang zum Kanal, sonst niemandem', async () => {
    const response = await as('dispatcher', 'POST', '/radio/channels/central/token');
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/radio/channels/{channelId}/token', 'post', response);
    const body = response.json() as { token: string; url: string; expiresAt: string };
    expect(body.url).toBe('wss://crm.example.test/funk');
    expect(body.expiresAt).toBe('2026-12-18T08:10:00.000Z');
    const { payload } = await jwtVerify(body.token, new TextEncoder().encode(SERVER.apiSecret), {
      issuer: SERVER.apiKey,
      currentDate: NOW,
    });
    expect(payload).toMatchObject({
      name: 'disponentin',
      video: {
        room: 'central',
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishData: false,
        canPublishSources: ['microphone'],
      },
    });
    expect(payload.sub).toMatch(/^[0-9a-f-]{36}$/);

    expect((await as('technician', 'POST', '/radio/channels/central/token')).statusCode).toBe(201);
    for (const who of ['accounting', 'management', 'admin', 'nobody'] as const) {
      expect((await as(who, 'POST', '/radio/channels/central/token')).statusCode).toBe(403);
    }
    expect((await as('dispatcher', 'POST', '/radio/channels/team/token')).statusCode).toBe(400);
  });

  it('weckt beim Sprechen alle anderen mit eingeschaltetem Funk, nur mit dem Namen des Sprechers', async () => {
    await database.db
      .insertInto('radio_listener')
      .values({ push_token: token('c'), user_id: colleague, channel_id: 'central', joined_at: NOW })
      .execute();
    const join = await as('technician', 'POST', '/radio/channels/central/listeners', {
      pushToken: token('a'),
    });
    expect(join.statusCode).toBe(201);
    expectMatchesContract('/radio/channels/{channelId}/listeners', 'post', join);
    // Twice changes nothing; a second device counts as its own.
    await as('technician', 'POST', '/radio/channels/central/listeners', { pushToken: token('a') });
    await as('technician', 'POST', '/radio/channels/central/listeners', { pushToken: token('b') });
    expect(
      (
        await as('dispatcher', 'POST', '/radio/channels/central/listeners', {
          pushToken: token('d'),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await as('technician', 'POST', '/radio/channels/central/listeners', { pushToken: 'xyz' }))
        .statusCode,
    ).toBe(400);

    const status = await as('dispatcher', 'GET', '/radio');
    expectMatchesContract('/radio', 'get', status);
    expect(status.json()).toEqual({
      enabled: true,
      pushEnabled: true,
      url: 'wss://crm.example.test/funk',
      channels: [
        {
          id: 'central',
          name: 'Zentrale',
          listeners: [
            { user: { id: colleague, displayName: 'Karl Kollege' }, devices: 1 },
            { user: { id: expect.any(String), displayName: 'techniker' }, devices: 2 },
          ],
        },
      ],
    });

    // The technician speaks: only the colleague is woken, not the speaker's own devices.
    const woken = await as('technician', 'POST', '/radio/channels/central/wake');
    expect(woken.statusCode).toBe(200);
    expectMatchesContract('/radio/channels/{channelId}/wake', 'post', woken);
    expect(woken.json()).toEqual({ woken: 1 });
    expect(push.calls).toEqual([
      {
        tokens: [token('c')],
        payload: { aps: {}, channel: 'central', activeSpeaker: 'techniker' },
      },
    ]);

    // The dispatcher speaks: everyone; tokens Apple no longer knows are forgotten.
    push.gone.add(token('b'));
    expect((await as('dispatcher', 'POST', '/radio/channels/central/wake')).json()).toEqual({
      woken: 2,
    });
    expect(push.calls[1]?.tokens).toEqual([token('a'), token('b'), token('c')]);
    const left = await database.db.selectFrom('radio_listener').select('push_token').execute();
    expect(left.map((row) => row.push_token).sort()).toEqual([token('a'), token('c')]);

    // Switched off: no more pushes. Only one's own devices; unknown tokens change nothing.
    expect(
      (await as('technician', 'DELETE', `/radio/channels/central/listeners/${token('c')}`))
        .statusCode,
    ).toBe(204);
    expect(
      (await as('technician', 'DELETE', `/radio/channels/central/listeners/${token('a')}`))
        .statusCode,
    ).toBe(204);
    await as('dispatcher', 'POST', '/radio/channels/central/wake');
    expect(push.calls[2]?.tokens).toEqual([token('c')]);

    // Nothing about who spoke when is kept.
    const audit = await database.db
      .selectFrom('audit_log')
      .select('action')
      .where('action', 'like', 'radio%')
      .execute();
    expect(audit).toEqual([]);
  });

  it('lässt ein gesperrtes iPhone mit seinem Geräteschlüssel funken, nur solange der Funk an ist', async () => {
    await database.db
      .insertInto('radio_listener')
      .values({ push_token: token('c'), user_id: colleague, channel_id: 'central', joined_at: NOW })
      .execute();
    const joined = await as('technician', 'POST', '/radio/channels/central/listeners', {
      pushToken: token('a'),
    });
    const { deviceKey } = joined.json() as { deviceKey: string };
    expect(deviceKey).toMatch(/^[\w-]{43}$/);
    // Only its SHA-256 is kept.
    const stored = await database.db.selectFrom('radio_listener').select('key_sha256').execute();
    expect(JSON.stringify(stored)).not.toContain(deviceKey);

    const device = (url: string, key = deviceKey) =>
      app.inject({ method: 'POST', url, payload: { deviceKey: key } });
    const access = await device('/radio/device/token');
    expect(access.statusCode).toBe(201);
    expectMatchesContract('/radio/device/token', 'post', access);
    const { payload } = await jwtVerify(
      (access.json() as { token: string }).token,
      new TextEncoder().encode(SERVER.apiSecret),
      { currentDate: NOW },
    );
    expect(payload).toMatchObject({ name: 'techniker', video: { room: 'central' } });
    const woken = await device('/radio/device/wake');
    expect(woken.statusCode).toBe(200);
    expectMatchesContract('/radio/device/wake', 'post', woken);
    expect(push.calls.at(-1)).toEqual({
      tokens: [token('c')],
      payload: { aps: {}, channel: 'central', activeSpeaker: 'techniker' },
    });

    // Joining again gives a new key; the old one stops working.
    const again = await as('technician', 'POST', '/radio/channels/central/listeners', {
      pushToken: token('a'),
    });
    const renewed = (again.json() as { deviceKey: string }).deviceKey;
    expect((await device('/radio/device/token')).statusCode).toBe(404);
    expect((await device('/radio/device/token', renewed)).statusCode).toBe(201);
    expect((await device('/radio/device/token', 'kurz')).statusCode).toBe(400);

    // Without the role technician, the key opens nothing.
    await database.db
      .updateTable('app_user')
      .set({ roles: [] })
      .where('username', '=', 'techniker')
      .execute();
    expect((await device('/radio/device/wake', renewed)).statusCode).toBe(404);
    await database.db
      .updateTable('app_user')
      .set({ roles: ['technician'] })
      .where('username', '=', 'techniker')
      .execute();

    // Switched off on the device itself, without the sign-in; the key is gone with the device.
    const left = await device('/radio/device/leave', renewed);
    expect(left.statusCode).toBe(204);
    expect((await device('/radio/device/wake', renewed)).statusCode).toBe(404);
    expect((await device('/radio/device/leave', renewed)).statusCode).toBe(204);
    const listeners = await database.db.selectFrom('radio_listener').select('push_token').execute();
    expect(listeners).toEqual([{ push_token: token('c') }]);

    // Switched off with the sign-in, the key is gone as well.
    const third = await as('technician', 'POST', '/radio/channels/central/listeners', {
      pushToken: token('a'),
    });
    await as('technician', 'DELETE', `/radio/channels/central/listeners/${token('a')}`);
    const thirdKey = (third.json() as { deviceKey: string }).deviceKey;
    expect((await device('/radio/device/wake', thirdKey)).statusCode).toBe(404);
  });

  it('gibt ohne Medienserver keinen Zugang und weckt ohne Push niemanden', async () => {
    const without = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => NOW,
      mail: { sender: undefined },
    });
    try {
      const request = requestAs(without, signer);
      expect((await request('technician', 'GET', '/radio')).json()).toMatchObject({
        enabled: false,
        pushEnabled: false,
      });
      expect(
        (await request('technician', 'POST', '/radio/channels/central/token')).statusCode,
      ).toBe(503);
      expect((await request('technician', 'POST', '/radio/channels/central/wake')).statusCode).toBe(
        503,
      );
    } finally {
      await without.close();
    }
    const noPush = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => NOW,
      mail: { sender: undefined },
      radio: SERVER,
    });
    try {
      const request = requestAs(noPush, signer);
      expect((await request('dispatcher', 'POST', '/radio/channels/central/wake')).json()).toEqual({
        woken: 0,
      });
    } finally {
      await noPush.close();
    }
  });

  it('schickt Apples Push-to-Talk über HTTP/2 mit eigenem Schlüssel und vergisst unbekannte Geräte', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
    const pem = await exportPKCS8(privateKey);
    const verifyKey = await importSPKI(await exportSPKI(publicKey), 'ES256');
    const received: { headers: IncomingHttpHeaders; body: string }[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received.push({ headers: request.headers, body: Buffer.concat(chunks).toString() });
        const path = String(request.headers[constants.HTTP2_HEADER_PATH]);
        if (path.endsWith(token('b'))) {
          response.writeHead(410, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ reason: 'Unregistered' }));
        } else if (path.endsWith(token('e'))) {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ reason: 'BadDeviceToken' }));
        } else if (path.endsWith(token('f'))) {
          response.writeHead(500);
          response.end();
        } else {
          response.writeHead(200);
          response.end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const sender = apnsSender(
        {
          privateKey: pem,
          keyId: 'ABC123DEFG',
          teamId: 'TEAM123456',
          topic: 'com.antalyse.kanalcrm.voip-ptt',
          url: `http://127.0.0.1:${port}`,
        },
        () => NOW,
      );
      const result = await sender.send([token('a'), token('b'), token('e'), token('f')], {
        aps: {},
        activeSpeaker: 'Disposition',
      });
      expect(result).toEqual({ sent: 1, gone: [token('b'), token('e')] });
      expect(received).toHaveLength(4);
      const [first] = received;
      expect(first?.headers).toMatchObject({
        ':method': 'POST',
        'apns-push-type': 'pushtotalk',
        'apns-topic': 'com.antalyse.kanalcrm.voip-ptt',
        'apns-priority': '10',
      });
      expect(JSON.parse(first?.body ?? '{}')).toEqual({ aps: {}, activeSpeaker: 'Disposition' });
      const bearer = String(first?.headers.authorization).replace(/^bearer /, '');
      const { payload, protectedHeader } = await jwtVerify(bearer, verifyKey, {
        currentDate: NOW,
      });
      expect(protectedHeader).toMatchObject({ alg: 'ES256', kid: 'ABC123DEFG' });
      expect(payload.iss).toBe('TEAM123456');
      expect(await sender.send([], {})).toEqual({ sent: 0, gone: [] });
    } finally {
      server.close();
    }
  });
});
