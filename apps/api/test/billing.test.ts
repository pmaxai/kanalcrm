import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { atNight, calculate, percentOf } from '../src/billing/calculate.js';
import { austrianHolidays, easterSunday, holidayOn } from '../src/holidays.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Website prices (concept, 13.12.2026). */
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
const facts = (start: string, end: string, patch: object = {}) => ({
  workStartedAt: new Date(start),
  workEndedAt: new Date(end),
  outcome: 'success' as const,
  distanceKm: 0,
  customItems: [],
  ...patch,
});

describe('Feiertage', () => {
  it('kennt die 13 gesetzlichen Feiertage samt Ostern', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    const year2026 = austrianHolidays(2026);
    expect(year2026.size).toBe(13);
    expect(year2026.get('2026-04-06')).toBe('Ostermontag');
    expect(year2026.get('2026-05-14')).toBe('Christi Himmelfahrt');
    expect(year2026.get('2026-05-25')).toBe('Pfingstmontag');
    expect(year2026.get('2026-06-04')).toBe('Fronleichnam');
    expect([...austrianHolidays(2027).keys()]).toEqual(
      expect.arrayContaining(['2027-03-29', '2027-05-06', '2027-05-17', '2027-05-27']),
    );
    expect(holidayOn('2026-12-25')).toBe('Christtag');
    expect(holidayOn('2026-12-24')).toBeUndefined();
    expect(holidayOn('2026-12-31')).toBeUndefined();
  });
});

