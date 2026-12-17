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
        changes: {
          jobId,
          mediaId: body.id,
          kind: 'photo',
          phase: 'before',
          sha256: checksum(original),
        },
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

  describe('Markierungen', () => {
    const shapes = [
      {
        kind: 'arrow',
        color: 'red',
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.5, y: 0.55 },
        ],
      },
      {
        kind: 'ellipse',
        color: 'yellow',
        points: [
          { x: 0.4, y: 0.4 },
          { x: 0.8, y: 0.9 },
        ],
      },
      {
        kind: 'freehand',
        color: 'white',
        points: [
          { x: 0.1, y: 0.8 },
          { x: 0.2, y: 0.7 },
          { x: 0.3, y: 0.85 },
        ],
      },
      { kind: 'text', color: 'red', points: [{ x: 0.55, y: 0.1 }], text: 'Fett im Siphon' },
    ];
    const annotate = (mediaId: string, body: object, who: StaffMember = 'technician') =>
      as(who, 'PUT', `/media/${mediaId}/annotation`, body);
    async function uploaded() {
      const body = photo();
      await as('technician', 'POST', `/visits/${visitId}/media`, body);
      await upload(body.id, original);
      return body.id;
    }

    it('legt sie als eigene Ebene über das Foto; das Original bleibt unverändert', async () => {
      const id = await uploaded();

      const response = await annotate(id, { shapes, editedAt: '2026-12-15T09:10:00Z' });
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/media/{mediaId}/annotation', 'put', response);
      expect(response.json()).toMatchObject({
        id,
        sha256: checksum(original),
        annotation: {
          shapes,
          editedAt: '2026-12-15T09:10:00.000Z',
          editedBy: { id: technician, displayName: 'techniker' },
        },
      });
      expect(await readFile(join(mediaDir, id))).toEqual(original);
      const list = await as('dispatcher', 'GET', `/visits/${visitId}/media`);
      expectMatchesContract('/visits/{visitId}/media', 'get', list);
      expect((list.json() as { items: { annotation?: unknown }[] }).items[0]?.annotation).toEqual(
        (response.json() as { annotation: unknown }).annotation,
      );
      const [entry] = await audit('media.annotated');
      expect(entry).toMatchObject({
        entity_id: visitId,
        changes: { jobId, mediaId: id, shapes: { before: [], after: shapes } },
      });

      // Wiederholung aus der Warteschlange und ältere Stände ändern nichts.
      await annotate(id, { shapes, editedAt: '2026-12-15T09:10:00Z' });
      const older = await annotate(id, { shapes: [], editedAt: '2026-12-15T09:08:00Z' });
      expect(older.statusCode).toBe(200);
      expect((older.json() as { annotation?: unknown }).annotation).toBeDefined();
      expect(await audit('media.annotated')).toHaveLength(1);

      // Eine leere Liste entfernt die Markierungen.
      const cleared = await annotate(id, { shapes: [], editedAt: '2026-12-15T09:12:00Z' });
      expect((cleared.json() as { annotation?: unknown }).annotation).toBeUndefined();
      expect(await audit('media.annotated')).toHaveLength(2);
    });

    it('nimmt nur gültige Markierungen an', async () => {
      const id = await uploaded();
      const at = '2026-12-15T09:10:00Z';
      const invalid = [
        [{ kind: 'text', color: 'red', points: [{ x: 0.1, y: 0.1 }] }],
        [{ kind: 'arrow', color: 'red', points: [{ x: 0.1, y: 0.1 }] }],
        [
          {
            kind: 'ellipse',
            color: 'red',
            points: [
              { x: 0.1, y: 0.1 },
              { x: 1.2, y: 0.5 },
            ],
          },
        ],
        [
          {
            kind: 'arrow',
            color: 'green',
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          },
        ],
        [
          {
            kind: 'arrow',
            color: 'red',
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
            text: 'x',
          },
        ],
        Array.from({ length: 101 }, () => shapes[0]),
      ];
      for (const body of invalid) {
        expect((await annotate(id, { shapes: body, editedAt: at })).statusCode).toBe(400);
      }
      // Eine Uhr weit in der Zukunft sperrte alle späteren Änderungen aus.
      const future = await annotate(id, { shapes, editedAt: '2026-12-15T10:30:00Z' });
      expect(future.statusCode).toBe(400);
    });

    it('markiert nur die Besetzung, nicht das Büro und kein entferntes Foto', async () => {
      const id = await uploaded();
      expect(
        (await annotate(id, { shapes, editedAt: '2026-12-15T09:10:00Z' }, 'dispatcher')).statusCode,
      ).toBe(403);
      const removed = await as('dispatcher', 'POST', `/media/${id}/remove`, { reason: 'Doppelt' });
      expect(removed.statusCode).toBe(204);
      expect((await annotate(id, { shapes, editedAt: '2026-12-15T09:16:00Z' })).statusCode).toBe(
        404,
      );
    });

    it('nimmt bei einem abgesagten Einsatz keine Markierungen an', async () => {
      const id = await uploaded();
      const cancelled = await as('dispatcher', 'POST', `/visits/${visitId}/cancel`, {});
      expect(cancelled.statusCode).toBe(200);
      const response = await annotate(id, { shapes, editedAt: '2026-12-15T09:10:00Z' });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ title: 'Einsatz abgesagt' });
    });
  });
});
