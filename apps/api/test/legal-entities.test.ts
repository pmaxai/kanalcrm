import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { isValidIban } from '../src/legal-entities/input.js';
import { issueInvoiceNumber } from '../src/legal-entities/invoice-numbers.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented legal entity; the IBAN is the common example IBAN, not a real account. */
const einzel = {
  name: 'Beispiel Kanalservice e.U.',
  legalForm: 'registered_sole_proprietorship',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  phone: '0664 1234567',
  email: 'office@example.test',
  website: 'https://example.test',
  companyRegisterNumber: 'FN 123456a',
  companyRegisterCourt: 'Landesgericht Teststadt',
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [
    { validFrom: '2027-01-01', status: 'standard' },
    { validFrom: '2026-01-01', status: 'small_business' },
  ],
  bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT61 1904 3002 3457 3201', bic: 'bkaucaauxxx' }],
};

const gmbh = {
  ...einzel,
  name: 'Beispiel Kanalservice GmbH',
  legalForm: 'limited_company',
  vatId: 'ATU12345678',
  isDefault: false,
  vatPeriods: [{ validFrom: '2027-01-01', status: 'standard' }],
  bankAccounts: [],
};

describe('legal entities', () => {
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

  async function create(body: object = einzel) {
    const response = await as('admin', 'POST', '/legal-entities', body);
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; version: number } & Record<string, unknown>;
  }

  it('legt einen Rechtsträger an, mit Zeiträumen sortiert und aktuellem Stand', async () => {
    const response = await as('admin', 'POST', '/legal-entities', einzel);

    expect(response.statusCode).toBe(201);
    expectMatchesContract('/legal-entities', 'post', response);
    expect(response.json()).toMatchObject({
      name: 'Beispiel Kanalservice e.U.',
      phone: '+436641234567',
      isDefault: true,
      vatPeriods: [
        { validFrom: '2026-01-01', status: 'small_business' },
        { validFrom: '2027-01-01', status: 'standard' },
      ],
      bankAccounts: [{ iban: 'AT611904300234573201', bic: 'BKAUCAAUXXX' }],
      currentVatStatus: 'small_business',
      currentBankAccount: { validFrom: '2026-01-01', iban: 'AT611904300234573201' },
      nextInvoiceNumber: '2026-0001',
      version: 1,
    });
  });

  it('wechselt zum Stichtag von Kleinunternehmer zur Regelbesteuerung', async () => {
    const entity = await create();
    now = new Date('2026-12-31T23:30:00Z');

    const response = await as('accounting', 'GET', `/legal-entities/${entity.id}`);

    expect(response.json()).toMatchObject({
      currentVatStatus: 'standard',
      nextInvoiceNumber: '2027-0001',
    });
  });

  it('meldet „none“, solange der erste Zeitraum noch nicht begonnen hat', async () => {
    const entity = await create(gmbh);
    expect(entity).toMatchObject({ currentVatStatus: 'none' });
    expect(entity).not.toHaveProperty('currentBankAccount');
  });

  it('führt zwei Rechtsträger nebeneinander, mit genau einem Standard', async () => {
    const first = await create();
    const second = await create({ ...gmbh, isDefault: true });

    const response = await as('dispatcher', 'GET', '/legal-entities');

    expect(response.statusCode).toBe(200);
    expectMatchesContract('/legal-entities', 'get', response);
    const items = (response.json() as { items: { id: string; isDefault: boolean }[] }).items;
    expect(items.map(({ id, isDefault }) => ({ id, isDefault }))).toEqual([
      { id: second.id, isDefault: true },
      { id: first.id, isDefault: false },
    ]);
  });

  it.each([
    [
      'falsche IBAN-Prüfziffer',
      { bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT62 1904 3002 3457 3201' }] },
      '/bankAccounts/0/iban',
    ],
    [
      'ungültiger BIC',
      { bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT611904300234573201', bic: 'XX' }] },
      '/bankAccounts/0/bic',
    ],
    ['kein Umsatzsteuer-Status', { vatPeriods: [] }, '/vatPeriods'],
    [
      'doppeltes Datum',
      {
        vatPeriods: [
          { validFrom: '2026-01-01', status: 'standard' },
          { validFrom: '2026-01-01', status: 'small_business' },
        ],
      },
      '/vatPeriods/1/validFrom',
    ],
    [
      'ungültiges Datum',
      { vatPeriods: [{ validFrom: '01.01.2026', status: 'standard' }] },
      '/vatPeriods/0/validFrom',
    ],
    [
      'unbekannter Status',
      { vatPeriods: [{ validFrom: '2026-01-01', status: 'befreit' }] },
      '/vatPeriods/0/status',
    ],
    ['Website ohne https', { website: 'ftp://example.test' }, '/website'],
    [
      'Startnummer 0',
      { invoiceNumberStart: { year: 2026, number: 0 } },
      '/invoiceNumberStart/number',
    ],
  ])('lehnt %s ab', async (_, patch, pointer) => {
    const response = await as('admin', 'POST', '/legal-entities', { ...einzel, ...patch });
    expect(response.statusCode).toBe(400);
    expectMatchesContract('/legal-entities', 'post', response);
    const { errors } = response.json() as { errors: { pointer: string }[] };
    expect(errors.map((error) => error.pointer)).toContain(pointer);
  });

  it('prüft IBANs mit Prüfziffer und Länge', () => {
    expect(isValidIban('AT611904300234573201')).toBe(true);
    expect(isValidIban('DE89370400440532013000')).toBe(true);
    expect(isValidIban('AT61190430023457320')).toBe(false);
    expect(isValidIban('AT621904300234573201')).toBe(false);
  });

  it.each(['dispatcher', 'accounting', 'management', 'technician'] as const)(
    'erlaubt %s kein Anlegen',
    async (who) => {
      const response = await as(who, 'POST', '/legal-entities', einzel);
      expect(response.statusCode).toBe(403);
    },
  );

  it('zeigt Technikern keine Rechtsträger', async () => {
    await create();
    expect((await as('technician', 'GET', '/legal-entities')).statusCode).toBe(403);
  });

  describe('Nummernkreis', () => {
    it('schließt mit einer Startnummer an ein anderes Programm an', async () => {
      const entity = await create({ ...einzel, invoiceNumberStart: { year: 2026, number: 37 } });
      expect(entity.nextInvoiceNumber).toBe('2026-0037');
      const issued = await database.db
        .transaction()
        .execute((trx) => issueInvoiceNumber(trx, entity.id, now));
      expect(issued).toBe('2026-0037');
    });

    it('lässt die Startnummer nach der ersten vergebenen Nummer nicht mehr ändern', async () => {
      const entity = await create();
      await database.db.transaction().execute((trx) => issueInvoiceNumber(trx, entity.id, now));

      const response = await as('admin', 'PUT', `/legal-entities/${entity.id}`, {
        ...einzel,
        name: 'Darf nicht gespeichert werden',
        invoiceNumberStart: { year: 2026, number: 1 },
        version: 1,
      });

      expect(response.statusCode).toBe(409);
      expectMatchesContract('/legal-entities/{legalEntityId}', 'put', response);
      const current = await as('admin', 'GET', `/legal-entities/${entity.id}`);
      expect(current.json()).toMatchObject({
        name: 'Beispiel Kanalservice e.U.',
        nextInvoiceNumber: '2026-0002',
        version: 1,
      });
    });

    it('erlaubt die Startnummer für ein Jahr ohne vergebene Nummern', async () => {
      const entity = await create();
      await database.db.transaction().execute((trx) => issueInvoiceNumber(trx, entity.id, now));
      const response = await as('admin', 'PUT', `/legal-entities/${entity.id}`, {
        ...einzel,
        invoiceNumberStart: { year: 2027, number: 5 },
        version: 1,
      });
      expect(response.statusCode).toBe(200);
      now = new Date('2027-02-01T10:00:00Z');
      expect((await as('admin', 'GET', `/legal-entities/${entity.id}`)).json()).toMatchObject({
        nextInvoiceNumber: '2027-0005',
      });
    });
  });

  describe('ändern und archivieren', () => {
    it('ändert mit Version und protokolliert die Änderung', async () => {
      const entity = await create();
      const response = await as('admin', 'PUT', `/legal-entities/${entity.id}`, {
        ...einzel,
        defaultPaymentTermDays: 30,
        version: 1,
      });
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/legal-entities/{legalEntityId}', 'put', response);
      expect(response.json()).toMatchObject({ defaultPaymentTermDays: 30, version: 2 });

      const stale = await as('admin', 'PUT', `/legal-entities/${entity.id}`, {
        ...einzel,
        version: 1,
      });
      expect(stale.statusCode).toBe(409);

      const entries = await database.db
        .selectFrom('audit_log')
        .select(['actor_subject', 'action', 'changes'])
        .where('entity_id', '=', entity.id)
        .orderBy('id')
        .execute();
      expect(entries.map((entry) => entry.action)).toEqual([
        'legal_entity.created',
        'legal_entity.updated',
      ]);
      expect(entries[1]).toMatchObject({
        actor_subject: 'sub-admin',
        changes: { defaultPaymentTermDays: { before: 14, after: 30 } },
      });
    });

    it('nimmt dem archivierten Rechtsträger den Standard und stellt ihn wieder her', async () => {
      const entity = await create();

      const archived = await as('admin', 'POST', `/legal-entities/${entity.id}/archive`);
      expect(archived.statusCode).toBe(200);
      expectMatchesContract('/legal-entities/{legalEntityId}/archive', 'post', archived);
      expect(archived.json()).toMatchObject({ isDefault: false });
      expect(archived.json()).toHaveProperty('archivedAt');
      const list = await as('admin', 'GET', '/legal-entities');
      expect((list.json() as { items: unknown[] }).items).toEqual([]);

      const restored = await as('admin', 'POST', `/legal-entities/${entity.id}/restore`);
      expectMatchesContract('/legal-entities/{legalEntityId}/restore', 'post', restored);
      expect(restored.json()).not.toHaveProperty('archivedAt');
    });

    it('antwortet 404 für unbekannte Rechtsträger', async () => {
      const response = await as(
        'admin',
        'GET',
        '/legal-entities/00000000-0000-4000-8000-000000000000',
      );
      expect(response.statusCode).toBe(404);
      expectMatchesContract('/legal-entities/{legalEntityId}', 'get', response);
    });
  });
});
