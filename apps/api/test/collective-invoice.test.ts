import { strFromU8, unzipSync } from 'fflate';
import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesContract } from './helpers/contract.js';
import { firma, mia, startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  billingAddress: { street: 'Musterring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  email: 'verwaltung@example.test',
  collectiveInvoice: true,
  purchaseOrderRequired: false,
  contacts: [],
};
const SENDER = 'buero@example.test';

type Section = {
  visitId: string;
  jobId: string;
  jobNumber: string;
  serviceDate: string;
  unit?: string;
  purchaseOrderNumber?: string;
  client?: { name: string };
  lineItems: unknown[];
  netTotalCents: number;
};
type Invoice = {
  id: string;
  number: string;
  kind: string;
  status: string;
  jobId?: string;
  billingMonth?: string;
  serviceDate: string;
  issueDate: string;
  dueDate: string;
  sections?: Section[];
  lineItems: unknown[];
  netTotalCents: number;
  grossTotalCents: number;
  serviceLocation: { address: { street: string }; managerReference?: string; unit?: string };
};
type Group = {
  legalEntityId: string;
  billToId: string;
  billToName: string;
  propertyId: string;
  vatStatus: string;
  serviceLocation: { address: { street: string } };
  visits: { visitId: string; serviceDate: string; late: boolean; purchaseOrderMissing: boolean }[];
  netTotalCents: number;
};

describe('Sammelrechnung', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let manager: string;
  let anlage: string;
  let top: string;
  let parkweg: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    t = await startInvoicing(signer, { mailSender: SENDER });
    manager = await t.customer(verwaltung);
    const created = (
      await t.as('dispatcher', 'POST', '/properties', {
        label: 'Wohnhausanlage Hof',
        managerId: manager,
        managerReference: 'OBJ-0815',
        address: { street: 'Hofgasse 3', postalCode: '2485', city: 'Testdorf', country: 'AT' },
        units: [{ staircase: '1', door: '3' }],
      })
    ).json() as { id: string; units: { id: string }[] };
    anlage = created.id;
    top = created.units[0]?.id ?? '';
    parkweg = (
      (
        await t.as('dispatcher', 'POST', '/properties', {
          address: { street: 'Parkweg 7', postalCode: '2485', city: 'Testdorf', country: 'AT' },
          units: [],
        })
      ).json() as { id: string }
    ).id;
  });
  afterEach(async () => {
    await t.close();
  });

  const on = (day: string) => t.setNow(new Date(`${day}T10:00:00Z`));
  const pending = async (month: string) => {
    const response = await t.as('accounting', 'GET', `/collective-invoices/pending?month=${month}`);
    expect(response.statusCode).toBe(200);
    return (response.json() as { groups: Group[] }).groups;
  };
  const create = (
    group: Group,
    month = '2026-12',
    who: 'accounting' | 'management' = 'accounting',
  ) =>
    t.as(who, 'POST', '/collective-invoices', {
      month,
      legalEntityId: group.legalEntityId,
      billToId: group.billToId,
      propertyId: group.propertyId,
      vatStatus: group.vatStatus,
    });
  const groupAt = async (street: string, month = '2026-12') => {
    const group = (await pending(month)).find(
      (item) => item.serviceLocation.address.street === street,
    );
    expect(group).toBeDefined();
    return group as Group;
  };

  /** Three visits at the Hof in December (one in November as latecomer) and one at Parkweg. */
  async function december() {
    const tenant = await t.customer(mia);
    const visits = {
      late: await t.billedVisit(manager, {
        day: '2026-11-25',
        propertyId: anlage,
        purchaseOrderNumber: 'B-090',
      }),
      first: await t.billedVisit(manager, {
        day: '2026-12-01',
        propertyId: anlage,
        unitId: top,
        purchaseOrderNumber: 'B-100',
      }),
      tenant: await t.billedVisit(manager, {
        day: '2026-12-03',
        propertyId: anlage,
        clientId: tenant,
      }),
      park: await t.billedVisit(manager, {
        day: '2026-12-02',
        propertyId: parkweg,
        purchaseOrderNumber: 'B-200',
      }),
      january: await t.billedVisit(manager, {
        day: '2027-01-05',
        propertyId: anlage,
        purchaseOrderNumber: 'B-300',
      }),
      other: await t.billedVisit(await t.customer(firma), {
        day: '2026-12-01',
        propertyId: anlage,
      }),
    };
    // Die Bestellnummer wurde erst nach den Aufträgen verpflichtend.
    expect(
      (
        await t.as('dispatcher', 'PUT', `/customers/${manager}`, {
          ...verwaltung,
          purchaseOrderRequired: true,
          version: 1,
        })
      ).statusCode,
    ).toBe(200);
    on('2027-01-12');
    return visits;
  }

  it('stellt für Kunden mit Sammelrechnung keine Einzelrechnung aus', async () => {
    const { visitId } = await t.billedVisit(manager, {
      propertyId: anlage,
      purchaseOrderNumber: 'B-1',
    });
    const refused = await t.as('dispatcher', 'POST', `/visits/${visitId}/invoice`);
    expect(refused.statusCode).toBe(409);
    expectMatchesContract('/visits/{visitId}/invoice', 'post', refused);
    expect((refused.json() as { title: string }).title).toBe('Sammelrechnung');
    const billing = await t.as('dispatcher', 'GET', `/visits/${visitId}/billing`);
    expectMatchesContract('/visits/{visitId}/billing', 'get', billing);
    expect(billing.json()).toMatchObject({ collectiveInvoice: true, recorded: true });
    expect(billing.json()).not.toHaveProperty('invoice');
  });

  it('listet je Kunde und Objekt die offenen Einsätze bis Monatsende, mit Nachzüglern', async () => {
    const visits = await december();
    const response = await t.as('management', 'GET', '/collective-invoices/pending?month=2026-12');
    expectMatchesContract('/collective-invoices/pending', 'get', response);
    const groups = (response.json() as { groups: Group[] }).groups;
    expect(groups.map((group) => [group.billToName, group.serviceLocation.address.street])).toEqual(
      [
        ['Beispiel Hausverwaltung GmbH', 'Hofgasse 3'],
        ['Beispiel Hausverwaltung GmbH', 'Parkweg 7'],
      ],
    );
    const [hof] = groups;
    expect(hof).toMatchObject({ vatStatus: 'small_business', netTotalCents: 3 * 31090 });
    expect(
      hof?.visits.map((visit) => [
        visit.visitId,
        visit.serviceDate,
        visit.late,
        visit.purchaseOrderMissing,
      ]),
    ).toEqual([
      [visits.late.visitId, '2026-11-25', true, false],
      [visits.first.visitId, '2026-12-01', false, false],
      [visits.tenant.visitId, '2026-12-03', false, true],
    ]);
    // Der Jänner-Einsatz kommt erst mit dem Jänner.
    expect((await groupAt('Hofgasse 3', '2027-01')).visits).toHaveLength(4);
  });

  it('stellt die Sammelrechnung je Objekt mit einem Abschnitt je Einsatz aus und schickt sie', async () => {
    const visits = await december();
    const created = await create(await groupAt('Hofgasse 3'));
    expect(created.statusCode).toBe(201);
    expectMatchesContract('/collective-invoices', 'post', created);
    const invoice = created.json() as Invoice;
    expect(invoice).toMatchObject({
      kind: 'invoice',
      status: 'issued',
      number: '2027-0001',
      billingMonth: '2026-12',
      issueDate: '2027-01-12',
      dueDate: '2027-01-26',
      serviceDate: '2026-12-03',
      netTotalCents: 93270,
      grossTotalCents: 93270,
      serviceLocation: { address: { street: 'Hofgasse 3' }, managerReference: 'OBJ-0815' },
    });
    expect(invoice).not.toHaveProperty('jobId');
    expect(invoice.lineItems).toHaveLength(
      (invoice.sections ?? []).reduce((sum, section) => sum + section.lineItems.length, 0),
    );
    expect(
      invoice.sections?.map((section) => [
        section.visitId,
        section.serviceDate,
        section.unit,
        section.purchaseOrderNumber,
        section.client?.name,
        section.netTotalCents,
      ]),
    ).toEqual([
      [visits.late.visitId, '2026-11-25', undefined, 'B-090', undefined, 31090],
      [visits.first.visitId, '2026-12-01', 'Stiege 1, Top 3', 'B-100', undefined, 31090],
      [visits.tenant.visitId, '2026-12-03', undefined, undefined, 'Frau Mag. Mia Mieterin', 31090],
    ]);

    // Nur noch Parkweg wartet; ein zweiter Klick findet nichts mehr.
    expect((await pending('2026-12')).map((group) => group.serviceLocation.address.street)).toEqual(
      ['Parkweg 7'],
    );
    const again = await create({
      ...(await groupAt('Parkweg 7')),
      propertyId: anlage,
    });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { title: string }).title).toBe('Nichts zu verrechnen');

    // Die Einsätze zeigen die Rechnung und bekommen keine zweite.
    const billing = (
      await t.as('accounting', 'GET', `/visits/${visits.first.visitId}/billing`)
    ).json() as {
      invoice?: { id: string };
    };
    expect(billing.invoice?.id).toBe(invoice.id);
    const single = await t.as('accounting', 'POST', `/visits/${visits.first.visitId}/invoice`, {
      single: true,
    });
    expect(single.statusCode).toBe(409);
    expect((single.json() as { title: string }).title).toBe('Rechnung vorhanden');

    // Beim Auftrag: Rechnungsliste und Verlauf
    const ofJob = await t.as('dispatcher', 'GET', `/invoices?jobId=${visits.first.jobId}`);
    expectMatchesContract('/invoices', 'get', ofJob);
    expect((ofJob.json() as { items: unknown[] }).items).toEqual([
      expect.objectContaining({ id: invoice.id, billingMonth: '2026-12', sectionCount: 3 }),
    ]);
    const history = (
      await t.as('dispatcher', 'GET', `/jobs/${visits.first.jobId}/history`)
    ).json() as {
      items: { action: string; invoiceNumber?: string }[];
    };
    expect(history.items).toContainEqual(
      expect.objectContaining({ action: 'invoice_issued', invoiceNumber: '2027-0001' }),
    );

    // E-Mail an die Hausverwaltung mit eigener Vorlage
    const mail = await t.database.db
      .selectFrom('outgoing_mail')
      .select(['kind', 'recipient', 'subject', 'body', 'job_id'])
      .where('invoice_id', '=', invoice.id)
      .executeTakeFirstOrThrow();
    expect(mail).toMatchObject({
      kind: 'collective_invoice',
      recipient: 'verwaltung@example.test',
      subject: 'Sammelrechnung 2027-0001 für Dezember 2026',
      job_id: null,
    });
    expect(mail.body).toContain(
      'unsere Sammelrechnung 2027-0001 über 932,70 € für 3 Einsätze im Dezember 2026 in Hofgasse 3, 2485 Testdorf.',
    );

    // PDF mit Abrechnungsmonat, Leistungszeitraum, Abschnitten und Zwischensummen
    const pdf = await t.as('accounting', 'GET', `/invoices/${invoice.id}/pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-disposition']).toContain('Sammelrechnung-2027-0001.pdf');
    const { text } = await extractText(new Uint8Array(pdf.rawPayload), { mergePages: true });
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain('Sammelrechnung 2027-0001');
    expect(flat).toContain('Abrechnungsmonat Dezember 2026');
    expect(flat).toContain('Leistungszeitraum 25.11.2026 – 03.12.2026');
    expect(flat).toContain('01.12.2026 · Auftrag');
    expect(flat).toContain('· Stiege 1, Top 3 · Bestellnummer B-100');
    expect(flat).toContain('Im Auftrag von: Frau Mag. Mia Mieterin');
    expect(flat.match(/Zwischensumme netto 310,90 €/g)).toHaveLength(3);
    expect(flat).toContain('Gesamtbetrag 932,70 €');
  });

  it('gibt die Einsätze mit dem Storno wieder frei', async () => {
    await december();
    const invoice = (await create(await groupAt('Hofgasse 3'))).json() as Invoice;
    const cancelled = await t.as('accounting', 'POST', `/invoices/${invoice.id}/cancel`, {
      reason: 'Falsches Objekt',
    });
    expect(cancelled.statusCode).toBe(201);
    expectMatchesContract('/invoices/{invoiceId}/cancel', 'post', cancelled);
    const storno = cancelled.json() as Invoice;
    expect(storno).toMatchObject({
      kind: 'cancellation',
      billingMonth: '2026-12',
      grossTotalCents: -93270,
    });
    expect(storno.sections?.map((section) => section.netTotalCents)).toEqual([
      -31090, -31090, -31090,
    ]);
    const mail = await t.database.db
      .selectFrom('outgoing_mail')
      .select('kind')
      .where('invoice_id', '=', storno.id)
      .executeTakeFirstOrThrow();
    expect(mail.kind).toBe('cancellation_invoice');

    const again = await groupAt('Hofgasse 3');
    expect(again.visits).toHaveLength(3);
    const second = await create(again);
    expect(second.statusCode).toBe(201);
    expect((second.json() as Invoice).number).toBe('2027-0003');
  });

  it('lässt nur die Buchhaltung ausnahmsweise eine Einzelrechnung ausstellen', async () => {
    const { visitId } = await t.billedVisit(manager, {
      propertyId: anlage,
      purchaseOrderNumber: 'B-1',
    });
    const dispatcher = await t.as('dispatcher', 'POST', `/visits/${visitId}/invoice`, {
      single: true,
    });
    expect(dispatcher.statusCode).toBe(403);
    expect((dispatcher.json() as { detail: string }).detail).toBe(
      'Eine Einzelrechnung für einen Kunden mit Sammelrechnung stellt nur die Buchhaltung aus.',
    );
    expect(
      (await t.as('accounting', 'POST', `/visits/${visitId}/invoice`, { other: 1 })).statusCode,
    ).toBe(400);

    const single = await t.as('accounting', 'POST', `/visits/${visitId}/invoice`, { single: true });
    expect(single.statusCode).toBe(201);
    const invoice = single.json() as Invoice;
    expect(invoice).toMatchObject({ status: 'issued', number: '2026-0001' });
    expect(invoice).not.toHaveProperty('billingMonth');
    const audit = await t.database.db
      .selectFrom('audit_log')
      .select('changes')
      .where('action', '=', 'invoice.issued')
      .where('entity_id', '=', invoice.id)
      .executeTakeFirstOrThrow();
    expect(audit.changes).toMatchObject({ singleInsteadOfCollective: true });
    expect(await pending('2026-12')).toEqual([]);
  });

  it('nimmt bei zwei gleichzeitigen Klicks jeden Einsatz nur einmal', async () => {
    await december();
    const group = await groupAt('Hofgasse 3');
    const results = await Promise.all([create(group), create(group)]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([201, 409]);
    expect(
      await t.database.db.selectFrom('invoice_section').select('visit_id').execute(),
    ).toHaveLength(3);
  });

  it('prüft Rollen und Monat am Server', async () => {
    await december();
    const group = await groupAt('Hofgasse 3');
    expect((await create(group, '2026-12', 'management')).statusCode).toBe(403);
    expect(
      (await t.as('dispatcher', 'GET', '/collective-invoices/pending?month=2026-12')).statusCode,
    ).toBe(403);
    const future = await create(group, '2027-02');
    expect(future.statusCode).toBe(400);
    expect(JSON.stringify(future.json())).toContain('Der Monat darf nicht in der Zukunft liegen.');
    expect(
      (await t.as('accounting', 'GET', '/collective-invoices/pending?month=Dezember')).statusCode,
    ).toBe(400);
  });

  it('zählt für die Kleinunternehmergrenze jeden Einsatz an seinem Tag, auch über den Jahreswechsel', async () => {
    await t.billedVisit(manager, {
      day: '2026-12-31',
      propertyId: anlage,
      purchaseOrderNumber: 'B-1',
    });
    await t.billedVisit(manager, {
      day: '2027-01-14',
      propertyId: anlage,
      purchaseOrderNumber: 'B-2',
    });
    on('2027-02-10');
    const invoice = (
      await create(await groupAt('Hofgasse 3', '2027-01'), '2027-01')
    ).json() as Invoice;
    expect(invoice.sections?.map((section) => section.serviceDate)).toEqual([
      '2026-12-31',
      '2027-01-14',
    ]);
    const revenue = async (year: number) =>
      (
        (await t.as('accounting', 'GET', `/small-business-limits?year=${year}`)).json() as {
          items: { revenueCents: number }[];
        }
      ).items[0]?.revenueCents;
    expect(await revenue(2026)).toBe(31090);
    expect(await revenue(2027)).toBe(31090);
  });

  it('geht mit Mahnung und Export wie jede Rechnung', async () => {
    await december();
    const invoice = (await create(await groupAt('Hofgasse 3'))).json() as Invoice;

    on('2027-02-10');
    const due = await t.as('accounting', 'GET', '/dunning/due');
    expectMatchesContract('/dunning/due', 'get', due);
    expect((due.json() as { items: { invoiceId: string; jobId?: string }[] }).items).toEqual([
      expect.objectContaining({ invoiceId: invoice.id }),
    ]);
    const reminder = await t.as('accounting', 'POST', `/invoices/${invoice.id}/dunning-notices`);
    expect(reminder.statusCode).toBe(201);
    expectMatchesContract('/invoices/{invoiceId}/dunning-notices', 'post', reminder);
    expect(reminder.json()).not.toHaveProperty('jobId');
    const letter = await t.as(
      'accounting',
      'GET',
      `/dunning-notices/${(reminder.json() as { id: string }).id}/pdf`,
    );
    expect(letter.statusCode).toBe(200);

    const exported = (
      await t.as('accounting', 'POST', '/accounting-exports', { month: '2027-01' })
    ).json() as {
      id: string;
    };
    const zip = await t.as('accounting', 'GET', `/accounting-exports/${exported.id}/zip`);
    const files = unzipSync(new Uint8Array(zip.rawPayload));
    expect(Object.keys(files)).toContain('Belege/Sammelrechnung-2027-0001.pdf');
    const book = strFromU8(files['Rechnungsausgangsbuch-2027-01.csv'] ?? new Uint8Array());
    expect(book).toMatch(
      /2027-0001;Sammelrechnung;12\.01\.2027;03\.12\.2026;26\.01\.2027;\d+;Beispiel Hausverwaltung GmbH;"?A-2026-\d+, A-2026-\d+, A-2026-\d+"?;932,70/,
    );
  });
});
