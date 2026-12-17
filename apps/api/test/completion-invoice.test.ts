import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { signedWorkReport } from './helpers/documents.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only; the IBAN is the common example IBAN, not a real account. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const SENDER = 'rechnung@example.test';
const entity = {
  name: 'Beispiel Kanalservice e.U.',
  legalForm: 'registered_sole_proprietorship',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  phone: '0664 1234567',
  email: 'office@example.test',
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
  bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT61 1904 3002 3457 3201', bic: 'BKAUCAAUXXX' }],
};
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
const mia = {
  type: 'private',
  firstName: 'Mia',
  lastName: 'Mieterin',
  email: 'mia@example.test',
  billingAddress: address,
  phones: [],
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  email: 'verwaltung@example.test',
  billingAddress: { street: 'Verwaltungsweg 3', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  collectiveInvoice: true,
  purchaseOrderRequired: false,
  contacts: [],
};
/** Montag, 14.12.2026, 08:05 bis 09:10 in Wien, 28 km: 185,00 + 3 × 34,50 + 8 × 2,80 = 310,90 € */
const billing = (version: number, patch: object = {}) => ({
  workStartedAt: '2026-12-14T07:05:00Z',
  workEndedAt: '2026-12-14T08:10:00Z',
  outcome: 'success',
  distanceKm: 28,
  customItems: [],
  version,
  ...patch,
});

type HistoryEntry = { action: string; actor: string; automatic?: boolean; reason?: string };

describe('Rechnung beim Abschluss des Einsatzes', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let now: Date;
  let technician: string;
  let customerId: string;
  let managerId: string;
  let propertyId: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    // Montag, 14.12.2026, 11:00 in Wien.
    now = new Date('2026-12-14T10:00:00Z');
    database = await createMigratedDatabase();
    await addStaff(database.db);
    technician = (
      await database.db
        .selectFrom('app_user')
        .select('id')
        .where('username', '=', 'techniker')
        .executeTakeFirstOrThrow()
    ).id;
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => now,
      mail: { sender: SENDER },
    });
    as = requestAs(app, signer);
    expect((await as('admin', 'POST', '/legal-entities', entity)).statusCode).toBe(201);
    await as('admin', 'POST', '/price-lists', {
      name: 'Website',
      isDefault: true,
      periods: [website],
    });
    customerId = ((await as('dispatcher', 'POST', '/customers', mia)).json() as { id: string }).id;
    managerId = (
      (await as('dispatcher', 'POST', '/customers', verwaltung)).json() as { id: string }
    ).id;
    propertyId = (
      (await as('dispatcher', 'POST', '/properties', { address, units: [] })).json() as {
        id: string;
      }
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  /** A job with one visit by the technician, on site since 08:05 (Vienna). */
  async function onSite(billToId = customerId) {
    const job = (
      await as('dispatcher', 'POST', '/jobs', {
        clientId: billToId,
        billToId,
        propertyId,
        problemArea: 'kitchen',
        description: 'Abfluss verstopft',
        urgency: 'normal',
        channel: 'phone',
      })
    ).json() as { id: string };
    const visit = (
      await as('dispatcher', 'POST', `/jobs/${job.id}/visits`, {
        plannedStart: '2026-12-14T07:00:00Z',
        durationMinutes: 90,
        crewIds: [technician],
        leadTechnicianId: technician,
      })
    ).json() as { id: string };
    const arrived = await as('technician', 'POST', `/visits/${visit.id}/progress`, {
      step: 'on_site',
      at: '2026-12-14T07:05:00Z',
    });
    expect(arrived.statusCode).toBe(200);
    // Ohne Bericht kein Abschluss; die Fälle hier drehen sich um die Rechnung.
    const reported = await as('technician', 'PUT', `/visits/${visit.id}/report`, {
      side: 'inside',
      causes: ['Fett'],
      methods: ['Spirale'],
      result: 'resolved',
      version: 1,
    });
    expect(reported.statusCode).toBe(200);
    // Ebenso ohne unterschriebenen Arbeitsbericht.
    await signedWorkReport(database.db, visit.id);
    return { jobId: job.id, visitId: visit.id };
  }

  async function record(visitId: string, patch: object = {}) {
    const current = (await as('technician', 'GET', `/visits/${visitId}/billing`)).json() as {
      version: number;
    };
    const response = await as(
      'technician',
      'PUT',
      `/visits/${visitId}/billing`,
      billing(current.version, patch),
    );
    expect(response.statusCode).toBe(200);
  }

  const complete = (visitId: string, at = '2026-12-14T08:10:00Z') =>
    as('technician', 'POST', `/visits/${visitId}/progress`, { step: 'completed', at });

  const invoicesOf = (visitId: string) =>
    database.db
      .selectFrom('invoice')
      .select(['id', 'status', 'number', 'issue_date', 'service_date', 'gross_total_cents'])
      .where('visit_id', '=', visitId)
      .execute();

  const jobStatus = async (jobId: string) =>
    ((await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string }).status;

  async function history(jobId: string) {
    const response = await as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', response);
    return (response.json() as { items: HistoryEntry[] }).items;
  }

  it('stellt die Rechnung beim Abschluss aus und verschickt sie', async () => {
    const { jobId, visitId } = await onSite();
    await record(visitId);

    const response = await complete(visitId);
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/progress', 'post', response);
    expect((response.json() as { billing?: { locked: boolean } }).billing?.locked).toBe(true);

    const [invoice, ...more] = await invoicesOf(visitId);
    expect(more).toEqual([]);
    expect(invoice).toMatchObject({ status: 'issued', issue_date: '2026-12-14' });
    expect(invoice?.number).toBeTruthy();
    expect(invoice?.gross_total_cents).toBe(31090);
    expect(await jobStatus(jobId)).toBe('invoiced');

    const mails = await database.db
      .selectFrom('outgoing_mail')
      .select(['recipient', 'kind'])
      .where('invoice_id', '=', invoice?.id ?? '')
      .execute();
    expect(mails).toEqual([expect.objectContaining({ recipient: 'mia@example.test' })]);

    // Auslöser ist der Techniker, der abgeschlossen hat.
    const audit = await database.db
      .selectFrom('audit_log')
      .select(['actor_subject', 'changes'])
      .where('action', '=', 'invoice.issued')
      .executeTakeFirstOrThrow();
    expect(audit.actor_subject).toBe('sub-technician');
    expect(audit.changes).toMatchObject({ visitId, automatic: true });
    expect((await history(jobId)).find((entry) => entry.action === 'invoice_issued')).toMatchObject(
      { actor: 'techniker', automatic: true },
    );
  });

  it('legt die Rechnung in den Prüfkorb, wenn eine Prüfregel greift', async () => {
    const { jobId, visitId } = await onSite();
    await record(visitId, {
      customItems: [{ description: 'Rohrstück DN 100', quantity: 1, unitPriceCents: 1290 }],
    });

    expect((await complete(visitId)).statusCode).toBe(200);

    const [invoice] = await invoicesOf(visitId);
    expect(invoice).toMatchObject({ status: 'in_review', number: null });
    expect(await jobStatus(jobId)).toBe('done');
    const held = (await history(jobId)).find((entry) => entry.action === 'invoice_held');
    expect(held).toMatchObject({ actor: 'techniker', automatic: true });
    expect(held?.reason).toContain('Freie Position');
  });

  it('gibt Kunden mit Sammelrechnung keine Einzelrechnung', async () => {
    const { jobId, visitId } = await onSite(managerId);
    await record(visitId);

    expect((await complete(visitId)).statusCode).toBe(200);

    expect(await invoicesOf(visitId)).toEqual([]);
    expect(await jobStatus(jobId)).toBe('done');
    expect((await history(jobId)).some((entry) => entry.action === 'invoice_not_issued')).toBe(
      false,
    );
    const pending = await as('accounting', 'GET', '/collective-invoices/pending?month=2026-12');
    const groups = (pending.json() as { groups: { visits: { visitId: string }[] }[] }).groups;
    expect(groups.flatMap((group) => group.visits.map((visit) => visit.visitId))).toEqual([
      visitId,
    ]);
  });

  it('lehnt den Abschluss ohne erfasste Abrechnung ab', async () => {
    const { jobId, visitId } = await onSite();

    const response = await complete(visitId);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      title: 'Abrechnung fehlt',
      detail:
        'Vor dem Abschluss bitte die Abrechnung erfassen: Ergebnis, Arbeitszeit und Kilometer.',
    });
    expect(await jobStatus(jobId)).toBe('in_progress');
    expect(await invoicesOf(visitId)).toEqual([]);
    const steps = await database.db
      .selectFrom('visit_progress')
      .select('step')
      .where('visit_id', '=', visitId)
      .execute();
    expect(steps.map((row) => row.step)).toEqual(['on_site']);
  });

  it('nimmt den Abschluss an, auch wenn für die Rechnung etwas fehlt, und sagt warum', async () => {
    const { jobId, visitId } = await onSite();
    await record(visitId);
    await database.db.deleteFrom('vat_period').execute();

    expect((await complete(visitId)).statusCode).toBe(200);

    expect(await invoicesOf(visitId)).toEqual([]);
    expect(await jobStatus(jobId)).toBe('done');
    const missing = (await history(jobId)).find((entry) => entry.action === 'invoice_not_issued');
    expect(missing).toMatchObject({ actor: 'techniker' });
    expect(missing?.reason).toMatch(/^Umsatzsteuer-Status fehlt: /);
  });

  it('verrechnet einen ohne Netz abgeschlossenen Einsatz, sobald die Meldung ankommt', async () => {
    const { visitId } = await onSite();
    await record(visitId);
    // Die Meldung von gestern Nachmittag kommt erst am nächsten Morgen an.
    now = new Date('2026-12-15T07:00:00Z');

    expect((await complete(visitId, '2026-12-14T15:00:00Z')).statusCode).toBe(200);

    const [invoice] = await invoicesOf(visitId);
    expect(invoice).toMatchObject({
      status: 'issued',
      issue_date: '2026-12-15',
      service_date: '2026-12-14',
    });
    expect(invoice?.number).toBeTruthy();
  });

  it('stellt bei derselben Meldung keine zweite Rechnung aus', async () => {
    const { visitId } = await onSite();
    await record(visitId);
    await complete(visitId);
    expect((await complete(visitId)).statusCode).toBe(200);
    expect(await invoicesOf(visitId)).toHaveLength(1);
  });
});
