import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  billingAddress: { street: 'Musterring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  collectiveInvoice: true,
  purchaseOrderRequired: true,
  contacts: [],
};
const eigentuemer = {
  type: 'owners_association',
  companyName: 'EG Testgasse 12',
  billingAddress: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  phones: [],
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
const anlage = {
  label: 'Wohnhausanlage Nord',
  managerReference: 'OBJ-0815',
  address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  accessNotes: 'Schlüssel beim Hausbesorger, Schacht im Hof links',
  units: [
    { staircase: '2', door: '5' },
    { label: 'Geschäftslokal', notes: 'Zugang von hinten' },
  ],
};

describe('properties', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    app = buildApp({ db: database.db, verifyToken: signer.verifier });
    as = requestAs(app, signer);
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  async function customer(body: object) {
    return ((await as('dispatcher', 'POST', '/customers', body)).json() as { id: string }).id;
  }

  async function create(body: object) {
    const response = await as('dispatcher', 'POST', '/properties', body);
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; version: number; units: { id: string }[] } & Record<
      string,
      unknown
    >;
  }

  const names = async (query: string) => {
    const response = await as('dispatcher', 'GET', `/properties${query}`);
    expect(response.statusCode).toBe(200);
    return (response.json() as { items: { displayName: string }[] }).items.map(
      (i) => i.displayName,
    );
  };

  it('legt ein Objekt mit Einheiten, Verwalter und Eigentümer an', async () => {
    const managerId = await customer(verwaltung);
    const ownerId = await customer(eigentuemer);

    const response = await as('dispatcher', 'POST', '/properties', {
      ...anlage,
      managerId,
      ownerId,
    });

    expect(response.statusCode).toBe(201);
    expectMatchesContract('/properties', 'post', response);
    expect(response.json()).toMatchObject({
      displayName: 'Wohnhausanlage Nord',
      managerReference: 'OBJ-0815',
      manager: { id: managerId, number: 10001, displayName: 'Beispiel Hausverwaltung GmbH' },
      owner: { id: ownerId, number: 10002, displayName: 'EG Testgasse 12' },
      units: [
        { displayName: 'Stiege 2, Top 5', staircase: '2', door: '5' },
        { displayName: 'Geschäftslokal', notes: 'Zugang von hinten' },
      ],
      version: 1,
    });
    const [entry] = await database.db
      .selectFrom('audit_log')
      .selectAll()
      .where('entity_type', '=', 'property')
      .execute();
    expect(entry).toMatchObject({ actor_subject: 'sub-dispatcher', action: 'property.created' });
  });

  it('nennt ohne Bezeichnung die Adresse', async () => {
    const property = await create({ ...anlage, label: '' });
    expect(property.displayName).toBe('Testgasse 12, 2485 Testdorf');
  });

  it.each([
    [
      'Einheit ohne Stiege, Top und Bezeichnung',
      { ...anlage, units: [{ notes: 'nur Hinweis' }] },
      '/units/0/door',
    ],
    [
      'unbekannter Verwalter',
      { ...anlage, managerId: '00000000-0000-4000-8000-000000000000' },
      '/managerId',
    ],
    [
      'fehlende PLZ',
      { ...anlage, address: { ...anlage.address, postalCode: '' } },
      '/address/postalCode',
    ],
  ])('lehnt %s ab', async (_, body, pointer) => {
    const response = await as('dispatcher', 'POST', '/properties', body);
    expect(response.statusCode).toBe(400);
    expectMatchesContract('/properties', 'post', response);
    expect(
      (response.json() as { errors: { pointer: string }[] }).errors.map((e) => e.pointer),
    ).toContain(pointer);
  });

  it('erlaubt Technikern nur das Anlegen', async () => {
    const response = await as('technician', 'POST', '/properties', anlage);
    expect(response.statusCode).toBe(201);
    const { id } = response.json() as { id: string };
    expect((await as('technician', 'GET', '/properties')).statusCode).toBe(403);
    expect((await as('technician', 'GET', `/properties/${id}`)).statusCode).toBe(403);
    expect(
      (await as('technician', 'PUT', `/properties/${id}`, { ...anlage, version: 1 })).statusCode,
    ).toBe(403);
  });

  it.each(['accounting', 'management'] as const)(
    'lässt %s lesen, aber nicht schreiben',
    async (who) => {
      const property = await create(anlage);
      const detail = await as(who, 'GET', `/properties/${property.id}`);
      expect(detail.statusCode).toBe(200);
      expectMatchesContract('/properties/{propertyId}', 'get', detail);
      expect((await as(who, 'POST', '/properties', anlage)).statusCode).toBe(403);
      expect((await as(who, 'POST', `/properties/${property.id}/archive`)).statusCode).toBe(403);
    },
  );

  describe('suchen', () => {
    beforeEach(async () => {
      const managerId = await customer(verwaltung);
      await create({ ...anlage, managerId });
      await create({
        address: {
          street: 'Hauptstraße 3',
          postalCode: '2482',
          city: 'Gramatneusiedl',
          country: 'AT',
        },
        units: [],
      });
    });

    it.each([
      ['Bezeichnung', 'nord'],
      ['Straße', 'testgasse 12'],
      ['Ort', 'testdorf'],
      ['Objektnummer der Hausverwaltung', 'obj-0815'],
      ['Name des Verwalters', 'beispiel hausverwaltung'],
      ['Einheit', 'top 5'],
    ])('findet über %s', async (_, q) => {
      expect(await names(`?q=${encodeURIComponent(q)}`)).toEqual(['Wohnhausanlage Nord']);
    });

    it('liefert eine Liste nach Vertrag mit Zahl der Einheiten', async () => {
      const response = await as('accounting', 'GET', '/properties');
      expectMatchesContract('/properties', 'get', response);
      expect(response.json()).toMatchObject({
        items: [
          { displayName: 'Hauptstraße 3, 2482 Gramatneusiedl', unitCount: 0 },
          { displayName: 'Wohnhausanlage Nord', unitCount: 2, manager: { number: 10001 } },
        ],
      });
    });

    it('findet den Verwalter auch nach seiner Umbenennung', async () => {
      const [manager] = await database.db
        .selectFrom('customer')
        .select(['id', 'version'])
        .execute();
      await as('dispatcher', 'PUT', `/customers/${manager?.id}`, {
        ...verwaltung,
        companyName: 'Neue Verwaltung KG',
        version: manager?.version,
      });
      expect(await names('?q=neue%20verwaltung')).toEqual(['Wohnhausanlage Nord']);
    });

    it('filtert nach Kunde als Verwalter oder Eigentümer', async () => {
      const [manager] = await database.db.selectFrom('customer').select('id').execute();
      expect(await names(`?customerId=${manager?.id}`)).toEqual(['Wohnhausanlage Nord']);
    });
  });

  describe('ändern und archivieren', () => {
    it('ändert Einheiten, prüft die Version und protokolliert die Änderung', async () => {
      const property = await create(anlage);
      const [top5] = property.units;

      const response = await as('dispatcher', 'PUT', `/properties/${property.id}`, {
        ...anlage,
        version: 1,
        units: [
          { id: top5?.id, staircase: '2', door: '5', notes: 'Hund' },
          { staircase: '1', door: '1' },
        ],
      });

      expect(response.statusCode).toBe(200);
      expectMatchesContract('/properties/{propertyId}', 'put', response);
      const units = (response.json() as { units: { id: string; displayName: string }[] }).units;
      expect(units.map((unit) => unit.displayName)).toEqual(['Stiege 2, Top 5', 'Stiege 1, Top 1']);
      expect(units[0]?.id).toBe(top5?.id);

      const stale = await as('dispatcher', 'PUT', `/properties/${property.id}`, {
        ...anlage,
        version: 1,
      });
      expect(stale.statusCode).toBe(409);
      expectMatchesContract('/properties/{propertyId}', 'put', stale);

      const actions = await database.db
        .selectFrom('audit_log')
        .select('action')
        .where('entity_id', '=', property.id)
        .orderBy('id')
        .execute();
      expect(actions.map((entry) => entry.action)).toEqual([
        'property.created',
        'property.updated',
      ]);
    });

    it('lehnt Einheiten anderer Objekte ab', async () => {
      const other = await create(anlage);
      const property = await create({ ...anlage, units: [] });
      const response = await as('dispatcher', 'PUT', `/properties/${property.id}`, {
        ...anlage,
        version: 1,
        units: [{ id: other.units[0]?.id, door: '1' }],
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ errors: [{ pointer: '/units/0/id' }] });
    });

    it('archiviert, ohne zu löschen, und stellt wieder her', async () => {
      const property = await create(anlage);

      const archived = await as('dispatcher', 'POST', `/properties/${property.id}/archive`);
      expect(archived.statusCode).toBe(200);
      expectMatchesContract('/properties/{propertyId}/archive', 'post', archived);
      expect(await names('')).toEqual([]);
      expect(await names('?includeArchived=true')).toEqual(['Wohnhausanlage Nord']);

      const restored = await as('dispatcher', 'POST', `/properties/${property.id}/restore`);
      expectMatchesContract('/properties/{propertyId}/restore', 'post', restored);
      expect(await names('')).toEqual(['Wohnhausanlage Nord']);
    });

    it('antwortet 404 für unbekannte Objekte', async () => {
      const id = '00000000-0000-4000-8000-000000000000';
      const missing = await as('dispatcher', 'GET', `/properties/${id}`);
      expect(missing.statusCode).toBe(404);
      expectMatchesContract('/properties/{propertyId}', 'get', missing);
      expect((await as('dispatcher', 'POST', `/properties/${id}/archive`)).statusCode).toBe(404);
    });
  });
});
