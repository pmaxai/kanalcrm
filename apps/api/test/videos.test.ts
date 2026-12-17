import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { formatDuration, formatSize } from '../src/damage-reports/pdf.js';
import { parseRange } from '../src/media/routes.js';
import { hideTickets } from '../src/media/tickets.js';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import type { StaffMember } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Stands in for an MP4 of the sewer camera: the server only compares bytes and checksum. */
const clip = (size = 5000) => Buffer.concat([Buffer.from('....ftypisom'), randomBytes(size)]);
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

type Asset = { id: string; uploaded: boolean; receivedAt?: string; kind: string };
type Ticket = { ticket: string; purpose: string; expiresAt: string };

describe('Videos der Kanalkamera', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let mediaDir: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    mediaDir = await mkdtemp(join(tmpdir(), 'media-'));
    t = await startInvoicing(signer, { mediaDir });
  });
  afterEach(async () => {
    await t.close();
    await rm(mediaDir, { recursive: true, force: true });
  });

  const register = (visitId: string, data: Buffer, patch: object = {}) => {
    const body = {
      id: randomUUID(),
      kind: 'video',
      phase: 'before',
      sha256: checksum(data),
      contentType: 'video/mp4',
      sizeBytes: data.length,
      capturedAt: '2026-12-14T09:30:00Z',
      recordedAt: '2026-12-14T07:20:00Z',
      durationSeconds: 754,
      device: 'iPhone17,1 · iOS 26.2',
      ...patch,
    };
    return t.as('technician', 'POST', `/visits/${visitId}/media`, body);
  };
  const registered = async (visitId: string, data: Buffer, patch: object = {}) => {
    const response = await register(visitId, data, patch);
    expect(response.statusCode).toBe(201);
    return (response.json() as Asset).id;
  };
  const ticket = (mediaId: string, purpose: 'upload' | 'view', who: StaffMember = 'technician') =>
    t.as(who, 'POST', `/media/${mediaId}/tickets`, { purpose });
  const ticketFor = async (mediaId: string, purpose: 'upload' | 'view') => {
    const response = await ticket(mediaId, purpose);
    expect(response.statusCode).toBe(201);
    return (response.json() as Ticket).ticket;
  };
  /** As the iPhone uploads in the background: no access token, only the ticket. */
  const put = (value: string, data: Buffer, contentType = 'video/mp4') =>
    t.app.inject({
      method: 'PUT',
      url: `/media-tickets/${value}/content`,
      headers: { 'content-type': contentType },
      payload: data,
    });
  const get = (value: string, headers: Record<string, string> = {}, query = '') =>
    t.app.inject({ method: 'GET', url: `/media-tickets/${value}/content${query}`, headers });
  const uploaded = async (visitId: string, data: Buffer, patch: object = {}) => {
    const id = await registered(visitId, data, patch);
    expect((await put(await ticketFor(id, 'upload'), data)).statusCode).toBe(200);
    return id;
  };
  const myVisits = async () => {
    const response = await t.as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z',
    );
    expectMatchesContract('/my-visits', 'get', response);
    return (
      response.json() as {
        items: { media?: Asset[]; videos?: Asset[]; invoicedAt?: string }[];
      }
    ).items;
  };

  it('meldet Videos mit Quelle, Aufnahmezeit und Länge an und prüft Format und Größe', async () => {
    const { visitId } = await t.billedVisit();
    const data = clip();
    const response = await register(visitId, data);
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/media', 'post', response);
    expect(response.json()).toMatchObject({
      kind: 'video',
      source: 'sewer_camera',
      contentType: 'video/mp4',
      recordedAt: '2026-12-14T07:20:00.000Z',
      durationSeconds: 754,
      uploaded: false,
    });

    for (const patch of [
      { contentType: 'image/jpeg' },
      { contentType: 'video/x-msvideo' },
      { source: 'app_camera' },
      { sizeBytes: 2_000_000_001 },
      { kind: 'photo' },
      { kind: 'photo', contentType: 'image/jpeg' },
    ]) {
      expect((await register(visitId, data, patch)).statusCode, JSON.stringify(patch)).toBe(400);
    }
    // Large videos are fine up to 2 GB; this one is only registered.
    expect(
      (await register(visitId, data, { sizeBytes: 1_500_000_000, contentType: 'video/quicktime' }))
        .statusCode,
    ).toBe(201);

    // Older apps expect only photos in `media`, so videos come in a field of their own.
    const [mine] = await myVisits();
    expect(mine?.media).toBeUndefined();
    expect(mine?.videos?.map((video) => video.kind)).toEqual(['video', 'video']);
    expect(mine?.invoicedAt).toBeUndefined();

    // A video never comes with the access token, only with a ticket.
    const id = (response.json() as Asset).id;
    const withToken = await t.as('technician', 'PUT', `/media/${id}/content`);
    expect([400, 409]).toContain(withToken.statusCode);
  });

  it('nimmt das Original mit Ticket an, ohne Zugriffstoken, und prüft Größe und Prüfsumme', async () => {
    const { jobId, visitId } = await t.billedVisit();
    const data = clip();
    const id = await registered(visitId, data);

    expect((await ticket(id, 'upload', 'dispatcher')).statusCode).toBe(403);
    const created = await ticket(id, 'upload');
    expect(created.statusCode).toBe(201);
    expectMatchesContract('/media/{mediaId}/tickets', 'post', created);
    const { ticket: value, expiresAt } = created.json() as Ticket;
    expect(expiresAt).toBe(new Date(t.now().getTime() + 7 * 24 * 60 * 60_000).toISOString());

    expect((await put(value, data, 'image/jpeg')).statusCode).toBe(400);
    expect((await put(value, Buffer.concat([data, Buffer.from('mehr')]))).statusCode).toBe(413);
    const other = Buffer.from(data);
    other[20] = (other[20] ?? 0) ^ 0xff;
    const wrong = await put(value, other);
    expect(wrong.statusCode).toBe(422);
    expectMatchesContract('/media-tickets/{ticket}/content', 'put', wrong);
    expect(await readdir(mediaDir)).toEqual([]);

    t.setNow(new Date('2026-12-14T19:00:00Z'));
    const stored = await put(value, data);
    expect(stored.statusCode).toBe(200);
    expectMatchesContract('/media-tickets/{ticket}/content', 'put', stored);
    expect(stored.json()).toMatchObject({
      id,
      uploaded: true,
      receivedAt: '2026-12-14T19:00:00.000Z',
    });
    expect(await readFile(join(mediaDir, id))).toEqual(data);
    expect((await stat(join(mediaDir, id))).mode & 0o777).toBe(0o440);
    expect(await readdir(mediaDir)).toEqual([id]);
    // A repeat after a lost answer changes nothing.
    expect((await put(value, data)).statusCode).toBe(200);
    expect((await ticket(id, 'upload')).statusCode).toBe(409);

    const audit = await t.database.db
      .selectFrom('audit_log')
      .select(['actor_subject', 'entity_id', 'changes'])
      .where('action', '=', 'media.uploaded')
      .execute();
    expect(audit).toEqual([
      {
        actor_subject: expect.any(String),
        entity_id: visitId,
        changes: { jobId, mediaId: id, kind: 'video', phase: 'before', sha256: checksum(data) },
      },
    ]);

    // Unknown, malformed and expired tickets open nothing.
    expect((await put('x'.repeat(43), data)).statusCode).toBe(404);
    expect((await put('kurz', data)).statusCode).toBe(400);
    const later = clip();
    const laterId = await registered(visitId, later);
    const old = await ticketFor(laterId, 'upload');
    t.setNow(new Date('2026-12-22T10:00:00Z'));
    expect((await put(old, later)).statusCode).toBe(404);
    expect((await put(await ticketFor(laterId, 'upload'), later)).statusCode).toBe(200);
  });

  it('spielt das Original mit Ticket im Browser ab, auch in Teilen, und lädt es herunter', async () => {
    const { visitId } = await t.billedVisit();
    const data = clip();
    const pending = await registered(visitId, clip());
    expect((await ticket(pending, 'view', 'dispatcher')).statusCode).toBe(404);
    const id = await uploaded(visitId, data);

    expect((await ticket(id, 'view', 'nobody')).statusCode).toBe(403);
    expect((await ticket(id, 'view', 'technician')).statusCode).toBe(201);
    const created = await ticket(id, 'view', 'dispatcher');
    expect(created.statusCode).toBe(201);
    const value = (created.json() as Ticket).ticket;

    const whole = await get(value);
    expect(whole.statusCode).toBe(200);
    expect(whole.rawPayload).toEqual(data);
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(whole.headers['accept-ranges']).toBe('bytes');
    expect(Number(whole.headers['content-length'])).toBe(data.length);

    const first = await get(value, { range: 'bytes=0-9' });
    expect(first.statusCode).toBe(206);
    expect(first.headers['content-range']).toBe(`bytes 0-9/${data.length}`);
    expect(first.rawPayload).toEqual(data.subarray(0, 10));
    const last = await get(value, { range: 'bytes=-4' });
    expect(last.rawPayload).toEqual(data.subarray(data.length - 4));
    const outside = await get(value, { range: `bytes=${data.length}-` });
    expect(outside.statusCode).toBe(416);
    expect(outside.headers['content-range']).toBe(`bytes */${data.length}`);

    const download = await get(value, {}, '?download=true');
    expect(download.headers['content-disposition']).toMatch(
      /^attachment; filename="[\w.-]+\.mp4"$/,
    );

    // A ticket is for one purpose only.
    expect((await put(value, data)).statusCode).toBe(404);
    expect((await get(await ticketFor(pending, 'upload'))).statusCode).toBe(404);

    // Four hours for watching; a removed video is gone for tickets too.
    t.setNow(new Date(t.now().getTime() + 5 * 60 * 60_000));
    expect((await get(value)).statusCode).toBe(404);
    const fresh = (await ticket(id, 'view', 'dispatcher')).json() as Ticket;
    const removed = await t.as('dispatcher', 'POST', `/media/${id}/remove`, {
      reason: 'Falscher Einsatz',
    });
    expect(removed.statusCode).toBe(204);
    expect((await get(fresh.ticket)).statusCode).toBe(404);
  });

  it('übernimmt Videos bis zur Rechnung und führt sie im Schadensbericht', async () => {
    const { visitId } = await t.billedVisit();
    const current = (await t.as('technician', 'GET', `/visits/${visitId}/report`)).json() as {
      version: number;
    };
    const report = await t.as('technician', 'PUT', `/visits/${visitId}/report`, {
      side: 'inside',
      causes: ['Fett'],
      methods: ['Kamera'],
      result: 'resolved',
      version: current.version,
    });
    expect(report.statusCode).toBe(200);
    const first = clip();
    await uploaded(visitId, first);

    // Invoiced at 10:00; the clock of the phone decides, as with markings.
    const invoice = await t.as('accounting', 'POST', `/visits/${visitId}/invoice`);
    expect(invoice.statusCode).toBe(201);
    const [mine] = await myVisits();
    expect(mine?.invoicedAt).toBe('2026-12-14T10:00:00.000Z');
    const late = await register(visitId, clip(), { capturedAt: '2026-12-14T10:30:00Z' });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toMatchObject({ title: 'Schon verrechnet' });
    const second = clip(7000);
    const offline = await registered(visitId, second, {
      phase: 'after',
      capturedAt: '2026-12-14T09:50:00Z',
      recordedAt: undefined,
      durationSeconds: 3725,
    });

    const versions = async () => {
      const response = await t.as('dispatcher', 'GET', `/visits/${visitId}/damage-reports`);
      expectMatchesContract('/visits/{visitId}/damage-reports', 'get', response);
      return (response.json() as { items: { id: string; version: number; videoCount?: number }[] })
        .items;
    };
    expect((await versions()).map(({ version, videoCount }) => [version, videoCount])).toEqual([
      [1, 1],
    ]);

    // The second arrives after the invoice: a new version with both.
    t.setNow(new Date('2026-12-14T18:00:00Z'));
    expect((await put(await ticketFor(offline, 'upload'), second)).statusCode).toBe(200);
    const latest = await versions();
    expect(latest.map(({ version, videoCount }) => [version, videoCount])).toEqual([
      [2, 2],
      [1, 1],
    ]);

    const pdf = await t.as('accounting', 'GET', `/damage-reports/${latest[0]?.id}/pdf`);
    expect(pdf.statusCode).toBe(200);
    const text = (await extractText(new Uint8Array(pdf.rawPayload), { mergePages: true })).text
      .replace(/\s+/g, ' ')
      .replace(/­/g, '');
    for (const expected of [
      'Videos der Kanalkamera',
      '1. Vorher · aufgenommen 14.12.2026, 08:20 · Länge 12:34',
      '2. Nachher · Länge 1:02:05',
      'Quelle Kanalkamera · übernommen 14.12.2026, 10:50',
      'Eingang 14.12.2026, 19:00',
      checksum(second),
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('versteht Teilbereiche, Längen und Größen und versteckt Tickets im Log', () => {
    expect(parseRange(undefined, 100)).toBeUndefined();
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=95-200', 100)).toEqual({ start: 95, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('invalid');
    expect(parseRange('bytes=-0', 100)).toBe('invalid');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeUndefined();
    expect(formatDuration(754)).toBe('12:34');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatSize(412_345_678)).toBe('412,3 MB');
    expect(hideTickets(`/media-tickets/${'a'.repeat(43)}/content?download=true`)).toBe(
      '/media-tickets/[entfernt]/content?download=true',
    );
  });
});
