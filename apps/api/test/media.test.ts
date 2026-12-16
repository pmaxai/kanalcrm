import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs, STAFF, type StaffMember } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const NOW = new Date('2026-12-15T09:30:00Z');
/** Stands in for a JPEG: the server only compares bytes and checksum. */
const original = Buffer.from([
  0xff,
  0xd8,
  0xff,
  0xe0,
  ...Buffer.from('Foto vom Siphon'),
  0xff,
  0xd9,
]);
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

describe('Fotos vorher und nachher', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let mediaDir: string;
  let technician: string;
  let jobId: string;
  let visitId: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    technician = (
      await database.db
        .selectFrom('app_user')
        .select('id')
        .where('username', '=', 'techniker')
        .executeTakeFirstOrThrow()
    ).id;
    mediaDir = await mkdtemp(join(tmpdir(), 'media-'));
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => NOW,
      mediaDir,
    });
    as = requestAs(app, signer);
    await as('admin', 'POST', '/legal-entities', {
      name: 'Beispiel Kanalservice e.U.',
      legalForm: 'sole_proprietorship',
      address,
      defaultPaymentTermDays: 14,
      isDefault: true,
      vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
      bankAccounts: [],
    });
    const customer = (
      await as('dispatcher', 'POST', '/customers', {
        type: 'private',
        lastName: 'Mieterin',
        billingAddress: address,
        phones: [],
        collectiveInvoice: false,
        purchaseOrderRequired: false,
        contacts: [],
      })
    ).json() as { id: string };
    const property = (
      await as('dispatcher', 'POST', '/properties', { address, units: [] })
    ).json() as { id: string };
    jobId = (
      (
        await as('dispatcher', 'POST', '/jobs', {
          clientId: customer.id,
          billToId: customer.id,
          propertyId: property.id,
          problemArea: 'kitchen',
          description: 'Abfluss verstopft',
          urgency: 'normal',
          channel: 'phone',
        })
      ).json() as { id: string }
    ).id;
    visitId = (
      (
        await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
          plannedStart: '2026-12-15T09:00:00Z',
          durationMinutes: 90,
          crewIds: [technician],
          leadTechnicianId: technician,
        })
      ).json() as { id: string }
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
    await rm(mediaDir, { recursive: true, force: true });
  });

  const photo = (patch: object = {}) => ({
    id: randomUUID(),
    kind: 'photo',
    phase: 'before',
    sha256: checksum(original),
    contentType: 'image/jpeg',
    sizeBytes: original.length,
    capturedAt: '2026-12-15T09:05:00Z',
    device: 'iPhone17,1 · iOS 26.2',
    ...patch,
  });
  const upload = async (mediaId: string, data: Buffer, who: StaffMember = 'technician') => {
    const { sub, preferred_username } = STAFF[who];
    const token = await signer.sign({ sub, preferred_username });
    return app.inject({
      method: 'PUT',
      url: `/media/${mediaId}/content`,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
      payload: data,
    });
  };
  const audit = (action: string) =>
    database.db
      .selectFrom('audit_log')
      .select(['entity_id', 'changes'])
      .where('action', '=', action)
      .execute();

  it('nimmt ein Foto mit Prüfsumme an, legt das Original unverändert ab und setzt den eigenen Zeitstempel', async () => {
    const body = photo();
    const registered = await as('technician', 'POST', `/visits/${visitId}/media`, body);
    expect(registered.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/media', 'post', registered);
    expect(registered.json()).toMatchObject({
      id: body.id,
      visitId,
      phase: 'before',
      uploaded: false,
      capturedAt: '2026-12-15T09:05:00.000Z',
      capturedBy: { id: technician },
      device: 'iPhone17,1 · iOS 26.2',
    });

    const stored = await upload(body.id, original);
    expect(stored.statusCode).toBe(200);
    expectMatchesContract('/media/{mediaId}/content', 'put', stored);
    expect(stored.json()).toMatchObject({ uploaded: true, receivedAt: NOW.toISOString() });
    expect(await readFile(join(mediaDir, body.id))).toEqual(original);
    expect((await stat(join(mediaDir, body.id))).mode & 0o222).toBe(0);

    const content = await as('dispatcher', 'GET', `/media/${body.id}/content`);
    expect(content.statusCode).toBe(200);
    expect(content.headers['content-type']).toBe('image/jpeg');
    expect(content.rawPayload).toEqual(original);

    const list = await as('accounting', 'GET', `/visits/${visitId}/media`);
    expectMatchesContract('/visits/{visitId}/media', 'get', list);
    expect((list.json() as { items: { id: string }[] }).items.map((item) => item.id)).toEqual([
      body.id,
    ]);
    const mine = await as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-15T00:00:00Z&to=2026-12-16T00:00:00Z',
    );
    expectMatchesContract('/my-visits', 'get', mine);
    expect(
      (mine.json() as { items: { media?: { phase: string; uploaded: boolean }[] }[] }).items[0]
        ?.media,
    ).toEqual([expect.objectContaining({ phase: 'before', uploaded: true })]);
    expect(await audit('media.uploaded')).toEqual([
      {
        entity_id: visitId,
        changes: { jobId, mediaId: body.id, phase: 'before', sha256: checksum(original) },
      },
    ]);
  });

  it('verträgt Wiederholungen nach einem Funkloch, aber keine andere Datei unter derselben Kennung', async () => {
    const body = photo();
    expect((await as('technician', 'POST', `/visits/${visitId}/media`, body)).statusCode).toBe(201);
    expect((await as('technician', 'POST', `/visits/${visitId}/media`, body)).statusCode).toBe(200);
    const other = await as(
      'technician',
      'POST',
      `/visits/${visitId}/media`,
      photo({ id: body.id, phase: 'after' }),
    );
    expect(other.statusCode).toBe(409);

    expect((await upload(body.id, original)).statusCode).toBe(200);
    expect((await upload(body.id, original)).statusCode).toBe(200);
    expect(await audit('media.uploaded')).toHaveLength(1);
  });

  it('lehnt eine Datei ab, deren Prüfsumme oder Größe nicht zur Anmeldung passt', async () => {
    const body = photo();
    await as('technician', 'POST', `/visits/${visitId}/media`, body);

    const changed = Buffer.from(original);
    changed[5] = 0x00;
    const wrong = await upload(body.id, changed);
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json()).toMatchObject({ title: 'Prüfsumme stimmt nicht' });
    expect((await upload(body.id, original.subarray(0, 10))).statusCode).toBe(422);
    await expect(stat(join(mediaDir, body.id))).rejects.toThrow();
    expect((await as('dispatcher', 'GET', `/media/${body.id}/content`)).statusCode).toBe(404);
  });

  it('lässt nur die Besetzung fotografieren und nur bei geplanten Einsätzen', async () => {
    const bad = await as(
      'technician',
      'POST',
      `/visits/${visitId}/media`,
      photo({ sha256: 'ABC', phase: 'during' }),
    );
    expect(bad.statusCode).toBe(400);
    expect((await as('dispatcher', 'POST', `/visits/${visitId}/media`, photo())).statusCode).toBe(
      403,
    );

    const body = photo();
    await as('technician', 'POST', `/visits/${visitId}/media`, body);
    await database.db.deleteFrom('visit_crew').where('visit_id', '=', visitId).execute();
    expect((await as('technician', 'GET', `/visits/${visitId}/media`)).statusCode).toBe(403);
    expect((await as('technician', 'POST', `/visits/${visitId}/media`, photo())).statusCode).toBe(
      403,
    );
    expect((await upload(body.id, original)).statusCode).toBe(403);
    expect((await as('technician', 'GET', `/media/${body.id}/content`)).statusCode).toBe(403);

    await database.db
      .insertInto('visit_crew')
      .values({ visit_id: visitId, user_id: technician, is_lead_technician: true })
      .execute();
    await database.db
      .updateTable('visit')
      .set({ status: 'cancelled' })
      .where('id', '=', visitId)
      .execute();
    const cancelled = await as('technician', 'POST', `/visits/${visitId}/media`, photo());
    expect(cancelled.statusCode).toBe(409);
    // Was schon angemeldet war, darf nach einem Funkloch noch ankommen.
    expect((await upload(body.id, original)).statusCode).toBe(200);
  });

  it('entfernt ein Foto nur mit Grund und behält das Original für den Nachweis', async () => {
    const body = photo({ phase: 'after' });
    await as('technician', 'POST', `/visits/${visitId}/media`, body);
    await upload(body.id, original);

    const noReason = await as('dispatcher', 'POST', `/media/${body.id}/remove`, { reason: ' ' });
    expect(noReason.statusCode).toBe(400);
    expect(
      (await as('accounting', 'POST', `/media/${body.id}/remove`, { reason: 'x' })).statusCode,
    ).toBe(403);
    const removed = await as('dispatcher', 'POST', `/media/${body.id}/remove`, {
      reason: 'Falscher Einsatz fotografiert',
    });
    expect(removed.statusCode).toBe(204);

    const list = await as('dispatcher', 'GET', `/visits/${visitId}/media`);
    expect((list.json() as { items: unknown[] }).items).toEqual([]);
    expect((await as('dispatcher', 'GET', `/media/${body.id}/content`)).statusCode).toBe(404);
    expect(await readFile(join(mediaDir, body.id))).toEqual(original);
    expect(await audit('media.removed')).toEqual([
      {
        entity_id: visitId,
        changes: {
          jobId,
          mediaId: body.id,
          phase: 'after',
          sha256: checksum(original),
          reason: 'Falscher Einsatz fotografiert',
        },
      },
    ]);
  });
});
