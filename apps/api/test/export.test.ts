import { unzipSync, strFromU8 } from 'fflate';
import { sql } from 'kysely';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesContract } from './helpers/contract.js';
import { firma, startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

type Export = {
  id: string;
  month: string;
  invoiceCount: number;
  paymentCount: number;
  lateCount: number;
  createdBy: string;
};

const BMD_HEADER =
  'satzart;konto;gkonto;belegnr;belegdatum;buchdatum;buchsymbol;buchcode;prozent;steuercode;betrag;steuer;text;extbelegnr';

describe('Export an den Steuerberater', () => {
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

  const on = (date: string) => t.setNow(new Date(`${date}T10:00:00Z`));
  const create = (month: string, who: 'accounting' | 'management' | 'dispatcher' = 'accounting') =>
    t.as(who, 'POST', '/accounting-exports', { month });
  const pending = async (month: string) =>
    (await t.as('accounting', 'GET', `/accounting-exports/pending?month=${month}`)).json();
  const download = async (id: string) => {
    const response = await t.as('management', 'GET', `/accounting-exports/${id}/zip`);
    expect(response.statusCode).toBe(200);
    return response;
  };
  const filesOf = async (id: string) => unzipSync(new Uint8Array((await download(id)).rawPayload));
  const lines = (file: Uint8Array | undefined) => {
    const bytes = file ?? new Uint8Array();
    // Byte order mark, so Excel reads the umlauts as UTF-8
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = strFromU8(bytes.slice(3));
    expect(text.endsWith('\r\n')).toBe(true);
    return text.slice(0, -2).split('\r\n');
  };
  const recipientOf = async (id: string) =>
    ((await t.as('accounting', 'GET', `/invoices/${id}`)).json() as { recipient: { name: string } })
      .recipient.name;

  it('übergibt Rechnungen, Stornos und Zahlungen des Monats als BMD-Datei, Listen und PDFs', async () => {
    const mia = await t.issuedInvoice();
    const miaName = await recipientOf(mia.id);
    await sql`update vat_period set status = 'standard'`.execute(t.database.db);
    const firmaId = await t.customer(firma);
    const company = await t.issuedInvoice(firmaId);
    const companyName = await recipientOf(company.id);
    const cancelled = await t.as('accounting', 'POST', `/invoices/${company.id}/cancel`, {
      reason: 'Doppelt verrechnet',
    });
    expect(cancelled.statusCode).toBe(201);
    const storno = cancelled.json() as { number: string };
    expect(
      (
        await t.as('accounting', 'POST', `/invoices/${mia.id}/payments`, {
          paidOn: '2026-12-14',
          amountCents: 10000,
          note: 'bar; Rest folgt',
        })
      ).statusCode,
    ).toBe(201);

    const preview = await t.as('management', 'GET', '/accounting-exports/pending?month=2026-12');
    expectMatchesContract('/accounting-exports/pending', 'get', preview);
    expect(preview.json()).toEqual({
      month: '2026-12',
      invoiceCount: 3,
      paymentCount: 1,
      lateCount: 0,
    });

    const created = await create('2026-12');
    expect(created.statusCode).toBe(201);
    expectMatchesContract('/accounting-exports', 'post', created);
    const result = created.json() as Export;
    expect(result).toMatchObject({
      month: '2026-12',
      invoiceCount: 3,
      paymentCount: 1,
      lateCount: 0,
      createdBy: 'buchhaltung',
    });

    const zip = await download(result.id);
    expect(zip.headers['content-type']).toBe('application/zip');
    expect(zip.headers['content-disposition']).toBe(
      'attachment; filename="Export-Steuerberater-2026-12.zip"',
    );
    const files = unzipSync(new Uint8Array(zip.rawPayload));
    expect(Object.keys(files).sort()).toEqual([
      'BMD-Buchungen-2026-12.csv',
      'Belege/Rechnung-2026-0001.pdf',
      'Belege/Rechnung-2026-0002.pdf',
      'Belege/Stornorechnung-2026-0003.pdf',
      'Rechnungsausgangsbuch-2026-12.csv',
      'Zahlungen-2026-12.csv',
    ]);
    for (const name of Object.keys(files).filter((file) => file.endsWith('.pdf'))) {
      expect(strFromU8(files[name]!.slice(0, 5))).toBe('%PDF-');
    }
    expect(storno.number).toBe('2026-0003');

    // Rechnung als Kleinunternehmer: Erlöskonto und Steuercode für steuerfrei, keine Steuer.
    // Rechnung mit 20 %: 310,90 € netto + 62,18 € = 373,08 €, Steuer im Haben negativ.
    // Storno: alles mit umgekehrtem Vorzeichen. Zahlung: Haben am Sammelkonto gegen die Bank.
    expect(lines(files['BMD-Buchungen-2026-12.csv'])).toEqual([
      BMD_HEADER,
      `0;200000;4010;2026-0001;14.12.2026;14.12.2026;AR;1;0;0;310,90;0,00;Rechnung 2026-0001 ${miaName};2026-0001`,
      `0;200000;4000;2026-0002;14.12.2026;14.12.2026;AR;1;20;1;373,08;-62,18;Rechnung 2026-0002 ${companyName};2026-0002`,
      `0;200000;4000;2026-0003;14.12.2026;14.12.2026;AR;1;20;1;-373,08;62,18;Stornorechnung 2026-0003 ${companyName};2026-0003`,
      `0;200000;2800;2026-0001;14.12.2026;14.12.2026;BK;2;;;-100,00;;Zahlung Rechnung 2026-0001 ${miaName};2026-0001`,
    ]);
    expect(lines(files['Rechnungsausgangsbuch-2026-12.csv'])).toEqual([
      'Rechnungsnummer;Art;Rechnungsdatum;Leistungsdatum;Fällig;Kundennummer;Kunde;Auftrag;Netto;USt-Satz;USt;Brutto;Storniert Rechnung',
      expect.stringMatching(
        new RegExp(
          `^2026-0001;Rechnung;14\\.12\\.2026;14\\.12\\.2026;28\\.12\\.2026;\\d+;${miaName};[^;]+;310,90;0 %;0,00;310,90;$`,
        ),
      ),
      expect.stringMatching(/^2026-0002;Rechnung;.*;310,90;20 %;62,18;373,08;$/),
      expect.stringMatching(
        /^2026-0003;Stornorechnung;14\.12\.2026;.*;-310,90;20 %;-62,18;-373,08;2026-0002$/,
      ),
    ]);
    expect(lines(files['Zahlungen-2026-12.csv'])).toEqual([
      'Zahlungsdatum;Rechnungsnummer;Kundennummer;Kunde;Betrag;Notiz',
      expect.stringMatching(
        new RegExp(`^14\\.12\\.2026;2026-0001;\\d+;${miaName};100,00;"bar; Rest folgt"$`),
      ),
    ]);

    const list = await t.as('management', 'GET', '/accounting-exports');
    expectMatchesContract('/accounting-exports', 'get', list);
    expect((list.json() as { items: Export[] }).items).toEqual([result]);

    const audit = await t.database.db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('entity_id', '=', result.id)
      .execute();
    expect(audit).toEqual([
      {
        action: 'accounting_export.created',
        changes: expect.objectContaining({ month: '2026-12', invoiceCount: 3, paymentCount: 1 }),
      },
    ]);
  });

  it('übergibt nichts doppelt und bringt Nachträge im nächsten Export mit', async () => {
    const december = await t.issuedInvoice();
    const first = (await create('2026-12')).json() as Export;
    expect(first.invoiceCount).toBe(1);

    const again = await create('2026-12');
    expect(again.statusCode).toBe(409);
    expect((again.json() as { title: string }).title).toBe('Nichts zu übergeben');
    expect(await pending('2026-12')).toEqual({
      month: '2026-12',
      invoiceCount: 0,
      paymentCount: 0,
      lateCount: 0,
    });

    on('2027-01-12');
    const january = await t.issuedInvoice();
    await t.as('accounting', 'POST', `/invoices/${december.id}/payments`, {
      paidOn: '2026-12-30',
      amountCents: 31090,
    });
    await t.as('accounting', 'POST', `/invoices/${january.id}/payments`, {
      paidOn: '2027-01-12',
      amountCents: 31090,
    });
    expect(await pending('2026-12')).toMatchObject({ invoiceCount: 0, paymentCount: 1 });
    expect(await pending('2027-01')).toEqual({
      month: '2027-01',
      invoiceCount: 1,
      paymentCount: 2,
      lateCount: 1,
    });

    const second = (await create('2027-01')).json() as Export;
    expect(second).toMatchObject({ invoiceCount: 1, paymentCount: 2, lateCount: 1 });
    const files = await filesOf(second.id);
    const bookings = lines(files['BMD-Buchungen-2027-01.csv']);
    expect(bookings.map((line) => line.split(';').slice(3, 7).join(';'))).toEqual([
      'belegnr;belegdatum;buchdatum;buchsymbol',
      '2027-0001;12.01.2027;12.01.2027;AR',
      '2026-0001;30.12.2026;30.12.2026;BK',
      '2027-0001;12.01.2027;12.01.2027;BK',
    ]);
    expect(Object.keys(files).filter((name) => name.startsWith('Belege/'))).toEqual([
      'Belege/Rechnung-2027-0001.pdf',
    ]);

    const list = (await t.as('accounting', 'GET', '/accounting-exports')).json() as {
      items: Export[];
    };
    expect(list.items.map((item) => item.month)).toEqual(['2027-01', '2026-12']);
  });

  it('nimmt keinen Monat in der Zukunft und keinen ungültigen Monat', async () => {
    await t.issuedInvoice();
    const future = await create('2027-01');
    expect(future.statusCode).toBe(400);
    expect(JSON.stringify(future.json())).toContain('Der Monat darf nicht in der Zukunft liegen.');
    expect((await create('2026-13')).statusCode).toBe(400);
    expect(
      (await t.as('accounting', 'GET', '/accounting-exports/pending?month=Dezember')).statusCode,
    ).toBe(400);
    expect((await t.as('accounting', 'GET', '/accounting-exports/pending')).statusCode).toBe(400);
  });

  it('lässt eine übergebene Zahlung nicht mehr entfernen', async () => {
    const invoice = await t.issuedInvoice();
    const pay = async (amountCents: number) =>
      (
        (
          await t.as('accounting', 'POST', `/invoices/${invoice.id}/payments`, {
            paidOn: '2026-12-14',
            amountCents,
          })
        ).json() as { id: string }
      ).id;
    const exported = await pay(10000);
    await create('2026-12');
    const later = await pay(5000);
    const listed = await t.as('accounting', 'GET', `/invoices/${invoice.id}/payments`);
    expectMatchesContract('/invoices/{invoiceId}/payments', 'get', listed);
    const flags = Object.fromEntries(
      (listed.json() as { items: { id: string; exported: boolean }[] }).items.map((payment) => [
        payment.id,
        payment.exported,
      ]),
    );
    expect(flags).toEqual({ [exported]: true, [later]: false });

    const blocked = await t.as('accounting', 'DELETE', `/payments/${exported}`);
    expect(blocked.statusCode).toBe(409);
    expectMatchesContract('/payments/{paymentId}', 'delete', blocked);
    expect((blocked.json() as { title: string }).title).toBe('Zahlung schon übergeben');
    expect((await t.as('accounting', 'DELETE', `/payments/${later}`)).statusCode).toBe(204);
  });

  it('liefert bei jedem Download dieselbe Datei, auch wenn sich die Konten danach ändern', async () => {
    await t.issuedInvoice();
    const first = (await create('2026-12')).json() as Export;
    const before = Buffer.from((await download(first.id)).rawPayload);

    const settings = {
      customerAccount: '33000',
      revenueAccount: '4020',
      revenueAccountExempt: '4030',
      bankAccount: '2810',
      taxCode: '2',
      taxCodeExempt: '9',
    };
    const saved = await t.as('admin', 'PUT', '/export-settings', settings);
    expect(saved.statusCode).toBe(200);
    expectMatchesContract('/export-settings', 'put', saved);
    expect(saved.json()).toEqual(settings);

    t.setNow(new Date('2026-12-15T08:00:00Z'));
    expect(Buffer.from((await download(first.id)).rawPayload).equals(before)).toBe(true);

    await t.issuedInvoice();
    const second = (await create('2026-12')).json() as Export;
    const bookings = lines((await filesOf(second.id))['BMD-Buchungen-2026-12.csv']);
    expect(bookings[1]).toMatch(/^0;33000;4030;2026-0002;15\.12\.2026;15\.12\.2026;AR;1;0;9;/);
  });

  it('lässt nur Admins die Konten einstellen und prüft die Eingaben', async () => {
    const read = await t.as('admin', 'GET', '/export-settings');
    expectMatchesContract('/export-settings', 'get', read);
    expect(read.json()).toEqual({
      customerAccount: '200000',
      revenueAccount: '4000',
      revenueAccountExempt: '4010',
      bankAccount: '2800',
      taxCode: '1',
      taxCodeExempt: '0',
    });
    const invalid = await t.as('admin', 'PUT', '/export-settings', {
      ...(read.json() as object),
      bankAccount: 'Bank',
      taxCode: '1234',
    });
    expect(invalid.statusCode).toBe(400);
    expect(JSON.stringify(invalid.json())).toContain('Bitte nur Ziffern, höchstens 10.');
    expect(JSON.stringify(invalid.json())).toContain('Bitte nur Ziffern, höchstens 3.');
    expect((await t.as('accounting', 'GET', '/export-settings')).statusCode).toBe(403);
    expect((await t.as('accounting', 'PUT', '/export-settings', read.json())).statusCode).toBe(403);

    await t.as('admin', 'PUT', '/export-settings', {
      ...(read.json() as object),
      bankAccount: '2810',
    });
    const audit = await t.database.db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('action', '=', 'export_settings.updated')
      .execute();
    expect(audit).toEqual([
      {
        action: 'export_settings.updated',
        changes: expect.objectContaining({
          before: expect.objectContaining({ bankAccount: '2800' }),
          after: expect.objectContaining({ bankAccount: '2810' }),
        }),
      },
    ]);
  });

  it('prüft die Rollen am Server', async () => {
    await t.issuedInvoice();
    expect((await create('2026-12', 'management')).statusCode).toBe(403);
    expect((await create('2026-12', 'dispatcher')).statusCode).toBe(403);
    expect((await t.as('dispatcher', 'GET', '/accounting-exports')).statusCode).toBe(403);
    expect(
      (await t.as('technician', 'GET', '/accounting-exports/pending?month=2026-12')).statusCode,
    ).toBe(403);
    const created = (await create('2026-12')).json() as Export;
    expect(
      (await t.as('dispatcher', 'GET', `/accounting-exports/${created.id}/zip`)).statusCode,
    ).toBe(403);
    const missing = await t.as(
      'accounting',
      'GET',
      '/accounting-exports/00000000-0000-4000-8000-000000000000/zip',
    );
    expect(missing.statusCode).toBe(404);
  });

  it('übergibt bei zwei gleichzeitigen Klicks jede Rechnung nur einmal', async () => {
    await t.issuedInvoice();
    await t.issuedInvoice();
    const results = await Promise.all([create('2026-12'), create('2026-12')]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([201, 409]);
    const items = await t.database.db
      .selectFrom('accounting_export_item')
      .select('invoice_id')
      .execute();
    expect(items).toHaveLength(2);
  });
});
