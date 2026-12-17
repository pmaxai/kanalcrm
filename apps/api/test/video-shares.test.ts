import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingMessage, SendResult } from '../src/mail/graph.js';
import { sendDueMails, type WorkerLog } from '../src/mail/worker.js';
import { shareBucket } from '../src/video-shares/bucket.js';
import { s3Storage, type ShareStorage } from '../src/video-shares/storage.js';
import { MAX_SHARE_ATTEMPTS, syncVideoShares } from '../src/video-shares/sync.js';
import { addMonths, expiryOf } from '../src/video-shares/validity.js';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import type { StaffMember } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const BUCKET = 'https://sos.example.test/kanalmax-freigaben';
const SENDER = 'buero@example.test';
const quietLog: WorkerLog = { info: () => {}, warn: () => {}, error: () => {} };
const clip = (size = 3000) => Buffer.concat([Buffer.from('....ftypisom'), randomBytes(size)]);
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

type Share = {
  id: string;
  url: string;
  mediaIds: string[];
  validity: string;
  expiresAt: string;
  status: string;
  mails: { recipient?: string; status: string }[];
};

/** Stands in for the object storage: keeps what the worker puts and removes. */
class FakeStorage implements ShareStorage {
  objects = new Map<string, { body: Buffer; contentType: string; size: number }>();
  removed: string[] = [];
  failing = false;

  async put(key: string, body: Readable | Buffer, contentType: string, size: number) {
    if (this.failing) {
      if (!Buffer.isBuffer(body)) body.destroy();
      throw Object.assign(new Error('unreachable'), { name: 'TimeoutError' });
    }
    const data = Buffer.isBuffer(body) ? body : Buffer.concat(await body.toArray());
    this.objects.set(key, { body: data, contentType, size });
  }

  async remove(keys: string[]) {
    for (const key of keys) {
      this.removed.push(key);
      this.objects.delete(key);
    }
  }
}

