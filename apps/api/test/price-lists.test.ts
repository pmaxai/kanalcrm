import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultPricesOn } from '../src/price-lists/routes.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Prices as on the website (concept, 13.12.2026), and an invented later period. */
const website = {
  validFrom: '2026-01-01',
  flatRateCents: 18500,
  includedMinutes: 30,
  includedKilometers: 20,
  noSuccessCents: 7500,
  extraQuarterHourCents: 3450,
  perKilometerCents: 280,
  surchargePercent: 70,
  nightStart: '18:00',
  nightEnd: '07:00',
};
const later = { ...website, validFrom: '2027-01-01', flatRateCents: 19500 };
const standard = { name: 'Website', isDefault: true, periods: [later, website] };

describe('price lists', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let now: Date;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    now = new Date('2026-06-15T10:00:00Z');
    app = buildApp({ db: database.db, verifyToken: signer.verifier, clock: () => now });
    as = requestAs(app, signer);
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  type PriceList = {
    id: string;
    isDefault: boolean;
    version: number;
    periods: { validFrom: string }[];
    currentPeriod?: { validFrom: string; flatRateCents: number };
  };
  const create = async (body: object = standard) =>
    (await as('admin', 'POST', '/price-lists', body)).json() as PriceList;
  const pointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);

  it('legt eine Standard-Preisliste mit Preisständen an, der älteste zuerst', async () => {
    const response = await as('admin', 'POST', '/price-lists', standard);
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/price-lists', 'post', response);
    const list = response.json() as PriceList;
    expect(list.isDefault).toBe(true);
    expect(list.periods.map((period) => period.validFrom)).toEqual(['2026-01-01', '2027-01-01']);
    expect(list.currentPeriod).toMatchObject({ validFrom: '2026-01-01', flatRateCents: 18500 });

    now = new Date('2026-12-31T23:30:00Z'); // 1. Jänner 2027 in Wien
    const read = await as('dispatcher', 'GET', `/price-lists/${list.id}`);
    expectMatchesContract('/price-lists/{priceListId}', 'get', read);
    expect((read.json() as PriceList).currentPeriod?.flatRateCents).toBe(19500);

    const audit = await database.db
      .selectFrom('audit_log')
      .selectAll()
      .where('entity_id', '=', list.id)
      .execute();
    expect(audit.map((entry) => entry.action)).toEqual(['price_list.created']);
  });

  it('kennt nur eine Standard-Preisliste', async () => {
    const first = await create();
    const second = await create({ ...standard, name: 'Neu' });
    expect(second.isDefault).toBe(true);
    const list = (await as('admin', 'GET', '/price-lists')).json() as { items: PriceList[] };
    expect(list.items.map((item) => [item.id, item.isDefault])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);
  });

  it('prüft Preisstände und nennt das Feld', async () => {
    const duplicate = await as('admin', 'POST', '/price-lists', {
      ...standard,
      periods: [website, website],
    });
    expect(duplicate.statusCode).toBe(400);
    expect(pointers(duplicate)).toEqual(['/periods/1/validFrom']);

    const wrong = await as('admin', 'POST', '/price-lists', {
      ...standard,
      periods: [
        {
          ...website,
          flatRateCents: -1,
          includedMinutes: 20,
          nightStart: '18:10',
          perKilometerCents: 2.8,
        },
      ],
    });
    expect(wrong.statusCode).toBe(400);
    expect(pointers(wrong).sort()).toEqual([
      '/periods/0/flatRateCents',
      '/periods/0/includedMinutes',
      '/periods/0/nightStart',
      '/periods/0/perKilometerCents',
    ]);
    expect(
      pointers(await as('admin', 'POST', '/price-lists', { ...standard, periods: [] })),
    ).toEqual(['/periods']);
  });

  it('ändert mit Version und protokolliert die Unterschiede', async () => {
    const list = await create();
    const response = await as('admin', 'PUT', `/price-lists/${list.id}`, {
      ...standard,
      periods: [{ ...website, surchargePercent: 75 }, later],
      version: 1,
    });
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/price-lists/{priceListId}', 'put', response);
    expect((response.json() as PriceList).version).toBe(2);

    const stale = await as('admin', 'PUT', `/price-lists/${list.id}`, { ...standard, version: 1 });
    expect(stale.statusCode).toBe(409);

    const updated = await database.db
      .selectFrom('audit_log')
      .selectAll()
      .where('entity_id', '=', list.id)
      .where('action', '=', 'price_list.updated')
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(updated.changes)).toContain('75');
  });

  it('archiviert statt zu löschen und nimmt dabei den Standard weg', async () => {
    const list = await create();
    const archived = await as('admin', 'POST', `/price-lists/${list.id}/archive`);
    expect(archived.statusCode).toBe(200);
    expectMatchesContract('/price-lists/{priceListId}/archive', 'post', archived);
    expect(archived.json()).toMatchObject({ isDefault: false, archivedAt: expect.any(String) });
    expect(
      ((await as('admin', 'GET', '/price-lists')).json() as { items: unknown[] }).items,
    ).toHaveLength(0);
    expect(
      (
        (await as('admin', 'GET', '/price-lists?includeArchived=true')).json() as {
          items: unknown[];
        }
      ).items,
    ).toHaveLength(1);
    const restored = await as('admin', 'POST', `/price-lists/${list.id}/restore`);
    expect(restored.json()).not.toHaveProperty('archivedAt');
  });

  it('lässt nur Admins schreiben und Technikern nichts lesen', async () => {
    const list = await create();
    expect((await as('dispatcher', 'GET', '/price-lists')).statusCode).toBe(200);
    expect((await as('accounting', 'GET', `/price-lists/${list.id}`)).statusCode).toBe(200);
    expect((await as('dispatcher', 'POST', '/price-lists', standard)).statusCode).toBe(403);
    expect(
      (await as('dispatcher', 'PUT', `/price-lists/${list.id}`, { ...standard, version: 1 }))
        .statusCode,
    ).toBe(403);
    expect((await as('dispatcher', 'POST', `/price-lists/${list.id}/archive`)).statusCode).toBe(
      403,
    );
    expect((await as('technician', 'GET', '/price-lists')).statusCode).toBe(403);
  });

  it('findet den Preisstand der Standard-Preisliste für den Tag der Auftragsanlage', async () => {
    expect(await defaultPricesOn(database.db, '2026-06-15')).toBeUndefined();
    const list = await create();
    expect(await defaultPricesOn(database.db, '2025-12-31')).toBeUndefined();
    expect((await defaultPricesOn(database.db, '2026-12-31'))?.period.flatRateCents).toBe(18500);
    expect(await defaultPricesOn(database.db, '2027-01-01')).toMatchObject({
      priceList: { id: list.id, name: 'Website' },
      period: { validFrom: '2027-01-01', flatRateCents: 19500 },
    });
    await as('admin', 'POST', `/price-lists/${list.id}/archive`);
    expect(await defaultPricesOn(database.db, '2027-01-01')).toBeUndefined();
  });
});
