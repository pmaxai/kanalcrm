import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const rechtstraeger = {
  name: 'Beispiel Kanalservice e.U.',
  legalForm: 'registered_sole_proprietorship',
  address,
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
  bankAccounts: [],
};
const mieterin = {
  type: 'private',
  firstName: 'Mia',
  lastName: 'Mieterin',
  billingAddress: address,
  phones: ['0664 1234567'],
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  billingAddress: { street: 'Musterring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  collectiveInvoice: true,
  purchaseOrderRequired: true,
  contacts: [],
};

describe('jobs', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let now: Date;
  let ids: { client: string; manager: string; property: string; unit: string; otherUnit: string };

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    now = new Date('2026-06-15T10:00:00Z');
    app = buildApp({ db: database.db, verifyToken: signer.verifier, clock: () => now });
    as = requestAs(app, signer);
    await as('admin', 'POST', '/legal-entities', rechtstraeger);
    const client = (
      (await as('dispatcher', 'POST', '/customers', mieterin)).json() as { id: string }
    ).id;
    const manager = (
      (await as('dispatcher', 'POST', '/customers', verwaltung)).json() as { id: string }
    ).id;
    const property = (
      await as('dispatcher', 'POST', '/properties', {
        label: 'Wohnhausanlage Nord',
        address,
        managerId: manager,
        units: [{ staircase: '2', door: '5' }],
      })
    ).json() as { id: string; units: { id: string }[] };
    const other = (
      await as('dispatcher', 'POST', '/properties', {
        address: { ...address, street: 'Andere Gasse 1' },
        units: [{ door: '1' }],
      })
    ).json() as { units: { id: string }[] };
    ids = {
      client,
      manager,
      property: property.id,
      unit: property.units[0]?.id ?? '',
      otherUnit: other.units[0]?.id ?? '',
    };
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  const job = (patch: object = {}) => ({
    clientId: ids.client,
    billToId: ids.client,
    propertyId: ids.property,
    unitId: ids.unit,
    siteContact: { name: 'Hausbesorger Huber', phone: '0699 11122233' },
    problemArea: 'kitchen',
    description: 'Küchenabfluss verstopft, Wasser steht in der Spüle',
    urgency: 'today',
    channel: 'phone',
    ...patch,
  });

  async function create(patch: object = {}) {
    const response = await as('dispatcher', 'POST', '/jobs', job(patch));
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; number: string; version: number } & Record<
      string,
      unknown
    >;
  }

  const errorPointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);

  describe('anlegen', () => {
    it('legt einen Auftrag mit getrennten Rollen und dem Standard-Rechtsträger an', async () => {
      const response = await as(
        'dispatcher',
        'POST',
        '/jobs',
        job({ billToId: ids.manager, purchaseOrderNumber: 'B-77' }),
      );

      expect(response.statusCode).toBe(201);
      expectMatchesContract('/jobs', 'post', response);
      expect(response.json()).toMatchObject({
        number: 'A-2026-0001',
        status: 'open',
        legalEntity: { name: 'Beispiel Kanalservice e.U.' },
        client: { id: ids.client, displayName: 'Mia Mieterin' },
        billTo: { id: ids.manager, displayName: 'Beispiel Hausverwaltung GmbH' },
        property: { id: ids.property, displayName: 'Wohnhausanlage Nord' },
        unit: { id: ids.unit, displayName: 'Stiege 2, Top 5' },
        siteContact: { name: 'Hausbesorger Huber', phone: '+4369911122233' },
        purchaseOrderNumber: 'B-77',
        version: 1,
      });
    });

    it('vergibt Auftragsnummern fortlaufend je Jahr nach Wiener Zeit', async () => {
      expect((await create()).number).toBe('A-2026-0001');
      expect((await create()).number).toBe('A-2026-0002');
      now = new Date('2026-12-31T23:30:00Z');
      expect((await create()).number).toBe('A-2027-0001');
    });

    it('protokolliert das Anlegen', async () => {
      const created = await create();
      const [entry] = await database.db
        .selectFrom('audit_log')
        .selectAll()
        .where('entity_id', '=', created.id)
        .execute();
      expect(entry).toMatchObject({ actor_subject: 'sub-dispatcher', action: 'job.created' });
    });

    it.each([
      [
        'Rechnungsempfänger verlangt Bestellnummer',
        () => job({ billToId: ids.manager }),
        '/purchaseOrderNumber',
      ],
      ['Einheit eines anderen Objekts', () => job({ unitId: ids.otherUnit }), '/unitId'],
      [
        'unbekannter Auftraggeber',
        () => job({ clientId: '00000000-0000-4000-8000-000000000000' }),
        '/clientId',
      ],
      ['leere Beschreibung', () => job({ description: '  ' }), '/description'],
      ['unbekannte Dringlichkeit', () => job({ urgency: 'sofort' }), '/urgency'],
      [
        'Ansprechpartner ohne Namen',
        () => job({ siteContact: { phone: '0664 1234567' } }),
        '/siteContact/name',
      ],
    ])('lehnt ab: %s', async (_, body, pointer) => {
      const response = await as('dispatcher', 'POST', '/jobs', body());
      expect(response.statusCode).toBe(400);
      expectMatchesContract('/jobs', 'post', response);
      expect(errorPointers(response)).toContain(pointer);
    });

    it('verlangt einen Rechtsträger, wenn keiner Standard ist', async () => {
      await database.db.updateTable('legal_entity').set({ is_default: false }).execute();
      const response = await as('dispatcher', 'POST', '/jobs', job());
      expect(response.statusCode).toBe(400);
      expect(errorPointers(response)).toEqual(['/legalEntityId']);
    });

    it('erlaubt Technikern das Anlegen, aber nicht das Lesen', async () => {
      const response = await as('technician', 'POST', '/jobs', job({ channel: 'on_site' }));
      expect(response.statusCode).toBe(201);
      const { id } = response.json() as { id: string };
      expect((await as('technician', 'GET', '/jobs')).statusCode).toBe(403);
      expect((await as('technician', 'GET', `/jobs/${id}`)).statusCode).toBe(403);
    });

    it.each(['accounting', 'management', 'admin'] as const)(
      'verweigert %s das Anlegen',
      async (who) => {
        expect((await as(who, 'POST', '/jobs', job())).statusCode).toBe(403);
      },
    );
  });

  describe('finden', () => {
    const numbers = async (query: string, who: 'dispatcher' | 'accounting' = 'dispatcher') => {
      const response = await as(who, 'GET', `/jobs${query}`);
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/jobs', 'get', response);
      return (response.json() as { items: { number: string }[] }).items.map((item) => item.number);
    };

    beforeEach(async () => {
      await create({ urgency: 'emergency' });
      await create({ billToId: ids.manager, purchaseOrderNumber: 'B-1', problemArea: 'toilet' });
      const third = await create({ urgency: 'normal' });
      await as('dispatcher', 'POST', `/jobs/${third.id}/status`, { status: 'scheduled' });
    });

    it('listet neueste zuerst und lässt Buchhaltung lesen', async () => {
      expect(await numbers('', 'accounting')).toEqual([
        'A-2026-0003',
        'A-2026-0002',
        'A-2026-0001',
      ]);
    });

    it.each([
      ['Status', '?status=scheduled', ['A-2026-0003']],
      [
        'mehreren Status',
        '?status=open&status=scheduled',
        ['A-2026-0003', 'A-2026-0002', 'A-2026-0001'],
      ],
      ['Dringlichkeit', '?urgency=emergency', ['A-2026-0001']],
      ['Auftragsnummer', '?q=a-2026-0002', ['A-2026-0002']],
      ['Name des Rechnungsempfängers', '?q=hausverwaltung', ['A-2026-0002']],
      ['Adresse', '?q=testgasse%2012&limit=1', ['A-2026-0003']],
    ])('filtert nach %s', async (_, query, expected) => {
      expect(await numbers(query)).toEqual(expected);
    });

    it('filtert nach Kunde als Auftraggeber oder Rechnungsempfänger und nach Objekt', async () => {
      expect(await numbers(`?customerId=${ids.manager}`)).toEqual(['A-2026-0002']);
      expect(await numbers(`?customerId=${ids.client}`)).toHaveLength(3);
      expect(await numbers(`?propertyId=${ids.property}`)).toHaveLength(3);
    });
  });

  describe('ändern und Status', () => {
    it('ändert mit Version und protokolliert die geänderten Felder', async () => {
      const created = await create();
      const response = await as('dispatcher', 'PUT', `/jobs/${created.id}`, {
        ...job({ urgency: 'emergency' }),
        version: 1,
      });
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/jobs/{jobId}', 'put', response);
      expect(response.json()).toMatchObject({ urgency: 'emergency', version: 2 });

      const stale = await as('dispatcher', 'PUT', `/jobs/${created.id}`, { ...job(), version: 1 });
      expect(stale.statusCode).toBe(409);
      expectMatchesContract('/jobs/{jobId}', 'put', stale);
    });

    it('führt einen Auftrag durch die erlaubten Status, mit Grund beim Stornieren', async () => {
      const created = await create();
      const change = (status: string, reason?: string) =>
        as(
          'dispatcher',
          'POST',
          `/jobs/${created.id}/status`,
          reason ? { status, reason } : { status },
        );

      const scheduled = await change('scheduled');
      expect(scheduled.statusCode).toBe(200);
      expectMatchesContract('/jobs/{jobId}/status', 'post', scheduled);
      expect((await change('in_progress')).json()).toMatchObject({ status: 'in_progress' });
      expect((await change('done')).json()).toMatchObject({ status: 'done' });

      const noReason = await change('cancelled');
      expect(noReason.statusCode).toBe(400);
      expect(errorPointers(noReason)).toEqual(['/reason']);

      const cancelled = await change('cancelled', 'Kunde hat selbst repariert');
      expect(cancelled.json()).toMatchObject({
        status: 'cancelled',
        cancellationReason: 'Kunde hat selbst repariert',
      });
      const locked = await as('dispatcher', 'PUT', `/jobs/${created.id}`, { ...job(), version: 5 });
      expect(locked.statusCode).toBe(409);

      const reopened = await change('open');
      expect(reopened.json()).toMatchObject({ status: 'open' });
      expect(reopened.json()).not.toHaveProperty('cancellationReason');
    });

    it.each([
      ['Erledigt', 'done', 'open'],
      ['Storniert', 'cancelled', 'done'],
    ])('verbietet Sprünge ab %s', async (_, from, to) => {
      const created = await create();
      await database.db
        .updateTable('job')
        .set({ status: from, cancellation_reason: 'Test' })
        .where('id', '=', created.id)
        .execute();
      const response = await as('dispatcher', 'POST', `/jobs/${created.id}/status`, { status: to });
      expect(response.statusCode).toBe(409);
      expectMatchesContract('/jobs/{jobId}/status', 'post', response);
    });

    it('setzt „Verrechnet“ nie von Hand und lässt verrechnete Aufträge unverändert', async () => {
      const created = await create();
      const manual = await as('dispatcher', 'POST', `/jobs/${created.id}/status`, {
        status: 'invoiced',
      });
      expect(manual.statusCode).toBe(400);

      await database.db
        .updateTable('job')
        .set({ status: 'invoiced' })
        .where('id', '=', created.id)
        .execute();
      expect(
        (await as('dispatcher', 'PUT', `/jobs/${created.id}`, { ...job(), version: 1 })).statusCode,
      ).toBe(409);
      expect(
        (
          await as('dispatcher', 'POST', `/jobs/${created.id}/status`, {
            status: 'cancelled',
            reason: 'x',
          })
        ).statusCode,
      ).toBe(409);
    });

    it.each(['technician', 'accounting', 'management'] as const)(
      'verweigert %s Änderungen',
      async (who) => {
        const created = await create();
        expect(
          (await as(who, 'PUT', `/jobs/${created.id}`, { ...job(), version: 1 })).statusCode,
        ).toBe(403);
        expect(
          (await as(who, 'POST', `/jobs/${created.id}/status`, { status: 'done' })).statusCode,
        ).toBe(403);
      },
    );
  });

  it('zeigt den Verlauf mit Person, Zeitpunkt, Feldern und Status', async () => {
    const created = await create();
    await as('dispatcher', 'PUT', `/jobs/${created.id}`, {
      ...job({ urgency: 'emergency', notes: 'Hund' }),
      version: 1,
    });
    await as('dispatcher', 'POST', `/jobs/${created.id}/status`, {
      status: 'cancelled',
      reason: 'Doppelt',
    });

    const response = await as('management', 'GET', `/jobs/${created.id}/history`);

    expect(response.statusCode).toBe(200);
    expectMatchesContract('/jobs/{jobId}/history', 'get', response);
    expect((response.json() as { items: unknown[] }).items).toMatchObject([
      { actor: 'disponentin', action: 'created' },
      { actor: 'disponentin', action: 'updated', fields: ['notes', 'urgency'] },
      {
        actor: 'disponentin',
        action: 'status_changed',
        fromStatus: 'open',
        toStatus: 'cancelled',
        reason: 'Doppelt',
      },
    ]);
  });

  it('antwortet 404 für unbekannte Aufträge', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const missing = await as('dispatcher', 'GET', `/jobs/${id}`);
    expect(missing.statusCode).toBe(404);
    expectMatchesContract('/jobs/{jobId}', 'get', missing);
    expect((await as('dispatcher', 'GET', `/jobs/${id}/history`)).statusCode).toBe(404);
  });

  it('lässt eine Einheit mit Aufträgen nicht aus dem Objekt entfernen', async () => {
    await create();
    const property = (await as('dispatcher', 'GET', `/properties/${ids.property}`)).json() as {
      version: number;
    };
    const response = await as('dispatcher', 'PUT', `/properties/${ids.property}`, {
      label: 'Wohnhausanlage Nord',
      address,
      managerId: ids.manager,
      units: [],
      version: property.version,
    });
    expect(response.statusCode).toBe(400);
    expect(errorPointers(response)).toEqual(['/units']);
  });
});
