import { sql } from 'kysely';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesContract } from './helpers/contract.js';
import { firma, startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

type Limit = {
  legalEntityName: string;
  revenueCents: number;
  externalRevenueCents: number;
  totalCents: number;
  previousYearTotalCents: number;
  level: string;
};

describe('Kleinunternehmergrenze', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let entityId: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    t = await startInvoicing(signer);
    entityId = (
      await t.database.db.selectFrom('legal_entity').select('id').executeTakeFirstOrThrow()
    ).id;
  });
  afterEach(async () => {
    await t.close();
  });

  const external = (year: number, amountCents: number, note?: string) =>
    t.as('admin', 'PUT', `/legal-entities/${entityId}/external-revenues/${year}`, {
      amountCents,
      ...(note === undefined ? {} : { note }),
    });
  const limits = async (query = '') => {
    const response = await t.as('accounting', 'GET', `/small-business-limits${query}`);
    expect(response.statusCode).toBe(200);
    return response.json() as { year: number; items: Limit[] };
  };
  const only = async () => {
    const { items } = await limits();
    expect(items).toHaveLength(1);
    return items[0] as Limit;
  };
  const invoiceFor = (visitId: string) => t.as('accounting', 'POST', `/visits/${visitId}/invoice`);
  const problem = (response: { json: () => unknown }) =>
    response.json() as { title: string; detail: string };

  it('zählt Rechnungen und Stornos nach Leistungsdatum, dazu den Umsatz außerhalb, und stuft ein', async () => {
    const response = await t.as('management', 'GET', '/small-business-limits');
    expectMatchesContract('/small-business-limits', 'get', response);
    expect(response.json()).toEqual({
      year: 2026,
      items: [
        {
          legalEntityId: entityId,
          legalEntityName: 'Beispiel Kanalservice GmbH',
          year: 2026,
          revenueCents: 0,
          externalRevenueCents: 0,
          totalCents: 0,
          previousYearTotalCents: 0,
          noticeCents: 4_400_000,
          limitCents: 5_500_000,
          toleranceCents: 6_050_000,
          level: 'below',
        },
      ],
    });

    const first = await t.issuedInvoice();
    expect((await only()).revenueCents).toBe(31090);
    expect(
      (
        await t.as('accounting', 'POST', `/invoices/${first.id}/cancel`, {
          reason: 'Doppelt verrechnet',
        })
      ).statusCode,
    ).toBe(201);
    expect((await only()).revenueCents).toBe(0);
    await t.issuedInvoice();

    // 43.700,00 € + 310,90 € = 44.010,90 € ≥ 44.000 €: Hinweis ab 80 %
    expect((await external(2026, 4_370_000)).statusCode).toBe(200);
    expect(await only()).toMatchObject({
      revenueCents: 31090,
      externalRevenueCents: 4_370_000,
      totalCents: 4_401_090,
      level: 'notice',
    });
    // 54.690,00 € + 310,90 € = 55.000,90 € > 55.000 €
    await external(2026, 5_469_000);
    expect(await only()).toMatchObject({ totalCents: 5_500_090, level: 'over_limit' });
    await external(2026, 5_468_910);
    expect(await only()).toMatchObject({ totalCents: 5_500_000, level: 'notice' });

    await external(2025, 5_500_001);
    expect(await only()).toMatchObject({
      previousYearTotalCents: 5_500_001,
      level: 'previous_year_over',
    });
    // 2025 war der Rechtsträger laut Umsatzsteuer-Status noch nicht Kleinunternehmer
    expect(await limits('?year=2025')).toEqual({ year: 2025, items: [] });
    expect(
      (await t.as('accounting', 'GET', '/small-business-limits?year=zwanzig')).statusCode,
    ).toBe(400);
  });

  it('stellt keine Rechnung ohne Umsatzsteuer über 60.500 € aus, nach der Umstellung mit 20 %', async () => {
    // Genau 60.500,00 € sind noch steuerfrei.
    await external(2026, 6_050_000 - 31090);
    const atTolerance = await t.issuedInvoice();
    expect(atTolerance.number).toBe('2026-0001');

    const { visitId } = await t.billedVisit();
    const refused = await invoiceFor(visitId);
    expect(refused.statusCode).toBe(409);
    expectMatchesContract('/visits/{visitId}/invoice', 'post', refused);
    expect(problem(refused)).toMatchObject({
      title: 'Kleinunternehmergrenze überschritten',
      detail:
        'Mit dieser Rechnung läge der Jahresumsatz 2026 bei 60.810,90 € und damit über 60.500,00 €. ' +
        'Ab dieser Rechnung gilt Umsatzsteuerpflicht. Bitte den Admin, beim Rechtsträger die ' +
        'Regelbesteuerung ab dem Leistungsdatum 14.12.2026 einzutragen; dann geht die Rechnung ' +
        'mit 20 % hinaus.',
    });
    expect(
      await t.database.db
        .selectFrom('invoice')
        .select('id')
        .where('visit_id', '=', visitId)
        .execute(),
    ).toEqual([]);

    await sql`insert into vat_period (legal_entity_id, valid_from, status)
      values (${entityId}, '2026-12-14', 'standard')`.execute(t.database.db);
    const taxed = await invoiceFor(visitId);
    expect(taxed.statusCode).toBe(201);
    // Lückenlos: der abgelehnte Versuch hat keine Nummer verbraucht.
    expect(taxed.json()).toMatchObject({
      number: '2026-0002',
      vat: { status: 'standard', ratePercent: 20 },
      grossTotalCents: 37308,
    });
    expect(await only()).toMatchObject({ totalCents: 6_087_308, level: 'over_tolerance' });
  });

  it('stoppt auch die Freigabe aus dem Prüfkorb und sagt, dass die Rechnung neu entstehen muss', async () => {
    // Ab 100 € hält der Prüfkorb jede Rechnung zurück.
    await t.as('admin', 'PUT', '/review-rules', {
      items: [{ key: 'amount_threshold', enabled: true, thresholdCents: 10000 }],
    });
    const { visitId } = await t.billedVisit();
    const held = (await invoiceFor(visitId)).json() as { id: string; status: string };
    expect(held.status).toBe('in_review');

    await external(2026, 6_040_000);
    const refused = await t.as('dispatcher', 'POST', `/invoices/${held.id}/release`);
    expect(refused.statusCode).toBe(409);
    expectMatchesContract('/invoices/{invoiceId}/release', 'post', refused);
    expect(problem(refused).detail).toMatch(
      /bei 60\.710,90 € .* Diese Rechnung bitte danach im Prüfkorb verwerfen und aus der Abrechnung neu erstellen\.$/,
    );
    expect(
      ((await t.as('accounting', 'GET', `/invoices/${held.id}`)).json() as { status: string })
        .status,
    ).toBe('in_review');

    await external(2026, 0);
    expect((await t.as('dispatcher', 'POST', `/invoices/${held.id}/release`)).statusCode).toBe(200);
  });

  it('stellt nichts ohne Umsatzsteuer aus, wenn das Vorjahr über der Grenze lag', async () => {
    await external(2025, 5_500_001, 'Umsatz 2025 laut Steuerberater');
    const { visitId } = await t.billedVisit();
    const refused = await invoiceFor(visitId);
    expect(refused.statusCode).toBe(409);
    expect(problem(refused)).toMatchObject({
      title: 'Keine Kleinunternehmerregelung',
      detail: expect.stringContaining(
        '2025 lag der Jahresumsatz bei 55.000,01 € und damit über 55.000,00 €. 2026 gilt deshalb ' +
          'Umsatzsteuerpflicht. Bitte den Admin, beim Rechtsträger die Regelbesteuerung ab 01.01.2026',
      ),
    });
    await external(2025, 5_500_000);
    expect((await invoiceFor(visitId)).statusCode).toBe(201);
  });

  it('lässt bei zwei gleichzeitigen Rechnungen an der Grenze nur eine durch', async () => {
    await external(2026, 6_050_000 - 31090);
    const first = await t.billedVisit();
    const second = await t.billedVisit();
    const results = await Promise.all([invoiceFor(first.visitId), invoiceFor(second.visitId)]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([201, 409]);
  });

  it('lässt nur Admins Umsätze außerhalb des CRM eintragen, mit Audit-Log', async () => {
    const empty = await t.as('admin', 'GET', `/legal-entities/${entityId}/external-revenues`);
    expectMatchesContract('/legal-entities/{legalEntityId}/external-revenues', 'get', empty);
    expect(empty.json()).toEqual({ items: [] });

    const saved = await external(2026, 1_200_000, ' Jänner bis März vor dem CRM ');
    expect(saved.statusCode).toBe(200);
    expectMatchesContract('/legal-entities/{legalEntityId}/external-revenues/{year}', 'put', saved);
    expect(saved.json()).toEqual({
      year: 2026,
      amountCents: 1_200_000,
      note: 'Jänner bis März vor dem CRM',
      updatedAt: '2026-12-14T10:00:00.000Z',
    });
    await external(2025, 300_000);
    await external(2026, 1_250_000);
    const list = (
      await t.as('admin', 'GET', `/legal-entities/${entityId}/external-revenues`)
    ).json() as {
      items: { year: number; amountCents: number; note?: string }[];
    };
    expect(list.items.map((item) => [item.year, item.amountCents, item.note])).toEqual([
      [2026, 1_250_000, undefined],
      [2025, 300_000, undefined],
    ]);

    const future = await external(2027, 100);
    expect(future.statusCode).toBe(400);
    expect(JSON.stringify(future.json())).toContain('Das Jahr darf nicht in der Zukunft liegen.');
    expect((await external(2026, -1)).statusCode).toBe(400);
    expect((await external(2026, 12.5)).statusCode).toBe(400);
    expect(
      (
        await t.as(
          'admin',
          'PUT',
          '/legal-entities/00000000-0000-4000-8000-000000000000/external-revenues/2026',
          { amountCents: 1 },
        )
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await t.as('accounting', 'PUT', `/legal-entities/${entityId}/external-revenues/2026`, {
          amountCents: 1,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await t.as('accounting', 'GET', `/legal-entities/${entityId}/external-revenues`)).statusCode,
    ).toBe(403);
    expect((await t.as('dispatcher', 'GET', '/small-business-limits')).statusCode).toBe(403);
    expect((await t.as('technician', 'GET', '/small-business-limits')).statusCode).toBe(403);
    expect((await t.as('admin', 'GET', '/small-business-limits')).statusCode).toBe(200);

    const audit = await t.database.db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('action', '=', 'legal_entity.external_revenue_set')
      .orderBy('id')
      .execute();
    expect(audit[0]).toEqual({
      action: 'legal_entity.external_revenue_set',
      changes: { year: 2026, amountCents: 1_200_000, note: 'Jänner bis März vor dem CRM' },
    });
    expect(audit[2]?.changes).toMatchObject({
      year: 2026,
      amountCentsBefore: 1_200_000,
      amountCents: 1_250_000,
      noteBefore: 'Jänner bis März vor dem CRM',
    });
  });
});