describe('Berechnung', () => {
  it('rechnet die Nachtzeit über Mitternacht', () => {
    expect(atNight('18:00', '18:00', '07:00')).toBe(true);
    expect(atNight('17:59', '18:00', '07:00')).toBe(false);
    expect(atNight('06:59', '18:00', '07:00')).toBe(true);
    expect(atNight('07:00', '18:00', '07:00')).toBe(false);
    expect(atNight('12:30', '12:00', '13:00')).toBe(true);
    expect(atNight('12:30', '00:00', '00:00')).toBe(false);
  });

  it('rundet Prozente kaufmännisch auf ganze Cent', () => {
    expect(percentOf(12345, 70)).toBe(8642); // 8641,5
    expect(percentOf(12344, 70)).toBe(8641); // 8640,8
    expect(percentOf(1, 50)).toBe(1); // 0,5
    expect(percentOf(21950, 70)).toBe(15365);
  });

  it('zählt angefangene Viertelstunden nach den enthaltenen 30 Minuten', () => {
    const quarters = (minutes: number) =>
      calculate(
        website,
        facts(
          '2026-12-14T07:00:00Z',
          new Date(Date.parse('2026-12-14T07:00:00Z') + minutes * 60_000).toISOString(),
        ),
      ).lineItems.find((item) => item.kind === 'extra_quarter_hours')?.quantity ?? 0;
    expect(quarters(30)).toBe(0);
    expect(quarters(31)).toBe(1);
    expect(quarters(45)).toBe(1);
    expect(quarters(46)).toBe(2);
  });

  it('rechnet Fixpreis, Viertelstunden, Kilometer und freie Positionen ohne Zuschlag', () => {
    // Montag, 14.12.2026, 08:00 bis 09:05 in Wien, 28 km
    const result = calculate(
      website,
      facts('2026-12-14T07:00:00Z', '2026-12-14T08:05:00Z', {
        distanceKm: 28,
        customItems: [{ description: 'Siphon', quantity: 2, unitPriceCents: 1290 }],
      }),
    );
    expect(result.workMinutes).toBe(65);
    expect(result.lineItems.map((item) => [item.kind, item.quantity, item.amountCents])).toEqual([
      ['flat_rate', 1, 18500],
      ['extra_quarter_hours', 3, 10350],
      ['mileage', 8, 2240],
      ['custom', 2, 2580],
    ]);
    expect(result.netTotalCents).toBe(33670);
    expect(result.surcharge).toBeUndefined();
  });

  it('entscheidet den Zuschlag allein nach dem Arbeitsbeginn in Wiener Zeit', () => {
    // 17:50 bis 18:40 im Winter: kein Zuschlag
    expect(
      calculate(website, facts('2026-12-14T16:50:00Z', '2026-12-14T17:40:00Z')).surcharge,
    ).toBeUndefined();
    // 18:00 im Winter (17:00 UTC) und im Sommer (16:00 UTC)
    const winter = calculate(website, facts('2026-12-14T17:00:00Z', '2026-12-14T17:30:00Z'));
    expect(winter.surcharge).toEqual({ percent: 70, reasons: ['night'] });
    expect(winter.lineItems.at(-1)).toMatchObject({ kind: 'surcharge', amountCents: 12950 });
    expect(winter.netTotalCents).toBe(31450);
    expect(
      calculate(website, facts('2026-07-01T16:00:00Z', '2026-07-01T16:30:00Z')).surcharge?.reasons,
    ).toEqual(['night']);
    expect(
      calculate(website, facts('2026-07-01T15:59:00Z', '2026-07-01T16:30:00Z')).surcharge,
    ).toBeUndefined();
  });

  it('rechnet Kein Erfolg mit Kilometern und Zuschlag am Sonntag', () => {
    // Sonntag, 13.12.2026, 10:00, 25 km
    const result = calculate(
      website,
      facts('2026-12-13T09:00:00Z', '2026-12-13T09:20:00Z', {
        outcome: 'no_success',
        distanceKm: 25,
      }),
    );
    expect(result.lineItems.map((item) => [item.kind, item.amountCents])).toEqual([
      ['no_success', 7500],
      ['mileage', 1400],
      ['surcharge', 6230],
    ]);
    expect(result.lineItems[2]?.description).toBe('Zuschlag 70 % (Sonntag)');
    expect(result.netTotalCents).toBe(15130);
  });

  it('zieht einen Abschlag zuletzt ab, auf alles einschließlich Zuschlag', () => {
    // 18:00, 30 Minuten: 185,00 + 70 % = 314,50; davon 10 % = 31,45
    const night = calculate(website, facts('2026-12-14T17:00:00Z', '2026-12-14T17:30:00Z'), 10);
    expect(
      night.lineItems.map((item) => [item.kind, item.description, item.amountCents]).slice(-2),
    ).toEqual([
      ['surcharge', 'Zuschlag 70 % (nachts)', 12950],
      ['discount', 'Abschlag 10 %', -3145],
    ]);
    expect(night.netTotalCents).toBe(28305);
    // 185,00 + 34,50 = 219,50; 15 % = 32,925 → 32,93
    const day = calculate(website, facts('2026-12-14T07:00:00Z', '2026-12-14T07:40:00Z'), 15);
    expect(day.lineItems.at(-1)).toMatchObject({
      kind: 'discount',
      quantity: 1,
      unitPriceCents: -3293,
      amountCents: -3293,
    });
    expect(day.netTotalCents).toBe(18657);
  });

  it('kennt Feiertage, aber nicht den Heiligen Abend', () => {
    const christmas = calculate(website, facts('2026-12-25T09:00:00Z', '2026-12-25T09:30:00Z'));
    expect(christmas.surcharge).toEqual({
      percent: 70,
      reasons: ['public_holiday'],
      holiday: 'Christtag',
    });
    expect(christmas.lineItems.at(-1)?.description).toBe('Zuschlag 70 % (Feiertag Christtag)');
    expect(
      calculate(website, facts('2026-12-24T09:00:00Z', '2026-12-24T09:30:00Z')).surcharge,
    ).toBeUndefined();
  });
});

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };

describe('Abrechnung am Einsatz', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let technician: string;
  let jobId: string;
  let visitId: string;
  let customerId: string;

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
    app = buildApp({ db: database.db, verifyToken: signer.verifier });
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
    customerId = customer.id;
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
    // Der Auftrag stammt vom 10.12.2026.
    await sql`update job set created_at = '2026-12-10T09:00:00Z' where id = ${jobId}`.execute(
      database.db,
    );
    visitId = (
      (
        await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
          plannedStart: '2026-12-14T07:00:00Z',
          durationMinutes: 60,
          crewIds: [technician],
          leadTechnicianId: technician,
        })
      ).json() as { id: string }
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  const priceList = (periods: object[] = [website]) =>
    as('admin', 'POST', '/price-lists', { name: 'Website', isDefault: true, periods });
  const billing = (patch: object = {}) => ({
    workStartedAt: '2026-12-14T07:05:00Z',
    workEndedAt: '2026-12-14T08:10:00Z',
    outcome: 'success',
    distanceKm: 28,
    customItems: [{ description: 'Siphon', quantity: 1, unitPriceCents: 1290 }],
    version: 1,
    ...patch,
  });
  const pointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);

  it('zeigt eine leere Abrechnung, solange nichts erfasst ist', async () => {
    const response = await as('accounting', 'GET', `/visits/${visitId}/billing`);
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/billing', 'get', response);
    expect(response.json()).toEqual({
      visitId,
      recorded: false,
      customItems: [],
      lineItems: [],
      netTotalCents: 0,
      version: 1,
    });
  });

  it('verlangt eine gültige Preisliste', async () => {
    const response = await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing());
    expect(response.statusCode).toBe(409);
    expect((response.json() as { title: string }).title).toBe('Keine Preisliste');
  });

  it('erfasst, berechnet mit dem Preisstand vom Tag der Auftragsanlage und protokolliert', async () => {
    await priceList([website, { ...website, validFrom: '2026-12-11', flatRateCents: 19500 }]);
    const response = await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing());
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/billing', 'put', response);
    const result = response.json() as {
      recorded: boolean;
      workMinutes: number;
      priceList: { name: string; validFrom: string };
      lineItems: { kind: string; amountCents: number }[];
      netTotalCents: number;
      version: number;
    };
    expect(result).toMatchObject({ recorded: true, workMinutes: 65, version: 2 });
    // Auftrag vom 10.12.: noch der Preisstand ab 01.01.2026
    expect(result.priceList).toMatchObject({ name: 'Website', validFrom: '2026-01-01' });
    expect(result.lineItems.map((item) => [item.kind, item.amountCents])).toEqual([
      ['flat_rate', 18500],
      ['extra_quarter_hours', 10350],
      ['mileage', 2240],
      ['custom', 1290],
    ]);
    expect(result.netTotalCents).toBe(32380);

    const history = (await as('dispatcher', 'GET', `/jobs/${jobId}/history`)).json() as {
      items: { action: string; visitStart?: string }[];
    };
    expect(history.items.at(-1)).toMatchObject({
      action: 'billing_recorded',
      visitStart: '2026-12-14T07:00:00.000Z',
    });
    const audit = await database.db
      .selectFrom('audit_log')
      .selectAll()
      .where('action', '=', 'visit.billing_recorded')
      .executeTakeFirstOrThrow();
    expect(audit.changes).toMatchObject({ jobId, netTotalCents: 32380 });

    // Version des Einsatzes ist gestiegen: der alte Stand gilt nicht mehr.
    expect(
      (await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing())).statusCode,
    ).toBe(409);
    expect(
      (
        await as(
          'dispatcher',
          'PUT',
          `/visits/${visitId}/billing`,
          billing({ version: 2, customItems: [] }),
        )
      ).statusCode,
    ).toBe(200);
  });

  it('hält die Preisliste beim ersten Erfassen fest', async () => {
    const first = (await priceList()).json() as { id: string };
    await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing({ customItems: [] }));
    // Eine andere Standard-Preisliste und das Archivieren der alten ändern nichts mehr.
    await as('admin', 'POST', '/price-lists', {
      name: 'Neu',
      isDefault: true,
      periods: [{ ...website, flatRateCents: 99900 }],
    });
    await as('admin', 'POST', `/price-lists/${first.id}/archive`);
    const read = (await as('dispatcher', 'GET', `/visits/${visitId}/billing`)).json() as {
      priceList: { id: string };
      lineItems: { kind: string; amountCents: number }[];
    };
    expect(read.priceList.id).toBe(first.id);
    expect(read.lineItems[0]).toMatchObject({ kind: 'flat_rate', amountCents: 18500 });
    const again = (
      await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing({ version: 2 }))
    ).json() as {
      priceList: { id: string };
    };
    expect(again.priceList.id).toBe(first.id);
  });

  it('prüft die Angaben und nennt das Feld', async () => {
    await priceList();
    const response = await as(
      'dispatcher',
      'PUT',
      `/visits/${visitId}/billing`,
      billing({
        workEndedAt: '2026-12-14T07:00:00Z',
        distanceKm: -1,
        outcome: 'maybe',
        customItems: [{ description: '', quantity: 0, unitPriceCents: 1.5 }],
      }),
    );
    expect(response.statusCode).toBe(400);
    expect(pointers(response).sort()).toEqual([
      '/customItems/0/description',
      '/customItems/0/quantity',
      '/customItems/0/unitPriceCents',
      '/distanceKm',
      '/outcome',
    ]);
    const order = await as(
      'dispatcher',
      'PUT',
      `/visits/${visitId}/billing`,
      billing({ workEndedAt: '2026-12-14T07:00:00Z' }),
    );
    expect(pointers(order)).toEqual(['/workEndedAt']);
  });

  it('lässt Techniker nur Einsätze ihrer Besetzung erfassen', async () => {
    await priceList();
    expect(
      (await as('technician', 'PUT', `/visits/${visitId}/billing`, billing())).statusCode,
    ).toBe(200);
    expect((await as('technician', 'GET', `/visits/${visitId}/billing`)).statusCode).toBe(200);
    expect(
      (await as('accounting', 'PUT', `/visits/${visitId}/billing`, billing({ version: 2 })))
        .statusCode,
    ).toBe(403);

    await database.db.deleteFrom('visit_crew').where('visit_id', '=', visitId).execute();
    expect((await as('technician', 'GET', `/visits/${visitId}/billing`)).statusCode).toBe(403);
    expect(
      (await as('technician', 'PUT', `/visits/${visitId}/billing`, billing({ version: 2 })))
        .statusCode,
    ).toBe(403);
  });

  it('rechnet abgesagte Einsätze und verrechnete Aufträge nicht ab', async () => {
    await priceList();
    await as('dispatcher', 'POST', `/visits/${visitId}/cancel`, {});
    const cancelled = await as(
      'dispatcher',
      'PUT',
      `/visits/${visitId}/billing`,
      billing({ version: 2 }),
    );
    expect(cancelled.statusCode).toBe(409);
    expect((cancelled.json() as { title: string }).title).toBe('Einsatz abgesagt');
    expect(
      (await as('dispatcher', 'GET', '/visits/9c3a0000-0000-4000-8000-000000000999/billing'))
        .statusCode,
    ).toBe(404);
  });

  describe('Sonderkonditionen', () => {
    const customerBody = {
      type: 'private',
      lastName: 'Mieterin',
      billingAddress: address,
      phones: [],
      collectiveInvoice: false,
      purchaseOrderRequired: false,
      contacts: [],
    };
    const setConditions = async (conditions: object, version = 1) =>
      as('dispatcher', 'PUT', `/customers/${customerId}`, {
        ...customerBody,
        ...conditions,
        version,
      });

    it('nimmt entweder eine eigene, aktive Preisliste oder einen Abschlag', async () => {
      const own = (await priceList()).json() as { id: string };
      const saved = await setConditions({ priceListId: own.id });
      expect(saved.statusCode).toBe(200);
      expectMatchesContract('/customers/{customerId}', 'put', saved);
      expect(saved.json()).toMatchObject({ priceListId: own.id });

      const both = await setConditions({ priceListId: own.id, discountPercent: 10 }, 2);
      expect(pointers(both)).toEqual(['/discountPercent']);
      expect(pointers(await setConditions({ discountPercent: 0 }, 2))).toEqual([
        '/discountPercent',
      ]);
      await as('admin', 'POST', `/price-lists/${own.id}/archive`);
      expect(pointers(await setConditions({ priceListId: own.id }, 2))).toEqual(['/priceListId']);
      expect(
        pointers(await setConditions({ priceListId: '9c3a0000-0000-4000-8000-000000000999' }, 2)),
      ).toEqual(['/priceListId']);

      const audit = await database.db
        .selectFrom('audit_log')
        .selectAll()
        .where('entity_id', '=', customerId)
        .where('action', '=', 'customer.updated')
        .executeTakeFirstOrThrow();
      expect(Object.keys(audit.changes as object)).toContain('priceListId');
    });

    it('lässt Techniker beim Anlegen keine Sonderkondition vergeben', async () => {
      const response = await as('technician', 'POST', '/customers', {
        ...customerBody,
        discountPercent: 10,
      });
      expect(response.statusCode).toBe(403);
      expect((await as('technician', 'POST', '/customers', customerBody)).statusCode).toBe(201);
    });

    it('rechnet mit der eigenen Preisliste des Rechnungsempfängers', async () => {
      await priceList();
      const own = (
        await as('admin', 'POST', '/price-lists', {
          name: 'Rahmenvertrag',
          isDefault: false,
          periods: [{ ...website, flatRateCents: 16000 }],
        })
      ).json() as { id: string };
      await setConditions({ priceListId: own.id });
      const result = (
        await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing({ customItems: [] }))
      ).json() as {
        priceList: { name: string };
        lineItems: { kind: string; amountCents: number }[];
      };
      expect(result.priceList.name).toBe('Rahmenvertrag');
      expect(result.lineItems[0]).toMatchObject({ kind: 'flat_rate', amountCents: 16000 });
    });

    it('zieht den Abschlag ab und hält ihn beim ersten Erfassen fest', async () => {
      await priceList();
      await setConditions({ discountPercent: 10 });
      const first = await as(
        'dispatcher',
        'PUT',
        `/visits/${visitId}/billing`,
        billing({ customItems: [] }),
      );
      expectMatchesContract('/visits/{visitId}/billing', 'put', first);
      // 185,00 + 3 × 34,50 + 8 × 2,80 = 310,90; 10 % = 31,09
      expect(first.json()).toMatchObject({ discountPercent: 10, netTotalCents: 27981 });
      const items = (first.json() as { lineItems: { kind: string; amountCents: number }[] })
        .lineItems;
      expect(items.at(-1)).toEqual(
        expect.objectContaining({ kind: 'discount', amountCents: -3109 }),
      );

      // Spätere Änderungen am Kunden ändern die erfasste Abrechnung nicht.
      await setConditions({ discountPercent: 50 }, 2);
      const again = await as(
        'dispatcher',
        'PUT',
        `/visits/${visitId}/billing`,
        billing({ version: 2, customItems: [] }),
      );
      expect(again.json()).toMatchObject({ discountPercent: 10, netTotalCents: 27981 });
    });

    it('nimmt die Standard-Preisliste, wenn die eigene archiviert ist', async () => {
      await priceList();
      const own = (
        await as('admin', 'POST', '/price-lists', {
          name: 'Alt',
          isDefault: false,
          periods: [{ ...website, flatRateCents: 10000 }],
        })
      ).json() as { id: string };
      await setConditions({ priceListId: own.id });
      await as('admin', 'POST', `/price-lists/${own.id}/archive`);
      const result = (
        await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing({ customItems: [] }))
      ).json() as { priceList: { name: string } };
      expect(result.priceList.name).toBe('Website');
    });
  });
});