describe('Freigabelinks für Videos', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let mediaDir: string;
  let storage: FakeStorage;
  let sent: OutgoingMessage[];
  const transport = {
    send: async (message: OutgoingMessage): Promise<SendResult> => {
      sent.push(message);
      return { ok: true };
    },
  };

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    mediaDir = await mkdtemp(join(tmpdir(), 'media-'));
    storage = new FakeStorage();
    sent = [];
    t = await startInvoicing(signer, {
      mediaDir,
      mailSender: SENDER,
      shareBucket: shareBucket(BUCKET),
    });
  });
  afterEach(async () => {
    await t.close();
    await rm(mediaDir, { recursive: true, force: true });
  });

  /** A video registered and uploaded with a ticket, as the iPhone does it. */
  async function video(visitId: string, data: Buffer, phase = 'before') {
    const id = randomUUID();
    const registered = await t.as('technician', 'POST', `/visits/${visitId}/media`, {
      id,
      kind: 'video',
      phase,
      sha256: checksum(data),
      contentType: 'video/mp4',
      sizeBytes: data.length,
      capturedAt: '2026-12-14T09:30:00Z',
      durationSeconds: 754,
      device: 'iPhone17,1 · iOS 26.2',
    });
    expect(registered.statusCode).toBe(201);
    const ticket = await t.as('technician', 'POST', `/media/${id}/tickets`, { purpose: 'upload' });
    const uploaded = await t.app.inject({
      method: 'PUT',
      url: `/media-tickets/${(ticket.json() as { ticket: string }).ticket}/content`,
      headers: { 'content-type': 'video/mp4' },
      payload: data,
    });
    expect(uploaded.statusCode).toBe(200);
    return id;
  }
  const create = (visitId: string, body: object, who: StaffMember = 'technician') =>
    t.as(who, 'POST', `/visits/${visitId}/video-shares`, body);
  const created = async (visitId: string, body: object, who: StaffMember = 'technician') => {
    const response = await create(visitId, body, who);
    expect(response.statusCode).toBe(201);
    return response.json() as Share;
  };
  const list = async (visitId: string, who: StaffMember = 'dispatcher') => {
    const response = await t.as(who, 'GET', `/visits/${visitId}/video-shares`);
    expectMatchesContract('/visits/{visitId}/video-shares', 'get', response);
    return (response.json() as { items: Share[] }).items;
  };
  const sync = () => syncVideoShares(t.database.db, storage, quietLog, { mediaDir, now: t.now });
  const tokenOf = (share: Share) => share.url.split('/').at(-1) ?? '';
  const audit = async () =>
    (
      await t.database.db
        .selectFrom('audit_log')
        .select('action')
        .where('action', 'like', 'visit.video_share%')
        .orderBy('id')
        .execute()
    ).map((row) => row.action);

  it('macht einen Link auf ausgewählte Videos und kopiert sie mit einer Seite in den Objektspeicher', async () => {
    const { visitId } = await t.billedVisit();
    const first = clip();
    const firstId = await video(visitId, first);
    const secondId = await video(visitId, clip(), 'after');

    // Only uploaded videos of this visit; photos and other visits are no videos of it.
    expect((await create(visitId, { mediaIds: [randomUUID()] })).statusCode).toBe(400);
    expect((await create(visitId, { mediaIds: [] })).statusCode).toBe(400);
    const other = await t.billedVisit();
    expect((await create(other.visitId, { mediaIds: [firstId] }, 'dispatcher')).statusCode).toBe(
      400,
    );
    expect((await create(visitId, { mediaIds: [firstId] }, 'management')).statusCode).toBe(403);
    expect((await create(visitId, { mediaIds: [firstId] }, 'nobody')).statusCode).toBe(403);

    const response = await create(visitId, { mediaIds: [firstId] });
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/video-shares', 'post', response);
    const share = response.json() as Share;
    // Today, Montag 14.12.2026, plus 30 days by default: valid until the end of 13.01.2027.
    expect(share).toMatchObject({
      mediaIds: [firstId],
      validity: 'P30D',
      expiresAt: '2027-01-13T23:00:00.000Z',
      status: 'preparing',
      mails: [],
    });
    expect(share.url).toMatch(/^https:\/\/sos\.example\.test\/kanalmax-freigaben\/s\/[\w-]{43}$/);

    await sync();
    const token = tokenOf(share);
    expect([...storage.objects.keys()]).toEqual([`s/${token}/1.mp4`, `s/${token}`]);
    expect(storage.objects.get(`s/${token}/1.mp4`)).toEqual({
      body: first,
      contentType: 'video/mp4',
      size: first.length,
    });
    const page = storage.objects.get(`s/${token}`);
    expect(page?.contentType).toBe('text/html; charset=utf-8');
    const html = page?.body.toString('utf8') ?? '';
    for (const expected of [
      'Videos der Kanalkamera',
      'Beispiel Kanalservice',
      'Einsatz am 14.12.2026',
      'Dieser Link gilt bis 13.01.2027',
      `src="${token}/1.mp4"`,
      'Länge 12:34',
      `Prüfsumme (SHA-256): ${checksum(first)}`,
    ]) {
      expect(html).toContain(expected);
    }
    // No data of the customer and no other videos on a page anyone with the link can open.
    expect(html).not.toContain('Mieterin');
    expect(html).not.toContain('Testgasse');
    expect(html).not.toContain(secondId);
    expect(html).not.toContain('<script');

    const [listed] = await list(visitId);
    expect(listed).toMatchObject({ id: share.id, status: 'ready' });
    expect(await audit()).toEqual(['visit.video_share_created', 'visit.video_share_ready']);
  });

  it('schickt den Link erst, wenn die Videos kopiert sind; der Techniker nur an den Kunden', async () => {
    const { jobId, visitId } = await t.billedVisit();
    const id = await video(visitId, clip());

    expect(
      (await create(visitId, { mediaIds: [id], recipient: { kind: 'insurer' } })).statusCode,
    ).toBe(403);
    const share = await created(visitId, { mediaIds: [id], recipient: { kind: 'customer' } });
    // The app does not see the address of the customer.
    expect(share.mails).toEqual([{ status: 'queued', createdAt: expect.any(String) }]);
    expect((await list(visitId, 'technician'))[0]?.mails[0]?.recipient).toBeUndefined();
    expect((await list(visitId))[0]?.mails[0]?.recipient).toBe('mia@example.test');

    // Not before the copies are there.
    await sendDueMails(t.database.db, transport, quietLog, t.now);
    expect(sent).toEqual([]);
    await sync();
    await sendDueMails(t.database.db, transport, quietLog, t.now);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'mia@example.test',
      subject: expect.stringContaining('Videos zu Auftrag'),
      attachments: [],
    });
    expect(sent[0]?.body).toContain(share.url);
    expect(sent[0]?.body).toContain('ein Video der Kanalkamera vom Einsatz am 14.12.2026');
    expect(sent[0]?.body).toContain('Der Link gilt bis 13.01.2027');

    // The office sends anywhere; an insurer needs an insurance claim.
    const mail = (body: object, who: StaffMember = 'dispatcher') =>
      t.as(who, 'POST', `/video-shares/${share.id}/mails`, body);
    expect((await mail({ kind: 'other' })).statusCode).toBe(400);
    const noClaim = await mail({ kind: 'insurer' });
    expect(noClaim.statusCode).toBe(409);
    expect(noClaim.json()).toMatchObject({ title: 'Kein Versicherungsfall' });
    const other = await mail({ kind: 'other', email: 'gutachter@example.test' }, 'accounting');
    expect(other.statusCode).toBe(201);
    expectMatchesContract('/video-shares/{shareId}/mails', 'post', other);
    expect((other.json() as Share).mails.map((entry) => entry.recipient)).toEqual([
      'mia@example.test',
      'gutachter@example.test',
    ]);
    expect((await mail({ kind: 'other', email: 'x@example.test' }, 'technician')).statusCode).toBe(
      403,
    );

    const queued = await t.database.db
      .selectFrom('audit_log')
      .select('changes')
      .where('action', '=', 'visit.mail_queued')
      .execute();
    expect(queued.map((row) => (row.changes as { kind: string }).kind)).toEqual([
      'video_share',
      'video_share',
    ]);
    expect(jobId).toBeTruthy();
  });

  it('widerruft Links, hält wartende Mails zurück und löscht die Kopien, auch nach Ablauf', async () => {
    const { visitId } = await t.billedVisit();
    const id = await video(visitId, clip());
    const share = await created(
      visitId,
      { mediaIds: [id], validity: 'P7D', recipient: { kind: 'other', email: 'hv@example.test' } },
      'dispatcher',
    );
    const revoked = await t.as('technician', 'POST', `/video-shares/${share.id}/revoke`);
    expect(revoked.statusCode).toBe(200);
    expectMatchesContract('/video-shares/{shareId}/revoke', 'post', revoked);
    expect(revoked.json()).toMatchObject({ status: 'revoked', mails: [{ status: 'expired' }] });
    expect((await t.as('dispatcher', 'POST', `/video-shares/${share.id}/revoke`)).statusCode).toBe(
      200,
    );
    expect(
      (await t.as('dispatcher', 'POST', `/video-shares/${share.id}/mails`, { kind: 'customer' }))
        .statusCode,
    ).toBe(409);

    await sync();
    await sendDueMails(t.database.db, transport, quietLog, t.now);
    expect(sent).toEqual([]);
    expect(storage.objects.size).toBe(0);
    expect(storage.removed).toEqual([`s/${tokenOf(share)}`, `s/${tokenOf(share)}/1.mp4`]);

    // Seven days: on Montag, 21.12.2026, it still works; from Dienstag on it is gone.
    t.setNow(new Date('2026-12-14T11:00:00Z'));
    const later = await created(visitId, { mediaIds: [id], validity: 'P7D' });
    expect(later.expiresAt).toBe('2026-12-21T23:00:00.000Z');
    await sync();
    expect(storage.objects.has(`s/${tokenOf(later)}`)).toBe(true);
    t.setNow(new Date('2026-12-21T22:59:00Z'));
    await sync();
    expect(storage.objects.has(`s/${tokenOf(later)}`)).toBe(true);
    t.setNow(new Date('2026-12-21T23:00:00Z'));
    await sync();
    expect(storage.objects.size).toBe(0);
    expect((await list(visitId)).map((entry) => entry.status)).toEqual(['expired', 'revoked']);
    expect(await audit()).toEqual([
      'visit.video_share_created',
      'visit.video_share_revoked',
      'visit.video_share_removed',
      'visit.video_share_created',
      'visit.video_share_ready',
      'visit.video_share_expired',
      'visit.video_share_removed',
    ]);
  });

  it('gibt nach mehreren Fehlversuchen auf und schickt dann keine Mail', async () => {
    const { visitId } = await t.billedVisit();
    const id = await video(visitId, clip());
    const share = await created(visitId, { mediaIds: [id], recipient: { kind: 'customer' } });
    storage.failing = true;
    for (let attempt = 0; attempt < MAX_SHARE_ATTEMPTS; attempt += 1) {
      await sync();
      t.setNow(new Date(t.now().getTime() + 60 * 60_000));
    }
    const [failed] = await list(visitId);
    expect(failed).toMatchObject({ id: share.id, status: 'failed', mails: [{ status: 'failed' }] });
    await sendDueMails(t.database.db, transport, quietLog, t.now);
    expect(sent).toEqual([]);
  });

  it('nimmt die Vorgabe des Admins und gibt ohne Objektspeicher keine Links', async () => {
    const settings = await t.as('technician', 'GET', '/video-share-settings');
    expectMatchesContract('/video-share-settings', 'get', settings);
    expect(settings.json()).toEqual({ defaultValidity: 'P30D', enabled: true });
    expect(
      (await t.as('dispatcher', 'PUT', '/video-share-settings', { defaultValidity: 'P6M' }))
        .statusCode,
    ).toBe(403);
    expect(
      (await t.as('admin', 'PUT', '/video-share-settings', { defaultValidity: 'P2W' })).statusCode,
    ).toBe(400);
    const changed = await t.as('admin', 'PUT', '/video-share-settings', { defaultValidity: 'P6M' });
    expect(changed.statusCode).toBe(200);
    expectMatchesContract('/video-share-settings', 'put', changed);

    const { visitId } = await t.billedVisit();
    const id = await video(visitId, clip());
    const share = await created(visitId, { mediaIds: [id] });
    expect(share).toMatchObject({ validity: 'P6M', expiresAt: '2027-06-14T22:00:00.000Z' });
    const mine = await t.as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z',
    );
    expect(mine.json()).toMatchObject({ videoShareDefault: 'P6M' });

    const without = await startInvoicing(signer, { mediaDir });
    try {
      const visit = await without.billedVisit();
      const response = await without.as(
        'technician',
        'POST',
        `/visits/${visit.visitId}/video-shares`,
        {
          mediaIds: [randomUUID()],
        },
      );
      expect(response.statusCode).toBe(503);
      expect((await without.as('dispatcher', 'GET', '/video-share-settings')).json()).toMatchObject(
        {
          enabled: false,
        },
      );
      const plain = await without.as(
        'technician',
        'GET',
        '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z',
      );
      expect(plain.json()).not.toHaveProperty('videoShareDefault');
    } finally {
      await without.close();
    }
  });

  it('rechnet Gültigkeit in Wien, auch über Monatsenden und die Sommerzeit', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-12-14', 12)).toBe('2027-12-14');
    expect(expiryOf('P6M', new Date('2026-08-31T10:00:00Z')).toISOString()).toBe(
      '2027-02-28T23:00:00.000Z',
    );
    // Last day 01.04.2026 in summer time: ends at 22:00 UTC.
    expect(expiryOf('P7D', new Date('2026-03-25T10:00:00Z')).toISOString()).toBe(
      '2026-04-01T22:00:00.000Z',
    );
    // Shortly after midnight in Vienna it is already the next day.
    expect(expiryOf('P14D', new Date('2026-12-14T23:30:00Z')).toISOString()).toBe(
      '2026-12-29T23:00:00.000Z',
    );
  });

  it('spricht den Objektspeicher über S3 an, mit Signatur und öffentlich lesbaren Objekten', async () => {
    const requests: {
      method?: string;
      url?: string;
      headers: IncomingMessage['headers'];
      body: Buffer;
    }[] = [];
    const server = createServer(async (request, response) => {
      const body = Buffer.concat(await request.toArray());
      requests.push({ method: request.method, url: request.url, headers: request.headers, body });
      response.statusCode = request.method === 'DELETE' ? 204 : 200;
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const s3 = s3Storage({
        ...shareBucket(`http://127.0.0.1:${port}/kanalmax-freigaben`),
        region: 'at-vie-1',
        accessKey: 'EXOtest',
        secretKey: 'geheim-nur-im-test',
      });
      const data = clip(500);
      await s3.put('s/abc/1.mp4', Readable.from([data]), 'video/mp4', data.length);
      await s3.remove(['s/abc', 's/abc/1.mp4']);
      expect(requests.map((request) => `${request.method} ${request.url?.split('?')[0]}`)).toEqual([
        'PUT /kanalmax-freigaben/s/abc/1.mp4',
        'DELETE /kanalmax-freigaben/s/abc',
        'DELETE /kanalmax-freigaben/s/abc/1.mp4',
      ]);
      const [put] = requests;
      expect(put?.headers['x-amz-acl']).toBe('public-read');
      expect(put?.headers['content-type']).toBe('video/mp4');
      expect(put?.headers.authorization).toMatch(
        /^AWS4-HMAC-SHA256 Credential=EXOtest\/\d{8}\/at-vie-1\/s3\//,
      );
      expect(put?.body).toEqual(data);
    } finally {
      server.close();
    }
  });
});
