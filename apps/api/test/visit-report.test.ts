import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const NOW = new Date('2026-12-14T18:00:00Z');

const report = (version: number, patch: object = {}) => ({
  side: 'inside',
  symptoms: 'Wasser staut sich zurück.',
  causes: ['Fett', 'Ablagerungen'],
  methods: ['Spirale'],
  measures: 'Leitung mit der Spirale gereinigt.',
  result: 'resolved',
  version,
  ...patch,
});

interface Report {
  recorded: boolean;
  version: number;
  causes: string[];
  resultNote?: string;
}

describe('Bericht im Einsatz', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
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
    app = buildApp({ db: database.db, verifyToken: signer.verifier, clock: () => NOW });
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
          problemArea: 'bathroom',
          description: 'Dusche rinnt nicht ab',
          urgency: 'normal',
          channel: 'phone',
        })
      ).json() as { id: string }
    ).id;
    visitId = (
      (
        await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
          plannedStart: '2026-12-14T07:00:00Z',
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
  });

  const pointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);

  it('erfasst den Bericht in der App und zeigt ihn dem Büro, mit Verlauf und Audit-Log', async () => {
    const empty = await as('technician', 'GET', `/visits/${visitId}/report`);
    expect(empty.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/report', 'get', empty);
    expect(empty.json()).toEqual({ visitId, recorded: false, causes: [], methods: [], version: 1 });

    const saved = await as('technician', 'PUT', `/visits/${visitId}/report`, report(1));
    expect(saved.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/report', 'put', saved);
    expect(saved.json()).toEqual({
      visitId,
      recorded: true,
      side: 'inside',
      symptoms: 'Wasser staut sich zurück.',
      causes: ['Fett', 'Ablagerungen'],
      methods: ['Spirale'],
      measures: 'Leitung mit der Spirale gereinigt.',
      result: 'resolved',
      version: 2,
      updatedAt: expect.any(String),
    });

    const office = await as('accounting', 'GET', `/visits/${visitId}/report`);
    expect((office.json() as Report).causes).toEqual(['Fett', 'Ablagerungen']);

    const changed = await as(
      'dispatcher',
      'PUT',
      `/visits/${visitId}/report`,
      report(2, {
        causes: ['Wurzeleinwuchs'],
        result: 'recommendation',
        resultNote: 'Kamerainspektion der Leitung empfohlen.',
      }),
    );
    expect(changed.statusCode).toBe(200);
    expect((changed.json() as Report).version).toBe(3);

    const history = await as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    const entries = (history.json() as { items: { action: string; visitStart?: string }[] }).items;
    expect(entries.filter((entry) => entry.action === 'report_recorded')).toEqual([
      expect.objectContaining({ visitStart: '2026-12-14T07:00:00.000Z' }),
      expect.objectContaining({ visitStart: '2026-12-14T07:00:00.000Z' }),
    ]);
    const audit = await database.db
      .selectFrom('audit_log')
      .select('changes')
      .where('entity_id', '=', visitId)
      .where('action', '=', 'visit.report_recorded')
      .orderBy('occurred_at')
      .execute();
    expect(audit).toHaveLength(2);
    expect(audit[1]!.changes).toMatchObject({
      causes: { before: ['Fett', 'Ablagerungen'], after: ['Wurzeleinwuchs'] },
      result: { before: 'resolved', after: 'recommendation' },
      resultNote: { before: null, after: 'Kamerainspektion der Leitung empfohlen.' },
      jobId,
    });
  });

  it('verlangt Ursache, Maßnahmen und bei offenem Ergebnis eine Beschreibung', async () => {
    const missing = await as(
      'technician',
      'PUT',
      `/visits/${visitId}/report`,
      report(1, { causes: [], methods: [], measures: '  ', result: 'not_resolved' }),
    );
    expect(missing.statusCode).toBe(400);
    expect(pointers(missing).sort()).toEqual(['/causes', '/measures', '/resultNote']);

    // Eigene Worte reichen; doppelte Auswahl zählt einmal; behoben braucht keinen Text.
    const own = await as(
      'technician',
      'PUT',
      `/visits/${visitId}/report`,
      report(1, {
        causes: ['Fett', 'Fett'],
        causeNote: 'Fettablagerung im Siphon',
        methods: [],
        resultNote: 'bleibt nicht stehen',
      }),
    );
    expect(own.statusCode).toBe(200);
    expect((own.json() as Report).causes).toEqual(['Fett']);
    expect((own.json() as Report).resultNote).toBeUndefined();
  });

  it('überschreibt keine neuere Fassung und nur die Besetzung und der Disponent erfassen', async () => {
    expect((await as('technician', 'PUT', `/visits/${visitId}/report`, report(1))).statusCode).toBe(
      200,
    );
    const stale = await as('technician', 'PUT', `/visits/${visitId}/report`, report(1));
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ title: 'Inzwischen geändert' });

    expect((await as('accounting', 'PUT', `/visits/${visitId}/report`, report(2))).statusCode).toBe(
      403,
    );
    await database.db.deleteFrom('visit_crew').where('visit_id', '=', visitId).execute();
    expect((await as('technician', 'GET', `/visits/${visitId}/report`)).statusCode).toBe(403);
    expect((await as('technician', 'PUT', `/visits/${visitId}/report`, report(2))).statusCode).toBe(
      403,
    );

    await database.db
      .updateTable('visit')
      .set({ status: 'cancelled' })
      .where('id', '=', visitId)
      .execute();
    const cancelled = await as('dispatcher', 'PUT', `/visits/${visitId}/report`, report(2));
    expect(cancelled.statusCode).toBe(409);
    expect(cancelled.json()).toMatchObject({ title: 'Einsatz abgesagt' });
  });

  it('nimmt einen Abschluss erst mit Bericht an', async () => {
    const response = await as('technician', 'POST', `/visits/${visitId}/progress`, {
      step: 'completed',
      at: '2026-12-14T08:10:00Z',
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      title: 'Bericht fehlt',
      detail: 'Vor dem Abschluss bitte den Bericht erfassen: Ursache, Maßnahmen und Ergebnis.',
    });
  });

  it('gibt der App Bericht und Berichtsvorlagen mit den Einsätzen', async () => {
    await as('technician', 'PUT', `/visits/${visitId}/report`, report(1));
    const mine = await as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z',
    );
    expectMatchesContract('/my-visits', 'get', mine);
    const body = mine.json() as {
      items: { report?: Report }[];
      reportCatalog: { causes: string[]; snippets: { result: string[] } };
    };
    expect(body.items[0]!.report?.causes).toEqual(['Fett', 'Ablagerungen']);
    expect(body.reportCatalog.causes).toEqual([
      'Fett',
      'Fremdkörper',
      'Wurzeleinwuchs',
      'Ablagerungen',
      'Rohrschaden',
    ]);
    expect(body.reportCatalog.snippets.result).toContain('Kamerainspektion der Leitung empfohlen.');
  });

  it('lässt den Admin die Berichtsvorlagen pflegen; erfasste Berichte behalten ihren Text', async () => {
    await as('technician', 'PUT', `/visits/${visitId}/report`, report(1));
    const catalog = await as('technician', 'GET', '/report-catalog');
    expect(catalog.statusCode).toBe(200);
    expectMatchesContract('/report-catalog', 'get', catalog);
    const { version } = catalog.json() as { version: number };

    const body = {
      causes: ['Fett', 'Wurzeln'],
      methods: ['Spirale', 'Hochdruckspülung'],
      snippets: { symptoms: [], measures: ['Spirale eingesetzt.'], result: [] },
      version,
    };
    expect((await as('dispatcher', 'PUT', '/report-catalog', body)).statusCode).toBe(403);
    const saved = await as('admin', 'PUT', '/report-catalog', body);
    expect(saved.statusCode).toBe(200);
    expectMatchesContract('/report-catalog', 'put', saved);
    expect(saved.json()).toMatchObject({ causes: ['Fett', 'Wurzeln'], version: version + 1 });

    const stale = await as('admin', 'PUT', '/report-catalog', body);
    expect(stale.statusCode).toBe(409);
    const empty = await as('admin', 'PUT', '/report-catalog', {
      ...body,
      causes: [],
      version: version + 1,
    });
    expect(empty.statusCode).toBe(400);
    expect(pointers(empty)).toEqual(['/causes']);

    const kept = await as('dispatcher', 'GET', `/visits/${visitId}/report`);
    expect((kept.json() as Report).causes).toEqual(['Fett', 'Ablagerungen']);
    const audit = await database.db
      .selectFrom('audit_log')
      .select('action')
      .where('entity_type', '=', 'report_catalog')
      .execute();
    expect(audit).toEqual([{ action: 'report_catalog.updated' }]);
  });
});
