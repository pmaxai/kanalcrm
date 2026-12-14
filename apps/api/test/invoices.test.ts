import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { reviewReasons } from '../src/invoices/review.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only; the IBAN is the common example IBAN, not a real account. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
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
  salutation: 'ms',
  title: 'Mag.',
  firstName: 'Mia',
  lastName: 'Mieterin',
  billingAddress: address,
  phones: [],
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  billingAddress: { street: 'Verwaltungsweg 3', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  paymentTermDays: 30,
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
/** Montag, 14.12.2026, 08:05 bis 09:10 in Wien, 28 km: 185,00 + 3 × 34,50 + 8 × 2,80 = 310,90 € */
const billing = (version = 1, patch: object = {}) => ({
  workStartedAt: '2026-12-14T07:05:00Z',
  workEndedAt: '2026-12-14T08:10:00Z',
  outcome: 'success',
  distanceKm: 28,
  customItems: [],
  version,
  ...patch,
});

type Invoice = {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  dueDate: string;
  paymentTermDays: number;
  serviceDate: string;
  recipient: { name: string; customerNumber: number; address: object };
  client?: { name: string };
  serviceLocation: { address: object; unit?: string; managerReference?: string };
  seller: { name: string };
  bankAccount: { iban: string };
  lineItems: { kind: string; amountCents: number }[];
  netTotalCents: number;
  vatCents: number;
  grossTotalCents: number;
  vat: { status: string; ratePercent: number; note?: string };
  jobNumber: string;
  purchaseOrderNumber?: string;
};

describe('Rechnungen', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let technician: string;
  let customerId: string;
  let managerId: string;
  let propertyId: string;
  let unitId: string;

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
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => new Date('2026-12-14T10:00:00Z'),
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
    const property = (
      await as('dispatcher', 'POST', '/properties', {
        address,
        managerReference: 'OBJ-0815',
        units: [{ staircase: '2', door: '5' }],
      })
    ).json() as { id: string; units: { id: string }[] };
    propertyId = property.id;
    unitId = property.units[0]?.id ?? '';
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  async function newJob(patch: object = {}) {
    const response = await as('dispatcher', 'POST', '/jobs', {
      clientId: customerId,
      billToId: customerId,
      propertyId,
      problemArea: 'kitchen',
      description: 'Abfluss verstopft',
      urgency: 'normal',
      channel: 'phone',
      ...patch,
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }
  async function billedVisit(jobId: string, patch: object = {}) {
    const visit = (
      await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
        plannedStart: '2026-12-14T07:00:00Z',
        durationMinutes: 60,
        crewIds: [technician],
        leadTechnicianId: technician,
      })
    ).json() as { id: string };
    const recorded = await as(
      'dispatcher',
      'PUT',
      `/visits/${visit.id}/billing`,
      billing(1, patch),
    );
    expect(recorded.statusCode).toBe(200);
    return visit.id;
  }
  const invoiceFor = (visitId: string, who: 'dispatcher' | 'accounting' = 'accounting') =>
    as(who, 'POST', `/visits/${visitId}/invoice`);
  const title = (response: { json: () => unknown }) => (response.json() as { title: string }).title;

  it('stellt eine Rechnung mit Nummer aus und schreibt alle Angaben fest', async () => {
    const jobId = await newJob({ purchaseOrderNumber: 'B-4711', unitId });
    const visitId = await billedVisit(jobId);
    const response = await invoiceFor(visitId);
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/invoice', 'post', response);
    const invoice = response.json() as Invoice;
    expect(invoice).toMatchObject({
      number: '2026-0001',
      status: 'issued',
      issueDate: '2026-12-14',
      serviceDate: '2026-12-14',
      paymentTermDays: 14,
      dueDate: '2026-12-28',
      purchaseOrderNumber: 'B-4711',
      seller: { name: 'Beispiel Kanalservice e.U.' },
      bankAccount: { iban: 'AT611904300234573201' },
      recipient: { name: 'Frau Mag. Mia Mieterin', customerNumber: 10001, address },
      serviceLocation: { address, unit: 'Stiege 2, Top 5', managerReference: 'OBJ-0815' },
      netTotalCents: 31090,
      vatCents: 0,
      grossTotalCents: 31090,
      vat: {
        status: 'small_business',
        ratePercent: 0,
        note: 'Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG',
      },
    });
    expect(invoice).not.toHaveProperty('client');
    expect(invoice.lineItems.map((item) => item.kind)).toEqual([
      'flat_rate',
      'extra_quarter_hours',
      'mileage',
    ]);

    // Die Abrechnung ist jetzt fest und kennt ihre Rechnung.
    const read = (await as('dispatcher', 'GET', `/visits/${visitId}/billing`)).json();
    expect(read).toMatchObject({
      invoice: { id: invoice.id, number: '2026-0001', status: 'issued' },
    });
    const change = await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing(2));
    expect(change.statusCode).toBe(409);
    expect(title(change)).toBe('Rechnung vorhanden');
    expect(title(await invoiceFor(visitId))).toBe('Rechnung vorhanden');

    const fetched = await as('management', 'GET', `/invoices/${invoice.id}`);
    expectMatchesContract('/invoices/{invoiceId}', 'get', fetched);
    expect(fetched.json()).toEqual(invoice);
  });

  it('vergibt Nummern lückenlos, auch wenn ein Versuch scheitert', async () => {
    const first = await billedVisit(await newJob());
    const unbilled = (
      await as('dispatcher', 'POST', `/jobs/${await newJob()}/visits`, {
        plannedStart: '2026-12-15T07:00:00Z',
        durationMinutes: 60,
        crewIds: [technician],
        leadTechnicianId: technician,
      })
    ).json() as { id: string };
    const second = await billedVisit(await newJob());
    expect(((await invoiceFor(first)).json() as Invoice).number).toBe('2026-0001');
    const failed = await invoiceFor(unbilled.id);
    expect(failed.statusCode).toBe(409);
    expect(title(failed)).toBe('Abrechnung fehlt');
    expect(((await invoiceFor(second, 'dispatcher')).json() as Invoice).number).toBe('2026-0002');
  });

  it('weist bei Regelbesteuerung 20 % Umsatzsteuer aus und nimmt das Zahlungsziel des Kunden', async () => {
    await sql`update vat_period set status = 'standard'`.execute(database.db);
    const jobId = await newJob({ clientId: managerId, billToId: managerId });
    const invoice = (await invoiceFor(await billedVisit(jobId))).json() as Invoice;
    // 310,90 € × 20 % = 62,18 €
    expect(invoice).toMatchObject({
      vat: { status: 'standard', ratePercent: 20 },
      netTotalCents: 31090,
      vatCents: 6218,
      grossTotalCents: 37308,
      paymentTermDays: 30,
      dueDate: '2027-01-13',
      recipient: { name: 'Beispiel Hausverwaltung GmbH' },
    });
    expect(invoice.vat).not.toHaveProperty('note');
  });

  it('nennt einen abweichenden Auftraggeber und ändert sich nicht mit dem Kunden', async () => {
    const jobId = await newJob({ clientId: managerId, billToId: customerId });
    const invoice = (await invoiceFor(await billedVisit(jobId))).json() as Invoice;
    expect(invoice.client).toMatchObject({ name: 'Beispiel Hausverwaltung GmbH' });

    await as('dispatcher', 'PUT', `/customers/${customerId}`, {
      ...mia,
      billingAddress: { ...address, street: 'Neue Gasse 1' },
      version: 1,
    });
    const again = (await as('accounting', 'GET', `/invoices/${invoice.id}`)).json() as Invoice;
    expect(again.recipient.address).toEqual(address);
  });

  it('verweigert in der Datenbank jede Änderung an ausgestellten Rechnungen', async () => {
    const invoice = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
    await expect(
      sql`update invoice set net_total_cents = 1 where id = ${invoice.id}`.execute(database.db),
    ).rejects.toThrow(/unveränderlich/);
    await expect(
      sql`update invoice set status = 'draft' where id = ${invoice.id}`.execute(database.db),
    ).rejects.toThrow(/unveränderlich/);
    await expect(
      sql`delete from invoice where id = ${invoice.id}`.execute(database.db),
    ).rejects.toThrow(/unveränderlich/);
    await expect(
      sql`update invoice_line set amount_cents = 1 where invoice_id = ${invoice.id}`.execute(
        database.db,
      ),
    ).rejects.toThrow(/unveränderlich/);
    await expect(
      sql`insert into invoice_line values (${invoice.id}, 9, 'custom', 'x', 1, 1, 1)`.execute(
        database.db,
      ),
    ).rejects.toThrow(/unveränderlich/);
    // Nur der Status darf von ausgestellt auf storniert wechseln (kommt mit dem Storno).
    await sql`update invoice set status = 'cancelled' where id = ${invoice.id}`.execute(
      database.db,
    );
  });

  it('setzt den Auftrag auf Verrechnet, wenn er erledigt ist und jeder abgerechnete Einsatz eine Rechnung hat', async () => {
    const jobId = await newJob();
    const first = await billedVisit(jobId, { outcome: 'no_success', distanceKm: 10 });
    const second = await billedVisit(jobId);
    const status = async () =>
      ((await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string }).status;

    await invoiceFor(first);
    expect(await status()).toBe('scheduled');
    await as('dispatcher', 'POST', `/jobs/${jobId}/status`, { status: 'done' });
    expect(await status()).toBe('done');
    await invoiceFor(second);
    expect(await status()).toBe('invoiced');

    // Umgekehrt: erst die Rechnung, dann erledigt
    const other = await newJob();
    await invoiceFor(await billedVisit(other));
    await as('dispatcher', 'POST', `/jobs/${other}/status`, { status: 'done' });
    expect(
      ((await as('dispatcher', 'GET', `/jobs/${other}`)).json() as { status: string }).status,
    ).toBe('invoiced');

    const history = (await as('dispatcher', 'GET', `/jobs/${jobId}/history`)).json() as {
      items: { action: string; invoiceNumber?: string; reason?: string }[];
    };
    expect(
      history.items
        .filter((item) => item.action === 'invoice_issued')
        .map((item) => item.invoiceNumber),
    ).toEqual(['2026-0001', '2026-0002']);
    expect(history.items.at(-1)).toMatchObject({
      action: 'status_changed',
      reason: 'Alle Einsätze verrechnet',
    });
  });

  it('lässt Einsätze und Aufträge mit Rechnung nicht absagen oder stornieren', async () => {
    const jobId = await newJob();
    const visitId = await billedVisit(jobId);
    await invoiceFor(visitId);
    expect(title(await as('dispatcher', 'POST', `/visits/${visitId}/cancel`, {}))).toBe(
      'Rechnung vorhanden',
    );
    const cancel = await as('dispatcher', 'POST', `/jobs/${jobId}/status`, {
      status: 'cancelled',
      reason: 'Kunde hat abgesagt',
    });
    expect(cancel.statusCode).toBe(409);
    expect(title(cancel)).toBe('Rechnungen vorhanden');
  });

  it('braucht ein Bankkonto am Rechtsträger', async () => {
    await sql`delete from bank_account`.execute(database.db);
    const response = await invoiceFor(await billedVisit(await newJob()));
    expect(response.statusCode).toBe(409);
    expect(title(response)).toBe('Bankkonto fehlt');
  });

  it('listet Rechnungen für Büro und Geschäftsführung, nicht für Techniker', async () => {
    const jobId = await newJob();
    const invoice = (await invoiceFor(await billedVisit(jobId))).json() as Invoice;
    await invoiceFor(await billedVisit(await newJob()));
    const list = await as('management', 'GET', `/invoices?jobId=${jobId}`);
    expectMatchesContract('/invoices', 'get', list);
    expect(list.json()).toEqual({
      items: [
        {
          id: invoice.id,
          kind: 'invoice',
          status: 'issued',
          number: '2026-0001',
          issueDate: '2026-12-14',
          dueDate: '2026-12-28',
          recipientName: 'Frau Mag. Mia Mieterin',
          jobId,
          jobNumber: invoice.jobNumber,
          grossTotalCents: 31090,
          paidCents: 0,
          openCents: 31090,
          paymentStatus: 'open',
          overdue: false,
        },
      ],
    });
    expect(
      ((await as('accounting', 'GET', '/invoices')).json() as { items: unknown[] }).items,
    ).toHaveLength(2);
    expect((await as('technician', 'GET', '/invoices')).statusCode).toBe(403);
    expect((await as('management', 'POST', `/visits/${invoice.id}/invoice`)).statusCode).toBe(403);
  });

  describe('PDF', () => {
    const pdfText = async (invoiceId: string) => {
      const response = await as('accounting', 'GET', `/invoices/${invoiceId}/pdf`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('application/pdf');
      const { text } = await extractText(new Uint8Array(response.rawPayload), { mergePages: true });
      return { response, text: text.replace(/\s+/g, ' ') };
    };

    it('enthält alle festgeschriebenen Angaben und den Bezahl-QR-Code', async () => {
      const jobId = await newJob({ purchaseOrderNumber: 'B-4711', unitId, clientId: managerId });
      const invoice = (await invoiceFor(await billedVisit(jobId))).json() as Invoice;
      const { response, text } = await pdfText(invoice.id);
      expect(response.headers['content-disposition']).toBe(
        'attachment; filename="Rechnung-2026-0001.pdf"',
      );
      for (const expected of [
        'Rechnung 2026-0001',
        'Beispiel Kanalservice e.U.',
        'Frau Mag. Mia Mieterin',
        'Testgasse 12',
        'Rechnungsdatum 14.12.2026',
        'Leistungsdatum 14.12.2026',
        'Kundennummer 10001',
        `Auftrag ${invoice.jobNumber}`,
        'Bestellnummer B-4711',
        'Leistungsort: Testgasse 12, 2485 Testdorf, Stiege 2, Top 5, Objektnummer OBJ-0815',
        'Im Auftrag von: Beispiel Hausverwaltung GmbH',
        'Einsatz zum Fixpreis',
        '185,00 €',
        '103,50 €',
        '22,40 €',
        'Gesamtbetrag 310,90 €',
        'Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG',
        'Zahlbar ohne Abzug bis 28.12.2026 (14 Tage)',
        'IBAN AT61 1904 3002 3457 3201, BIC BKAUCAAUXXX',
        'Verwendungszweck: Rechnung 2026-0001',
        'Zahlen mit Code',
      ]) {
        expect(text).toContain(expected);
      }
      expect(text).not.toContain('Umsatzsteuer 20');
      // Der QR-Code ist als Bild eingebettet.
      expect(response.rawPayload.includes(Buffer.from('/Subtype /Image'))).toBe(true);
    });

    it('weist bei Regelbesteuerung netto, Umsatzsteuer und Gesamtbetrag aus', async () => {
      await sql`update vat_period set status = 'standard'`.execute(database.db);
      const invoice = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      const { text } = await pdfText(invoice.id);
      expect(text).toContain('Summe netto 310,90 €');
      expect(text).toContain('Umsatzsteuer 20 % 62,18 €');
      expect(text).toContain('Gesamtbetrag 373,08 €');
      expect(text).not.toContain('Kleinunternehmer');
    });

    it('bleibt beim festgeschriebenen Stand, auch wenn sich der Kunde ändert', async () => {
      const invoice = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      await as('dispatcher', 'PUT', `/customers/${customerId}`, {
        ...mia,
        billingAddress: { ...address, street: 'Neue Gasse 1' },
        version: 1,
      });
      const { text } = await pdfText(invoice.id);
      expect(text).toContain('Testgasse 12');
      expect(text).not.toContain('Neue Gasse');
    });

    it('gibt es nur für Büro und Geschäftsführung', async () => {
      const invoice = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      expect((await as('management', 'GET', `/invoices/${invoice.id}/pdf`)).statusCode).toBe(200);
      expect((await as('technician', 'GET', `/invoices/${invoice.id}/pdf`)).statusCode).toBe(403);
      expect(
        (await as('accounting', 'GET', '/invoices/9c3a0000-0000-4000-8000-000000000999/pdf'))
          .statusCode,
      ).toBe(404);
    });
  });

  describe('Storno', () => {
    const cancel = (invoiceId: string, reason = 'Falsche Kilometer') =>
      as('accounting', 'POST', `/invoices/${invoiceId}/cancel`, { reason });

    it('stellt eine Stornorechnung mit eigener Nummer und negativen Beträgen aus', async () => {
      const jobId = await newJob();
      const visitId = await billedVisit(jobId);
      const original = (await invoiceFor(visitId)).json() as Invoice;
      await as('dispatcher', 'POST', `/jobs/${jobId}/status`, { status: 'done' });

      const response = await cancel(original.id);
      expect(response.statusCode).toBe(201);
      expectMatchesContract('/invoices/{invoiceId}/cancel', 'post', response);
      const storno = response.json() as Invoice & {
        kind: string;
        cancels: { id: string; number: string };
        cancellationReason: string;
      };
      expect(storno).toMatchObject({
        kind: 'cancellation',
        status: 'issued',
        number: '2026-0002',
        issueDate: '2026-12-14',
        netTotalCents: -31090,
        vatCents: 0,
        grossTotalCents: -31090,
        recipient: original.recipient,
        serviceDate: original.serviceDate,
        cancels: { id: original.id, number: '2026-0001', issueDate: '2026-12-14' },
        cancellationReason: 'Falsche Kilometer',
      });
      expect(storno).not.toHaveProperty('dueDate');
      expect(storno.lineItems.map((item) => item.amountCents)).toEqual([-18500, -10350, -2240]);

      // Die Rechnung bleibt, wie sie war, nur ihr Status ist „Storniert“.
      const after = (
        await as('accounting', 'GET', `/invoices/${original.id}`)
      ).json() as Invoice & {
        cancelledBy: { number: string };
      };
      // Ohne Zahlung schuldet eine stornierte Rechnung nichts mehr; Zahlungsangaben entfallen.
      const {
        paidCents: _paid,
        openCents: _open,
        paymentStatus: _status,
        overdue: _overdue,
        ...unpaid
      } = original as Invoice & Record<string, unknown>;
      expect(after).toEqual({
        ...unpaid,
        status: 'cancelled',
        cancelledBy: {
          id: storno.id,
          kind: 'cancellation',
          status: 'issued',
          number: '2026-0002',
          issueDate: '2026-12-14',
        },
      });
      await expect(
        sql`update invoice set gross_total_cents = 0 where id = ${original.id}`.execute(
          database.db,
        ),
      ).rejects.toThrow(/unveränderlich/);

      // Der Auftrag ist wieder erledigt, die Abrechnung frei, eine neue Rechnung möglich.
      const job = (await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string };
      expect(job.status).toBe('done');
      expect(
        (
          await as(
            'dispatcher',
            'PUT',
            `/visits/${visitId}/billing`,
            billing(2, { distanceKm: 20 }),
          )
        ).statusCode,
      ).toBe(200);
      const fixed = (await invoiceFor(visitId)).json() as Invoice;
      expect(fixed).toMatchObject({ number: '2026-0003', grossTotalCents: 28850 });
      expect(
        ((await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string }).status,
      ).toBe('invoiced');

      const history = (await as('dispatcher', 'GET', `/jobs/${jobId}/history`)).json() as {
        items: {
          action: string;
          invoiceNumber?: string;
          cancellationNumber?: string;
          reason?: string;
        }[];
      };
      expect(history.items.find((item) => item.action === 'invoice_cancelled')).toMatchObject({
        invoiceNumber: '2026-0001',
        cancellationNumber: '2026-0002',
        reason: 'Falsche Kilometer',
      });
      expect(history.items.find((item) => item.reason === 'Rechnung storniert')).toMatchObject({
        action: 'status_changed',
      });
    });

    it('storniert jede Rechnung nur einmal und keine Stornorechnung', async () => {
      const original = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      const storno = (await cancel(original.id)).json() as Invoice;
      const twice = await cancel(original.id);
      expect(twice.statusCode).toBe(409);
      expect(title(twice)).toBe('Nicht stornierbar');
      expect((await cancel(storno.id)).statusCode).toBe(409);
      expect((await cancel('9c3a0000-0000-4000-8000-000000000999')).statusCode).toBe(404);
    });

    it('verlangt einen Grund und die Rolle Buchhaltung', async () => {
      const original = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      const empty = await cancel(original.id, '');
      expect(empty.statusCode).toBe(400);
      expect(
        (empty.json() as { errors: { pointer: string }[] }).errors.map((e) => e.pointer),
      ).toEqual(['/reason']);
      expect(
        (await as('dispatcher', 'POST', `/invoices/${original.id}/cancel`, { reason: 'x' }))
          .statusCode,
      ).toBe(403);
    });

    it('druckt die Stornorechnung mit Verweis und Grund, ohne Zahlungsaufforderung', async () => {
      const original = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      const storno = (await cancel(original.id, 'Doppelt verrechnet')).json() as Invoice;
      const response = await as('accounting', 'GET', `/invoices/${storno.id}/pdf`);
      expect(response.headers['content-disposition']).toBe(
        'attachment; filename="Stornorechnung-2026-0002.pdf"',
      );
      const { text } = await extractText(new Uint8Array(response.rawPayload), { mergePages: true });
      const flat = text.replace(/\s+/g, ' ');
      expect(flat).toContain('Stornorechnung 2026-0002');
      expect(flat).toContain(
        'Diese Stornorechnung hebt die Rechnung 2026-0001 vom 14.12.2026 vollständig auf.',
      );
      expect(flat).toContain('Grund: Doppelt verrechnet');
      expect(flat).toContain('Gesamtbetrag -310,90 €');
      expect(flat).not.toContain('Zahlen mit Code');
      expect(flat).not.toContain('Zahlbar');
    });
  });

  describe('Prüfkorb', () => {
    type Held = Invoice & { reviewReasons?: { rule: string; text: string }[] };
    const siphon = { customItems: [{ description: 'Siphon', quantity: 1, unitPriceCents: 1290 }] };
    const rules = (patch: { key: string; enabled: boolean; thresholdCents?: number }[]) =>
      as('admin', 'PUT', '/review-rules', { items: patch });

    it('kennt die Regeln des Konzepts samt Schwellwert', () => {
      const all = [
        { key: 'amount_threshold' as const, enabled: true, thresholdCents: 40000 },
        { key: 'custom_items' as const, enabled: true },
        { key: 'collective_invoice' as const, enabled: true },
        { key: 'purchase_order_missing' as const, enabled: true },
        { key: 'no_success_with_items' as const, enabled: true },
      ];
      const facts = {
        grossTotalCents: 39999,
        lineKinds: ['flat_rate'],
        collectiveInvoice: false,
        purchaseOrderRequired: false,
        purchaseOrderNumber: null,
      };
      expect(reviewReasons(all, facts)).toEqual([]);
      expect(reviewReasons(all, { ...facts, grossTotalCents: 40000 })).toEqual([
        { rule: 'amount_threshold', text: 'Gesamtbetrag 400,00 € ab 400,00 €' },
      ]);
      expect(
        reviewReasons(all, {
          ...facts,
          lineKinds: ['no_success', 'custom'],
          collectiveInvoice: true,
          purchaseOrderRequired: true,
        }).map((reason) => reason.rule),
      ).toEqual([
        'custom_items',
        'collective_invoice',
        'purchase_order_missing',
        'no_success_with_items',
      ]);
      expect(
        reviewReasons(all, { ...facts, purchaseOrderRequired: true, purchaseOrderNumber: 'B-1' }),
      ).toEqual([]);
      expect(
        reviewReasons(
          all.map((rule) => ({ ...rule, enabled: false })),
          { ...facts, grossTotalCents: 99999, lineKinds: ['custom'], collectiveInvoice: true },
        ),
      ).toEqual([]);
    });

    it('hält eine Rechnung mit freier Position ohne Nummer zurück und stellt sie nach Freigabe aus', async () => {
      const jobId = await newJob();
      const visitId = await billedVisit(jobId, siphon);
      const held = await invoiceFor(visitId);
      expect(held.statusCode).toBe(201);
      expectMatchesContract('/visits/{visitId}/invoice', 'post', held);
      const draft = held.json() as Held;
      expect(draft).toMatchObject({
        status: 'in_review',
        reviewReasons: [{ rule: 'custom_items', text: 'Freie Positionen mit Preis von Hand' }],
      });
      expect(draft).not.toHaveProperty('number');
      expect(draft).not.toHaveProperty('issueDate');

      // Abrechnung gesperrt, im Prüfkorb sichtbar, nicht in der normalen Liste, kein PDF
      expect((await as('dispatcher', 'GET', `/visits/${visitId}/billing`)).json()).toMatchObject({
        invoice: { id: draft.id, status: 'in_review' },
      });
      expect(
        (await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing(2))).statusCode,
      ).toBe(409);
      expect(
        ((await as('accounting', 'GET', '/invoices')).json() as { items: unknown[] }).items,
      ).toEqual([]);
      const queue = await as('dispatcher', 'GET', '/invoices?status=in_review');
      expectMatchesContract('/invoices', 'get', queue);
      expect(queue.json()).toMatchObject({
        items: [{ id: draft.id, reviewReasons: draft.reviewReasons }],
      });
      expect((await as('accounting', 'GET', `/invoices/${draft.id}/pdf`)).statusCode).toBe(404);

      // Ein Entwurf verbraucht keine Nummer.
      const direct = (await invoiceFor(await billedVisit(await newJob()))).json() as Invoice;
      expect(direct.number).toBe('2026-0001');

      await as('dispatcher', 'POST', `/jobs/${jobId}/status`, { status: 'done' });
      const released = await as('dispatcher', 'POST', `/invoices/${draft.id}/release`);
      expect(released.statusCode).toBe(200);
      expectMatchesContract('/invoices/{invoiceId}/release', 'post', released);
      expect(released.json()).toMatchObject({
        status: 'issued',
        number: '2026-0002',
        issueDate: '2026-12-14',
      });
      expect(
        ((await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string }).status,
      ).toBe('invoiced');
      expect((await as('dispatcher', 'POST', `/invoices/${draft.id}/release`)).statusCode).toBe(
        409,
      );

      const history = (await as('dispatcher', 'GET', `/jobs/${jobId}/history`)).json() as {
        items: { action: string; reason?: string; invoiceNumber?: string }[];
      };
      const actions = history.items.map((item) => item.action);
      expect(actions.indexOf('invoice_held')).toBeLessThan(actions.indexOf('invoice_issued'));
      expect(history.items.find((item) => item.action === 'invoice_held')?.reason).toBe(
        'Freie Positionen mit Preis von Hand',
      );
    });

    it('verwirft einen Entwurf und gibt die Abrechnung frei', async () => {
      const visitId = await billedVisit(await newJob(), siphon);
      const draft = (await invoiceFor(visitId)).json() as Held;
      const discarded = await as('accounting', 'POST', `/invoices/${draft.id}/discard`);
      expect(discarded.statusCode).toBe(200);
      expect(discarded.json()).toMatchObject({ status: 'discarded' });
      expect((await as('accounting', 'POST', `/invoices/${draft.id}/discard`)).statusCode).toBe(
        409,
      );

      expect(
        (await as('dispatcher', 'PUT', `/visits/${visitId}/billing`, billing(2))).statusCode,
      ).toBe(200);
      const invoice = (await invoiceFor(visitId)).json() as Invoice;
      expect(invoice).toMatchObject({ status: 'issued', number: '2026-0001' });
    });

    it('hält ab dem Schwellwert zurück; Admins stellen Regeln und Schwellwert ein', async () => {
      // 185,00 + 3 × 34,50 + 180 × 2,80 = 792,50 €
      const far = await billedVisit(await newJob(), { distanceKm: 200 });
      expect((await invoiceFor(far)).json()).toMatchObject({
        status: 'in_review',
        reviewReasons: [{ rule: 'amount_threshold', text: 'Gesamtbetrag 792,50 € ab 400,00 €' }],
      });

      const read = await as('admin', 'GET', '/review-rules');
      expectMatchesContract('/review-rules', 'get', read);
      expect(
        (read.json() as { items: { key: string; enabled: boolean }[] }).items.every(
          (rule) => rule.enabled,
        ),
      ).toBe(true);
      const saved = await rules([
        { key: 'amount_threshold', enabled: true, thresholdCents: 100000 },
        { key: 'custom_items', enabled: false },
      ]);
      expect(saved.statusCode).toBe(200);
      expectMatchesContract('/review-rules', 'put', saved);
      expect(
        (await invoiceFor(await billedVisit(await newJob(), { distanceKm: 200 }))).json(),
      ).toMatchObject({
        status: 'issued',
      });
      expect((await invoiceFor(await billedVisit(await newJob(), siphon))).json()).toMatchObject({
        status: 'issued',
      });

      const missing = await rules([{ key: 'amount_threshold', enabled: true }]);
      expect(missing.statusCode).toBe(400);
      expect(
        (missing.json() as { errors: { pointer: string }[] }).errors.map((e) => e.pointer),
      ).toEqual(['/items/0/thresholdCents']);
      expect((await as('dispatcher', 'GET', '/review-rules')).statusCode).toBe(403);
      expect((await as('dispatcher', 'PUT', '/review-rules', { items: [] })).statusCode).toBe(403);
    });

    it('prüft Sammelrechnung und verpflichtende Bestellnummer', async () => {
      // Die Bestellnummer wurde erst nach der Auftragsanlage verpflichtend.
      const jobId = await newJob({ clientId: managerId, billToId: managerId });
      await as('dispatcher', 'PUT', `/customers/${managerId}`, {
        ...verwaltung,
        collectiveInvoice: true,
        purchaseOrderRequired: true,
        version: 1,
      });
      const draft = (await invoiceFor(await billedVisit(jobId))).json() as Held;
      expect(draft.reviewReasons?.map((reason) => reason.rule)).toEqual([
        'collective_invoice',
        'purchase_order_missing',
      ]);
      expect((await as('management', 'POST', `/invoices/${draft.id}/release`)).statusCode).toBe(
        403,
      );
    });
  });
});
