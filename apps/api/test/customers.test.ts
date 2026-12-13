import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented customers; never real data (CLAUDE.md). */
const privat = {
  type: 'private',
  salutation: 'ms',
  title: 'Dr.',
  firstName: 'Erika',
  lastName: 'Müllner',
  billingAddress: {
    street: 'Testgasse 7/2/4',
    postalCode: '2485',
    city: 'Testdorf',
    country: 'AT',
  },
  phones: ['0664 1234567'],
  email: 'erika@example.test',
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};

const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  billingAddress: { street: 'Musterring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: ['+43 1 5874455'],
  vatId: 'atu 1234 5678',
  paymentTermDays: 30,
  collectiveInvoice: true,
  purchaseOrderRequired: true,
  notes: 'Rechnungen nur per E-Mail',
  contacts: [
    { name: 'Sabine Sachbearbeiterin', jobTitle: 'Sachbearbeiterin', phones: ['0699 11122233'] },
    { name: 'Hans Hausbesorger', phones: [], email: 'hausbesorger@example.test' },
  ],
};

describe('customers', () => {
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

  async function create(body: unknown = privat) {
    const response = await as('dispatcher', 'POST', '/customers', body);
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; number: number; version: number } & Record<
      string,
      unknown
    >;
  }

  const audit = () =>
    database.db
      .selectFrom('audit_log')
      .select(['actor_subject', 'action', 'entity_id', 'changes'])
      .orderBy('id')
      .execute();

  describe('anlegen', () => {
    it('legt einen Privatkunden an, Nummer ab 10001, Telefon international', async () => {
      const response = await as('dispatcher', 'POST', '/customers', privat);

      expect(response.statusCode).toBe(201);
      expectMatchesContract('/customers', 'post', response);
      expect(response.json()).toMatchObject({
        number: 10001,
        displayName: 'Dr. Erika Müllner',
        phones: ['+436641234567'],
        version: 1,
        contacts: [],
      });
      expect(response.json()).not.toHaveProperty('archivedAt');
    });

    it('vergibt die Kundennummern fortlaufend', async () => {
      expect((await create()).number).toBe(10001);
      expect((await create(verwaltung)).number).toBe(10002);
      expect((await create()).number).toBe(10003);
    });

    it('speichert Hausverwaltung mit Kontaktpersonen, UID und Zahlungsziel', async () => {
      const customer = await create(verwaltung);

      expect(customer).toMatchObject({
        displayName: 'Beispiel Hausverwaltung GmbH',
        vatId: 'ATU12345678',
        paymentTermDays: 30,
        collectiveInvoice: true,
        purchaseOrderRequired: true,
        contacts: [
          {
            name: 'Sabine Sachbearbeiterin',
            jobTitle: 'Sachbearbeiterin',
            phones: ['+4369911122233'],
          },
          { name: 'Hans Hausbesorger', phones: [], email: 'hausbesorger@example.test' },
        ],
      });
    });

    it('protokolliert das Anlegen mit Person und Inhalt', async () => {
      const customer = await create();

      const [entry] = await audit();
      expect(entry).toMatchObject({
        actor_subject: 'sub-dispatcher',
        action: 'customer.created',
        entity_id: customer.id,
        changes: { after: { displayName: 'Dr. Erika Müllner', phones: ['+436641234567'] } },
      });
    });

    it('lässt Felder des anderen Kundentyps weg', async () => {
      const customer = await create({ ...verwaltung, firstName: 'Rest', title: 'Ing.' });
      expect(customer).not.toHaveProperty('firstName');
      expect(customer).not.toHaveProperty('title');
    });

    it.each([
      ['Privat ohne Nachname', { ...privat, lastName: '  ' }, '/lastName'],
      ['Verwaltung ohne Namen', { ...verwaltung, companyName: undefined }, '/companyName'],
      ['ungültige Telefonnummer', { ...privat, phones: ['0664 1234567', '12'] }, '/phones/1'],
      [
        'dreistellige PLZ in Österreich',
        { ...privat, billingAddress: { ...privat.billingAddress, postalCode: '248' } },
        '/billingAddress/postalCode',
      ],
      ['ungültige E-Mail', { ...privat, email: 'erika-at-example' }, '/email'],
      ['ungültige UID', { ...verwaltung, vatId: 'U99' }, '/vatId'],
      ['Zahlungsziel über 120 Tage', { ...verwaltung, paymentTermDays: 365 }, '/paymentTermDays'],
      ['unbekanntes Feld', { ...privat, rabatt: 10 }, ''],
      ['fehlende Adresse', { ...privat, billingAddress: undefined }, '/billingAddress'],
    ])('lehnt %s ab und nennt das Feld', async (_, body, pointer) => {
      const response = await as('dispatcher', 'POST', '/customers', body);

      expect(response.statusCode).toBe(400);
      expectMatchesContract('/customers', 'post', response);
      const { errors } = response.json() as { errors: { pointer: string; detail: string }[] };
      expect(errors.map((error) => error.pointer)).toContain(pointer);
      // Die Antwort nennt Regeln, keine eingegebenen Werte.
      expect(JSON.stringify(errors)).not.toMatch(/Müllner|erika-at-example|U99/);
    });

    it('erlaubt Technikern das Anlegen, etwa beim Nachbarn', async () => {
      const response = await as('technician', 'POST', '/customers', privat);
      expect(response.statusCode).toBe(201);
    });

    it.each(['accounting', 'management', 'admin', 'nobody'] as const)(
      'verweigert %s das Anlegen',
      async (who) => {
        const response = await as(who, 'POST', '/customers', privat);
        expect(response.statusCode).toBe(403);
        expectMatchesContract('/customers', 'post', response);
      },
    );
  });

  describe('lesen und suchen', () => {
    it.each(['dispatcher', 'accounting', 'management'] as const)(
      'erlaubt %s das Lesen',
      async (who) => {
        const customer = await create();
        const list = await as(who, 'GET', '/customers');
        const detail = await as(who, 'GET', `/customers/${customer.id}`);

        expect(list.statusCode).toBe(200);
        expectMatchesContract('/customers', 'get', list);
        expect(detail.statusCode).toBe(200);
        expectMatchesContract('/customers/{customerId}', 'get', detail);
      },
    );

    it.each(['technician', 'admin', 'nobody'] as const)(
      'zeigt %s keine bestehenden Kunden',
      async (who) => {
        const customer = await create();
        expect((await as(who, 'GET', '/customers')).statusCode).toBe(403);
        expect((await as(who, 'GET', `/customers/${customer.id}`)).statusCode).toBe(403);
      },
    );

    async function search(q: string, extra = '') {
      const response = await as(
        'dispatcher',
        'GET',
        `/customers?q=${encodeURIComponent(q)}${extra}`,
      );
      expect(response.statusCode).toBe(200);
      return (response.json() as { items: { displayName: string }[] }).items.map(
        (item) => item.displayName,
      );
    }

    it.each([
      ['Nachname ohne Rücksicht auf Groß- und Kleinschreibung', 'müllner'],
      ['Kundennummer', '10001'],
      ['Handynummer national', '0664 1234567'],
      ['Handynummer international', '+43 664 1234567'],
      ['Handynummer ohne Leerzeichen', '06641234567'],
      ['Handynummer mit Schrägstrich', '0664/1234567'],
      ['Teil der Nummer', '1234567'],
      ['E-Mail', 'erika@example.test'],
      ['Straße', 'testgasse'],
      ['Postleitzahl und Ort', '2485 testdorf'],
    ])('findet über %s', async (_, q) => {
      await create();
      await create(verwaltung);
      expect(await search(q)).toEqual(['Dr. Erika Müllner']);
    });

    it('findet über Name und Telefonnummer einer Kontaktperson', async () => {
      await create();
      await create(verwaltung);
      expect(await search('Sabine')).toEqual(['Beispiel Hausverwaltung GmbH']);
      expect(await search('0699 111 222 33')).toEqual(['Beispiel Hausverwaltung GmbH']);
    });

    it('verlangt jedes Wort der Suche', async () => {
      await create();
      expect(await search('erika wien')).toEqual([]);
    });

    it('sucht % und _ wörtlich', async () => {
      await create();
      expect(await search('%')).toEqual([]);
      expect(await search('_')).toEqual([]);
    });

    it('sortiert nach Namen und begrenzt die Treffer', async () => {
      await create(verwaltung);
      await create();
      const all = await search('');
      expect(all).toEqual(['Beispiel Hausverwaltung GmbH', 'Dr. Erika Müllner']);
      expect(await search('', '&limit=1')).toHaveLength(1);
    });

    it('antwortet 404 für einen unbekannten Kunden und 400 für eine ungültige Kennung', async () => {
      const missing = await as(
        'dispatcher',
        'GET',
        '/customers/00000000-0000-4000-8000-000000000000',
      );
      expect(missing.statusCode).toBe(404);
      expectMatchesContract('/customers/{customerId}', 'get', missing);
      expect((await as('dispatcher', 'GET', '/customers/abc')).statusCode).toBe(400);
    });
  });

  describe('ändern', () => {
    it('ändert Angaben, erhöht die Version und protokolliert nur Änderungen', async () => {
      const customer = await create();

      const response = await as('dispatcher', 'PUT', `/customers/${customer.id}`, {
        ...privat,
        phones: ['0664 1234567', '02235 12345'],
        version: 1,
      });

      expect(response.statusCode).toBe(200);
      expectMatchesContract('/customers/{customerId}', 'put', response);
      expect(response.json()).toMatchObject({
        version: 2,
        phones: ['+436641234567', '+43223512345'],
      });
      const entries = await audit();
      expect(entries.at(-1)).toEqual({
        actor_subject: 'sub-dispatcher',
        action: 'customer.updated',
        entity_id: customer.id,
        changes: {
          phones: { before: ['+436641234567'], after: ['+436641234567', '+43223512345'] },
        },
      });
    });

    it('überschreibt keine fremden Änderungen', async () => {
      const customer = await create();
      await as('dispatcher', 'PUT', `/customers/${customer.id}`, { ...privat, version: 1 });

      const stale = await as('dispatcher', 'PUT', `/customers/${customer.id}`, {
        ...privat,
        lastName: 'Älter',
        version: 1,
      });

      expect(stale.statusCode).toBe(409);
      expectMatchesContract('/customers/{customerId}', 'put', stale);
      const current = await as('dispatcher', 'GET', `/customers/${customer.id}`);
      expect(current.json()).toMatchObject({ lastName: 'Müllner', version: 2 });
    });

    it('ändert, ergänzt und entfernt Kontaktpersonen', async () => {
      const customer = await create(verwaltung);
      const [sabine] = customer.contacts as { id: string }[];

      const response = await as('dispatcher', 'PUT', `/customers/${customer.id}`, {
        ...verwaltung,
        version: 1,
        contacts: [
          { id: sabine?.id, name: 'Sabine Sachbearbeiterin', jobTitle: 'Teamleitung', phones: [] },
          { name: 'Neue Kollegin', phones: ['0676 9876543'] },
        ],
      });

      expect(response.statusCode).toBe(200);
      const contacts = (
        response.json() as { contacts: { id: string; name: string; jobTitle?: string }[] }
      ).contacts;
      expect(contacts.map(({ name, jobTitle }) => ({ name, jobTitle }))).toEqual([
        { name: 'Sabine Sachbearbeiterin', jobTitle: 'Teamleitung' },
        { name: 'Neue Kollegin', jobTitle: undefined },
      ]);
      expect(contacts[0]?.id).toBe(sabine?.id);
    });

    it('lehnt Kontaktpersonen anderer Kunden ab', async () => {
      const other = await create(verwaltung);
      const customer = await create();
      const foreign = (other.contacts as { id: string }[])[0]?.id;

      const response = await as('dispatcher', 'PUT', `/customers/${customer.id}`, {
        ...privat,
        version: 1,
        contacts: [{ id: foreign, name: 'Fremd', phones: [] }],
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ errors: [{ pointer: '/contacts/0/id' }] });
    });

    it.each(['technician', 'accounting', 'management'] as const)(
      'verweigert %s das Ändern',
      async (who) => {
        const customer = await create();
        const response = await as(who, 'PUT', `/customers/${customer.id}`, {
          ...privat,
          version: 1,
        });
        expect(response.statusCode).toBe(403);
      },
    );

    it('verlangt die Version', async () => {
      const customer = await create();
      const response = await as('dispatcher', 'PUT', `/customers/${customer.id}`, privat);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ errors: [{ pointer: '/version' }] });
    });
  });

  describe('archivieren', () => {
    it('nimmt den Kunden aus Liste und Suche, ohne zu löschen, und holt ihn zurück', async () => {
      const customer = await create();

      const archived = await as('dispatcher', 'POST', `/customers/${customer.id}/archive`);
      expect(archived.statusCode).toBe(200);
      expectMatchesContract('/customers/{customerId}/archive', 'post', archived);
      expect(archived.json()).toHaveProperty('archivedAt');

      const list = await as('dispatcher', 'GET', '/customers');
      expect((list.json() as { items: unknown[] }).items).toEqual([]);
      const withArchived = await as('dispatcher', 'GET', '/customers?includeArchived=true');
      expect((withArchived.json() as { items: unknown[] }).items).toHaveLength(1);
      expect((await as('accounting', 'GET', `/customers/${customer.id}`)).statusCode).toBe(200);

      const restored = await as('dispatcher', 'POST', `/customers/${customer.id}/restore`);
      expect(restored.statusCode).toBe(200);
      expectMatchesContract('/customers/{customerId}/restore', 'post', restored);
      expect(restored.json()).not.toHaveProperty('archivedAt');

      expect((await audit()).map((entry) => entry.action)).toEqual([
        'customer.created',
        'customer.archived',
        'customer.restored',
      ]);
    });

    it('verweigert Technikern und Buchhaltung das Archivieren', async () => {
      const customer = await create();
      expect((await as('technician', 'POST', `/customers/${customer.id}/archive`)).statusCode).toBe(
        403,
      );
      expect((await as('accounting', 'POST', `/customers/${customer.id}/archive`)).statusCode).toBe(
        403,
      );
    });

    it('antwortet 404 für unbekannte Kunden', async () => {
      const response = await as(
        'dispatcher',
        'POST',
        '/customers/00000000-0000-4000-8000-000000000000/archive',
      );
      expect(response.statusCode).toBe(404);
    });
  });
});
