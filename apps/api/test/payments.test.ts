import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

type Balance = {
  paidCents?: number;
  openCents?: number;
  paymentStatus?: string;
  overdue?: boolean;
  status: string;
};

describe('Zahlungen', () => {
  let signer: TestSigner;
  let t: Invoicing;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    t = await startInvoicing(signer);
  });
  afterEach(async () => {
    await t.close();
  });

  const pay = (invoiceId: string, body: object, who: 'accounting' | 'dispatcher' = 'accounting') =>
    t.as(who, 'POST', `/invoices/${invoiceId}/payments`, body);
  const invoiceOf = async (id: string) =>
    (await t.as('accounting', 'GET', `/invoices/${id}`)).json() as Balance;

  it('erfasst Teilzahlungen und rechnet bezahlt, offen und überfällig aus', async () => {
    const invoice = await t.issuedInvoice();
    expect(await invoiceOf(invoice.id)).toMatchObject({
      paidCents: 0,
      openCents: 31090,
      paymentStatus: 'open',
      overdue: false,
    });

    const first = await pay(invoice.id, {
      paidOn: '2026-12-14',
      amountCents: 10000,
      note: ' bar ',
    });
    expect(first.statusCode).toBe(201);
    expectMatchesContract('/invoices/{invoiceId}/payments', 'post', first);
    expect(first.json()).toMatchObject({
      invoiceId: invoice.id,
      paidOn: '2026-12-14',
      amountCents: 10000,
      note: 'bar',
      recordedBy: 'buchhaltung',
    });
    expect(await invoiceOf(invoice.id)).toMatchObject({
      paidCents: 10000,
      openCents: 21090,
      paymentStatus: 'partially_paid',
    });

    // Am 29.12. in Wien ist die Rechnung (fällig 28.12.) überfällig, am 28.12. noch nicht.
    t.setNow(new Date('2026-12-28T22:59:00Z'));
    expect((await invoiceOf(invoice.id)).overdue).toBe(false);
    t.setNow(new Date('2026-12-28T23:00:00Z'));
    expect((await invoiceOf(invoice.id)).overdue).toBe(true);
    const open = await t.as('accounting', 'GET', '/invoices?open=true');
    expectMatchesContract('/invoices', 'get', open);
    expect(open.json()).toMatchObject({
      items: [{ id: invoice.id, openCents: 21090, overdue: true, paymentStatus: 'partially_paid' }],
    });

    await pay(invoice.id, { paidOn: '2026-12-29', amountCents: 21090 });
    expect(await invoiceOf(invoice.id)).toMatchObject({
      paidCents: 31090,
      openCents: 0,
      paymentStatus: 'paid',
      overdue: false,
    });
    expect(
      ((await t.as('accounting', 'GET', '/invoices?open=true')).json() as { items: unknown[] })
        .items,
    ).toEqual([]);

    const list = await t.as('management', 'GET', `/invoices/${invoice.id}/payments`);
    expectMatchesContract('/invoices/{invoiceId}/payments', 'get', list);
    expect(
      (list.json() as { items: { paidOn: string; amountCents: number }[] }).items.map((item) => [
        item.paidOn,
        item.amountCents,
      ]),
    ).toEqual([
      ['2026-12-14', 10000],
      ['2026-12-29', 21090],
    ]);

    // Zu viel bezahlt
    await pay(invoice.id, { paidOn: '2026-12-29', amountCents: 500 });
    expect(await invoiceOf(invoice.id)).toMatchObject({
      paidCents: 31590,
      openCents: 0,
      paymentStatus: 'overpaid',
    });
  });

  it('listet offene Posten mit der ältesten Fälligkeit zuerst', async () => {
    const older = await t.issuedInvoice();
    t.setNow(new Date('2026-12-16T10:00:00Z'));
    const newer = await t.issuedInvoice();
    const ids = (
      (await t.as('accounting', 'GET', '/invoices?open=true')).json() as { items: { id: string }[] }
    ).items.map((item) => item.id);
    expect(ids).toEqual([older.id, newer.id]);
    expect(
      ((await t.as('accounting', 'GET', '/invoices')).json() as { items: { id: string }[] })
        .items[0]?.id,
    ).toBe(newer.id);
  });

  it('entfernt eine falsch erfasste Zahlung und hält beides im Verlauf fest', async () => {
    const invoice = await t.issuedInvoice();
    const payment = (
      await pay(invoice.id, { paidOn: '2026-12-14', amountCents: 31090 })
    ).json() as {
      id: string;
    };
    expect((await t.as('dispatcher', 'DELETE', `/payments/${payment.id}`)).statusCode).toBe(403);
    expect((await t.as('accounting', 'DELETE', `/payments/${payment.id}`)).statusCode).toBe(204);
    expect((await t.as('accounting', 'DELETE', `/payments/${payment.id}`)).statusCode).toBe(404);
    expect(await invoiceOf(invoice.id)).toMatchObject({ paidCents: 0, paymentStatus: 'open' });

    const history = await t.as('dispatcher', 'GET', `/jobs/${invoice.jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    expect((history.json() as { items: object[] }).items.slice(-2)).toMatchObject([
      { action: 'payment_recorded', invoiceNumber: invoice.number, amountCents: 31090 },
      { action: 'payment_removed', invoiceNumber: invoice.number, amountCents: 31090 },
    ]);
  });

  it('prüft Datum, Betrag, Rechnung und Rolle', async () => {
    const invoice = await t.issuedInvoice();
    const errors = async (body: object) =>
      ((await pay(invoice.id, body)).json() as { errors: { pointer: string; detail: string }[] })
        .errors;
    expect(await errors({ paidOn: '2026-12-15', amountCents: 100 })).toEqual([
      { pointer: '/paidOn', detail: 'Der Zahlungseingang darf nicht in der Zukunft liegen.' },
    ]);
    expect((await errors({ paidOn: '14.12.2026', amountCents: 0 })).map((e) => e.pointer)).toEqual([
      '/paidOn',
      '/amountCents',
    ]);
    expect((await errors({ paidOn: '2026-12-14', amountCents: 10.5 }))[0]?.pointer).toBe(
      '/amountCents',
    );
    for (const who of ['dispatcher'] as const) {
      expect(
        (await pay(invoice.id, { paidOn: '2026-12-14', amountCents: 100 }, who)).statusCode,
      ).toBe(403);
    }
    expect((await t.as('technician', 'GET', `/invoices/${invoice.id}/payments`)).statusCode).toBe(
      403,
    );
    expect(
      (await t.as('accounting', 'GET', '/invoices/00000000-0000-4000-8000-000000000000/payments'))
        .statusCode,
    ).toBe(404);

    // Storno: keine neuen Zahlungen, weder für die stornierte Rechnung noch für die Stornorechnung
    await pay(invoice.id, { paidOn: '2026-12-14', amountCents: 5000 });
    const storno = (
      await t.as('accounting', 'POST', `/invoices/${invoice.id}/cancel`, { reason: 'Doppelt' })
    ).json() as { id: string } & Balance;
    expect(storno).not.toHaveProperty('paymentStatus');
    for (const id of [invoice.id, storno.id]) {
      const refused = await pay(id, { paidOn: '2026-12-14', amountCents: 100 });
      expect(refused.statusCode).toBe(409);
    }
    // Bezahltes Geld auf einer stornierten Rechnung bleibt sichtbar, zum Verrechnen oder Zurückzahlen.
    expect(await invoiceOf(invoice.id)).toMatchObject({
      status: 'cancelled',
      paidCents: 5000,
      openCents: 0,
      paymentStatus: 'overpaid',
      overdue: false,
    });
  });
});
