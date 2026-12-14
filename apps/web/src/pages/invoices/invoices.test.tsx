import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Invoice } from '../../invoices';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import type { Visit, VisitBilling } from '../../visits';

/** Invented data only; the IBAN is the common example IBAN. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const anna = { id: '9c3a0000-0000-4000-8000-0000000000a1', displayName: 'Anna Technikerin' };
const job: Job = {
  id: '9c3a0000-0000-4000-8000-0000000000f1',
  number: 'A-2026-0007',
  status: 'done',
  legalEntity: { id: '9c3a0000-0000-4000-8000-0000000000e1', name: 'Beispiel Kanalservice e.U.' },
  client: {
    id: '9c3a0000-0000-4000-8000-000000000c01',
    number: 10001,
    displayName: 'Mia Mieterin',
  },
  billTo: {
    id: '9c3a0000-0000-4000-8000-000000000c01',
    number: 10001,
    displayName: 'Mia Mieterin',
  },
  property: {
    id: '9c3a0000-0000-4000-8000-000000000d01',
    displayName: 'Testgasse 12, 2485 Testdorf',
    address,
  },
  problemArea: 'kitchen',
  description: 'Abfluss verstopft',
  urgency: 'normal',
  channel: 'phone',
  version: 2,
  createdAt: '2026-12-10T08:00:00Z',
  updatedAt: '2026-12-10T08:00:00Z',
};
const visit: Visit = {
  id: '9c3a0000-0000-4000-8000-000000000101',
  jobId: job.id,
  status: 'planned',
  plannedStart: '2026-12-14T07:00:00Z',
  plannedEnd: '2026-12-14T08:00:00Z',
  durationMinutes: 60,
  crew: [anna],
  leadTechnician: anna,
  conflicts: [],
  version: 4,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const lineItems: Invoice['lineItems'] = [
  {
    kind: 'flat_rate',
    description: 'Einsatz zum Fixpreis (inkl. 30 Minuten Arbeitszeit und Anfahrt bis 20 km)',
    quantity: 1,
    unitPriceCents: 18500,
    amountCents: 18500,
  },
  {
    kind: 'extra_quarter_hours',
    description: 'Jede weitere angefangene Viertelstunde',
    quantity: 3,
    unitPriceCents: 3450,
    amountCents: 10350,
  },
  {
    kind: 'mileage',
    description: 'Anfahrt über 20 km, je km einfache Strecke',
    quantity: 8,
    unitPriceCents: 280,
    amountCents: 2240,
  },
];
const billing: VisitBilling = {
  visitId: visit.id,
  recorded: true,
  workStartedAt: '2026-12-14T07:05:00Z',
  workEndedAt: '2026-12-14T08:10:00Z',
  workMinutes: 65,
  outcome: 'success',
  distanceKm: 28,
  customItems: [],
  priceList: {
    id: '9c3a0000-0000-4000-8000-0000000000aa',
    name: 'Website',
    validFrom: '2026-01-01',
  },
  lineItems,
  netTotalCents: 31090,
  version: 4,
};
const invoice: Invoice = {
  id: '9c3a0000-0000-4000-8000-000000000301',
  kind: 'invoice',
  status: 'issued',
  number: '2026-0001',
  issueDate: '2026-12-14',
  dueDate: '2026-12-28',
  paymentTermDays: 14,
  legalEntityId: job.legalEntity.id,
  seller: {
    name: 'Beispiel Kanalservice e.U.',
    address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  },
  bankAccount: { iban: 'AT611904300234573201', bic: 'BKAUCAAUXXX' },
  recipient: { customerNumber: 10001, name: 'Frau Mag. Mia Mieterin', address },
  client: {
    customerNumber: 10002,
    name: 'Beispiel Hausverwaltung GmbH',
    address: { street: 'Verwaltungsweg 3', postalCode: '1010', city: 'Wien', country: 'AT' },
  },
  serviceLocation: { address, unit: 'Stiege 2, Top 5', managerReference: 'OBJ-0815' },
  jobId: job.id,
  jobNumber: job.number,
  purchaseOrderNumber: 'B-4711',
  visitId: visit.id,
  serviceDate: '2026-12-14',
  lineItems,
  netTotalCents: 31090,
  vatCents: 0,
  grossTotalCents: 31090,
  vat: {
    status: 'small_business',
    ratePercent: 0,
    note: 'Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG',
  },
  createdAt: '2026-12-14T10:00:00Z',
  issuedAt: '2026-12-14T10:00:00Z',
};
const summary = {
  id: invoice.id,
  kind: 'invoice',
  status: 'issued',
  number: '2026-0001',
  issueDate: '2026-12-14',
  dueDate: '2026-12-28',
  recipientName: 'Frau Mag. Mia Mieterin',
  jobId: job.id,
  jobNumber: job.number,
  grossTotalCents: 31090,
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    [`GET /jobs/${job.id}`]: () => json(job),
    [`GET /jobs/${job.id}/history`]: () => json({ items: [] }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/billing`]: () => json(billing),
    'GET /invoices': () => json({ items: [summary] }),
    [`GET /invoices/${invoice.id}`]: () => json(invoice),
    'GET /technicians': () => json({ items: [anna] }),
    'GET /teams': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: false }),
    ...routes,
  });
}

describe('Rechnung ausstellen', () => {
  it('stellt nach Rückfrage aus und zeigt danach die Rechnung statt „Abrechnung ändern“', async () => {
    let issued = false;
    const { requests } = api(['dispatcher'], {
      [`GET /visits/${visit.id}/billing`]: () =>
        json(
          issued
            ? {
                ...billing,
                invoice: {
                  id: invoice.id,
                  kind: 'invoice',
                  status: 'issued',
                  number: '2026-0001',
                  issueDate: '2026-12-14',
                },
              }
            : billing,
        ),
      [`POST /visits/${visit.id}/invoice`]: () => {
        issued = true;
        return json(invoice, 201);
      },
    });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    await userEvent.click(within(section).getByRole('button', { name: 'Rechnung erstellen' }));
    const confirm = within(section).getByRole('group', { name: 'Rechnung ausstellen' });
    expect(confirm.textContent).toContain('unveränderlich');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Ausstellen' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(await within(section).findByRole('link', { name: 'Rechnung 2026-0001' })).toBeTruthy();
    expect(within(section).getByText(/vom 14\.12\.2026/)).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Abrechnung ändern' })).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Rechnung erstellen' })).toBeNull();
  });

  it('erklärt, warum eine Rechnung nicht ausgestellt wird', async () => {
    api(['accounting'], {
      [`POST /visits/${visit.id}/invoice`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Bankkonto fehlt',
            status: 409,
            detail: 'Am Rechtsträger ist für heute kein Bankkonto hinterlegt.',
          },
          409,
        ),
    });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    await userEvent.click(within(section).getByRole('button', { name: 'Rechnung erstellen' }));
    await userEvent.click(within(section).getByRole('button', { name: 'Ausstellen' }));
    expect((await within(section).findByRole('alert')).textContent).toContain('kein Bankkonto');
  });

  it('bietet der Geschäftsführung kein Ausstellen an', async () => {
    api(['management']);
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    expect(within(section).queryByRole('button')).toBeNull();
    // Die Rechnungen des Auftrags stehen auf der Karte.
    expect(await screen.findByRole('link', { name: '2026-0001' })).toBeTruthy();
  });
});

describe('Rechnungen', () => {
  it('listet Rechnungen mit Empfänger, Auftrag, Betrag und Status', async () => {
    api(['accounting']);
    renderApp('/rechnungen');
    expect(await screen.findByRole('link', { name: 'Rechnungen' })).toBeTruthy();
    const row = (await screen.findByRole('rowheader', { name: '2026-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      '14.12.2026',
      'Frau Mag. Mia Mieterin',
      'A-2026-0007',
      '310,90 €',
      '28.12.2026',
      'Ausgestellt',
      '–',
    ]);
  });

  it('zeigt die festgeschriebene Rechnung mit Kleinunternehmer-Hinweis und Bankverbindung', async () => {
    api(['management']);
    renderApp(`/rechnungen/${invoice.id}`);
    expect(
      await screen.findByRole('heading', { name: 'Rechnung 2026-0001', level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText('Frau Mag. Mia Mieterin')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Auftraggeber' })).toBeTruthy();
    expect(
      screen.getByText(/Testgasse 12, 2485 Testdorf, Stiege 2, Top 5 \(Objektnummer OBJ-0815\)/),
    ).toBeTruthy();
    expect(screen.getByText('B-4711')).toBeTruthy();
    expect(
      screen.getByRole('rowheader', { name: 'Gesamtbetrag' }).closest('tr')?.textContent,
    ).toContain('310,90 €');
    expect(screen.queryByRole('rowheader', { name: /Umsatzsteuer/ })).toBeNull();
    expect(
      screen.getByText('Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG'),
    ).toBeTruthy();
    expect(screen.getByText(/Zahlbar ohne Abzug bis 28\.12\.2026 \(14 Tage\)/)).toBeTruthy();
    expect(screen.getByText(/IBAN AT61 1904 3002 3457 3201, BIC BKAUCAAUXXX/)).toBeTruthy();
  });

  it('weist bei Regelbesteuerung netto, Umsatzsteuer und Gesamtbetrag aus', async () => {
    api(['accounting'], {
      [`GET /invoices/${invoice.id}`]: () =>
        json({
          ...invoice,
          vat: { status: 'standard', ratePercent: 20 },
          vatCents: 6218,
          grossTotalCents: 37308,
        }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const total = (name: string) =>
      screen.getByRole('rowheader', { name }).closest('tr')?.lastElementChild?.textContent;
    await screen.findByRole('heading', { name: 'Rechnung 2026-0001', level: 1 });
    expect(total('Summe netto')).toBe('310,90 €');
    expect(total('Umsatzsteuer 20 %')).toBe('62,18 €');
    expect(total('Gesamtbetrag')).toBe('373,08 €');
  });

  it('ist für Techniker nicht erreichbar', async () => {
    api(['technician']);
    renderApp('/rechnungen');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
  });
});

describe('PDF', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lädt das PDF mit Anmeldung und bietet es unter Art und Nummer zum Speichern an', async () => {
    const blobs: Blob[] = [];
    const created = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:rechnung';
    });
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(`${this.download} ${this.href}`);
    });
    const { requests } = api(['accounting'], {
      [`GET /invoices/${invoice.id}/pdf`]: () =>
        new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF herunterladen' }));

    await waitFor(() => expect(names).toEqual(['Rechnung-2026-0001.pdf blob:rechnung']));
    expect(await blobs[0]?.text()).toBe('%PDF-1.7');
    expect(
      requests()
        .find((r) => r.url.endsWith('/pdf'))
        ?.headers.get('Authorization'),
    ).toMatch(/^Bearer /);
  });

  it('meldet, wenn das PDF nicht kommt', async () => {
    api(['accounting'], {
      [`GET /invoices/${invoice.id}/pdf`]: () => new Response(null, { status: 500 }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF herunterladen' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'PDF konnte nicht erstellt werden',
    );
  });
});

describe('Storno', () => {
  const cancellation: Invoice = {
    ...invoice,
    id: '9c3a0000-0000-4000-8000-000000000302',
    kind: 'cancellation',
    number: '2026-0002',
    lineItems: lineItems.map((item) => ({
      ...item,
      unitPriceCents: -item.unitPriceCents,
      amountCents: -item.amountCents,
    })),
    netTotalCents: -31090,
    grossTotalCents: -31090,
    cancels: {
      id: invoice.id,
      kind: 'invoice',
      status: 'cancelled',
      number: '2026-0001',
      issueDate: '2026-12-14',
    },
    cancellationReason: 'Falsche Kilometer',
  };
  delete (cancellation as Partial<Invoice>).dueDate;

  it('storniert mit Grund und öffnet die Stornorechnung', async () => {
    const { requests } = api(['accounting'], {
      [`POST /invoices/${invoice.id}/cancel`]: () => json(cancellation, 201),
      [`GET /invoices/${cancellation.id}`]: () => json(cancellation),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Stornieren' }));
    const form = screen.getByRole('form', { name: 'Rechnung stornieren' });
    await userEvent.type(
      within(form).getByRole('textbox', { name: 'Grund des Stornos' }),
      'Falsche Kilometer',
    );
    await userEvent.click(within(form).getByRole('button', { name: 'Stornorechnung ausstellen' }));

    expect(
      await screen.findByRole('heading', { name: 'Stornorechnung 2026-0002', level: 1 }),
    ).toBeTruthy();
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({ reason: 'Falsche Kilometer' });
    const note = screen.getByText(/vollständig auf/);
    expect(within(note).getByRole('link', { name: 'Rechnung 2026-0001' })).toBeTruthy();
    expect(note.textContent).toContain('Grund: Falsche Kilometer');
    expect(
      screen.getByRole('rowheader', { name: 'Gesamtbetrag' }).closest('tr')?.textContent,
    ).toContain('−310,90 €');
    expect(screen.queryByRole('button', { name: 'Stornieren' })).toBeNull();
  });

  it('zeigt an der stornierten Rechnung die Stornorechnung und bietet kein zweites Storno an', async () => {
    api(['accounting'], {
      [`GET /invoices/${invoice.id}`]: () =>
        json({
          ...invoice,
          status: 'cancelled',
          cancelledBy: {
            id: cancellation.id,
            kind: 'cancellation',
            status: 'issued',
            number: '2026-0002',
            issueDate: '2026-12-14',
          },
        }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    expect(await screen.findByRole('link', { name: 'Stornorechnung 2026-0002' })).toBeTruthy();
    expect(screen.getByText('Storniert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stornieren' })).toBeNull();
  });

  it('bietet das Storno nur der Buchhaltung an', async () => {
    api(['dispatcher']);
    renderApp(`/rechnungen/${invoice.id}`);
    await screen.findByRole('heading', { name: 'Rechnung 2026-0001', level: 1 });
    expect(screen.queryByRole('button', { name: 'Stornieren' })).toBeNull();
  });
});

describe('Prüfkorb', () => {
  const draft: Invoice = {
    ...invoice,
    status: 'in_review',
    reviewReasons: [{ rule: 'custom_items', text: 'Freie Positionen mit Preis von Hand' }],
  };
  delete (draft as Partial<Invoice>).number;
  delete (draft as Partial<Invoice>).issueDate;
  delete (draft as Partial<Invoice>).dueDate;
  delete (draft as Partial<Invoice>).issuedAt;
  const queued = {
    ...summary,
    status: 'in_review',
    number: undefined,
    issueDate: undefined,
    dueDate: undefined,
    reviewReasons: draft.reviewReasons,
  };

  it('listet Entwürfe mit ihren Gründen', async () => {
    const { requests } = api(['accounting'], { 'GET /invoices': () => json({ items: [queued] }) });
    renderApp('/pruefkorb');
    const row = (await screen.findByRole('rowheader', { name: 'Frau Mag. Mia Mieterin' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row.textContent).toContain('Freie Positionen mit Preis von Hand');
    expect(row.textContent).toContain('310,90 €');
    expect(
      new URL(requests().find((r) => r.url.includes('/invoices'))?.url ?? '').searchParams.get(
        'status',
      ),
    ).toBe('in_review');
  });

  it('stellt einen Entwurf nach Freigabe aus', async () => {
    let released = false;
    const { requests } = api(['dispatcher'], {
      [`GET /invoices/${invoice.id}`]: () => json(released ? invoice : draft),
      [`POST /invoices/${invoice.id}/release`]: () => {
        released = true;
        return json(invoice);
      },
    });
    renderApp(`/rechnungen/${invoice.id}`);
    expect(await screen.findByRole('heading', { name: 'Rechnungsentwurf', level: 1 })).toBeTruthy();
    expect(screen.getByText('Freie Positionen mit Preis von Hand')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'PDF herunterladen' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Freigeben und ausstellen' }));
    expect(
      await screen.findByRole('heading', { name: 'Rechnung 2026-0001', level: 1 }),
    ).toBeTruthy();
    expect(requests().some((r) => r.method === 'POST' && r.url.endsWith('/release'))).toBe(true);
  });

  it('verwirft einen Entwurf nach Rückfrage', async () => {
    let discarded = false;
    const { requests } = api(['accounting'], {
      [`GET /invoices/${invoice.id}`]: () =>
        json(discarded ? { ...draft, status: 'discarded' } : draft),
      [`POST /invoices/${invoice.id}/discard`]: () => {
        discarded = true;
        return json({ ...draft, status: 'discarded' });
      },
    });
    renderApp(`/rechnungen/${invoice.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Verwerfen bestätigen' }));
    expect(
      await screen.findByText(/Verworfen\. Die Abrechnung des Einsatzes lässt sich wieder ändern/),
    ).toBeTruthy();
    expect(requests().some((r) => r.method === 'POST' && r.url.endsWith('/discard'))).toBe(true);
  });

  it('zeigt an der Abrechnung den Entwurf im Prüfkorb', async () => {
    api(['dispatcher'], {
      [`GET /visits/${visit.id}/billing`]: () =>
        json({ ...billing, invoice: { id: invoice.id, kind: 'invoice', status: 'in_review' } }),
    });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    expect(
      await within(section).findByRole('link', { name: 'Rechnungsentwurf im Prüfkorb' }),
    ).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Rechnung erstellen' })).toBeNull();
  });

  it('bietet den Prüfkorb nur dem Büro an', async () => {
    api(['management']);
    renderApp('/rechnungen');
    await screen.findByRole('heading', { name: 'Rechnungen' });
    expect(screen.queryByRole('link', { name: 'Prüfkorb' })).toBeNull();
  });
});

describe('Prüfregeln', () => {
  const rules = {
    items: [
      { key: 'amount_threshold', enabled: true, thresholdCents: 40000 },
      { key: 'custom_items', enabled: true },
      { key: 'collective_invoice', enabled: true },
      { key: 'purchase_order_missing', enabled: true },
      { key: 'no_success_with_items', enabled: true },
    ],
  };

  it('schaltet Regeln und setzt den Schwellwert', async () => {
    const { requests } = api(['admin'], {
      'GET /review-rules': () => json(rules),
      'PUT /review-rules': () => json(rules),
    });
    renderApp('/admin/pruefregeln');
    const threshold = await screen.findByRole('textbox', { name: 'Schwellwert brutto (€)' });
    expect(threshold).toHaveProperty('value', '400,00');
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Freie Positionen mit Preis von Hand' }),
    );
    await userEvent.clear(threshold);
    await userEvent.type(threshold, '500');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gespeichert.')).toBeTruthy();
    const body = (await requests()
      .find((r) => r.method === 'PUT')
      ?.json()) as { items: { key: string; enabled: boolean; thresholdCents?: number }[] };
    expect(body.items[0]).toEqual({
      key: 'amount_threshold',
      enabled: true,
      thresholdCents: 50000,
    });
    expect(body.items[1]).toEqual({ key: 'custom_items', enabled: false });
  });

  it('nimmt keinen unlesbaren Schwellwert an und ist nur für Admins', async () => {
    const { requests } = api(['admin'], { 'GET /review-rules': () => json(rules) });
    renderApp('/admin/pruefregeln');
    const threshold = await screen.findByRole('textbox', { name: 'Schwellwert brutto (€)' });
    await userEvent.clear(threshold);
    await userEvent.type(threshold, '4.00');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Bitte einen Betrag wie 400,00 eingeben.')).toBeTruthy();
    expect(requests().some((r) => r.method === 'PUT')).toBe(false);
  });
});

describe('E-Mail-Versand', () => {
  const sent = {
    id: '9c3a0000-0000-4000-8000-000000000401',
    kind: 'invoice',
    status: 'sent',
    recipient: 'mia@example.test',
    subject: 'Rechnung 2026-0001',
    body: 'Text',
    jobId: job.id,
    invoiceId: invoice.id,
    attempts: 1,
    createdAt: '2026-12-14T10:00:00Z',
    sentAt: '2026-12-14T10:00:30Z',
  };
  const failed = {
    ...sent,
    id: '9c3a0000-0000-4000-8000-000000000402',
    status: 'failed',
    recipient: 'alt@example.test',
    lastError: 'Microsoft 365 hat die E-Mail abgelehnt (400 ErrorInvalidRecipients)',
    sentAt: undefined,
  };
  const customer = {
    id: job.billTo.id,
    number: 10001,
    type: 'private',
    firstName: 'Mia',
    lastName: 'Mieterin',
    displayName: 'Mia Mieterin',
    billingAddress: address,
    phones: [],
    email: 'mia@example.test',
    collectiveInvoice: false,
    purchaseOrderRequired: false,
    contacts: [],
    version: 1,
    createdAt: '2026-12-10T08:00:00Z',
    updatedAt: '2026-12-10T08:00:00Z',
  };

  it('zeigt gesendete und fehlgeschlagene E-Mails und sendet an die Adresse des Kunden', async () => {
    let queued = false;
    const { requests } = api(['accounting'], {
      'GET /mails': () =>
        json({
          items: queued
            ? [
                {
                  ...sent,
                  id: '9c3a0000-0000-4000-8000-000000000403',
                  status: 'queued',
                  sentAt: undefined,
                },
                sent,
                failed,
              ]
            : [sent, failed],
          sendingEnabled: true,
          sender: 'buero@example.test',
        }),
      [`GET /customers/${customer.id}`]: () => json(customer),
      [`POST /invoices/${invoice.id}/mails`]: () => {
        queued = true;
        return json({ ...sent, status: 'queued' }, 201);
      },
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'E-Mail-Versand' });
    const items = await within(section).findAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Gesendet Rechnung an mia@example.test – am 14.12.2026, 11:00',
      'Fehlgeschlagen Rechnung an alt@example.test – Microsoft 365 hat die E-Mail abgelehnt (400 ErrorInvalidRecipients)',
    ]);
    expect(
      requests()
        .find((r) => r.url.includes('/mails'))
        ?.url.endsWith(`/mails?invoiceId=${invoice.id}`),
    ).toBe(true);

    await userEvent.click(within(section).getByRole('button', { name: 'Per E-Mail senden' }));
    const address = await within(section).findByRole('textbox', { name: 'E-Mail-Adresse' });
    await waitFor(() => expect(address).toHaveProperty('value', 'mia@example.test'));
    await userEvent.clear(address);
    await userEvent.type(address, 'buchhaltung@example.test');
    await userEvent.click(within(section).getByRole('button', { name: 'Senden' }));
    await waitFor(() => expect(within(section).getAllByRole('listitem')).toHaveLength(3));
    expect(within(section).getAllByRole('listitem')[0]?.textContent).toBe(
      'Wartet auf Versand Rechnung an mia@example.test',
    );
    const body = (await requests()
      .find((r) => r.method === 'POST')
      ?.json()) as { to: string };
    expect(body).toEqual({ to: 'buchhaltung@example.test' });
  });

  it('sagt, wenn nichts per E-Mail hinausging oder der Versand nicht eingerichtet ist', async () => {
    api(['dispatcher'], {
      'GET /mails': () => json({ items: [], sendingEnabled: true, sender: 'buero@example.test' }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'E-Mail-Versand' });
    expect((await within(section).findByRole('status')).textContent).toContain(
      'keine E-Mail-Adresse',
    );
    expect(within(section).getByRole('button', { name: 'Per E-Mail senden' })).toBeTruthy();
  });

  it('bietet ohne eingerichteten Versand kein Senden an', async () => {
    api(['accounting']);
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'E-Mail-Versand' });
    expect((await within(section).findByRole('status')).textContent).toContain(
      'Mailversand ist noch nicht eingerichtet',
    );
    expect(within(section).queryByRole('button', { name: 'Per E-Mail senden' })).toBeNull();
  });

  it('zeigt der Geschäftsführung den Versand ohne Knopf', async () => {
    api(['management'], {
      'GET /mails': () => json({ items: [sent], sendingEnabled: true }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'E-Mail-Versand' });
    expect(await within(section).findByText(/an mia@example\.test/)).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Per E-Mail senden' })).toBeNull();
  });

  it('nennt die E-Mail im Verlauf des Auftrags', async () => {
    api(['dispatcher'], {
      [`GET /jobs/${job.id}/history`]: () =>
        json({
          items: [
            {
              occurredAt: '2026-12-14T10:00:00Z',
              actor: 'Erika Musterfrau',
              action: 'mail_queued',
              mailKind: 'invoice',
              recipient: 'mia@example.test',
              invoiceNumber: '2026-0001',
            },
          ],
        }),
    });
    renderApp(`/auftraege/${job.id}`);
    expect(
      await screen.findByText(/Rechnung 2026-0001 per E-Mail an mia@example\.test/),
    ).toBeTruthy();
  });
});

describe('Zahlungen', () => {
  const issued = {
    ...invoice,
    paidCents: 10000,
    openCents: 21090,
    paymentStatus: 'partially_paid',
    overdue: true,
  };
  const payment = {
    id: '9c3a0000-0000-4000-8000-000000000501',
    invoiceId: invoice.id,
    paidOn: '2026-12-20',
    amountCents: 10000,
    note: 'bar',
    recordedBy: 'Erika Musterfrau',
    exported: false,
    createdAt: '2026-12-20T09:00:00Z',
  };

  it('zeigt bezahlt, offen und überfällig und erfasst eine Teilzahlung', async () => {
    const { requests } = api(['accounting'], {
      [`GET /invoices/${invoice.id}`]: () => json(issued),
      [`GET /invoices/${invoice.id}/payments`]: () => json({ items: [payment] }),
      [`POST /invoices/${invoice.id}/payments`]: () => json(payment, 201),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'Zahlungen' });
    expect(section.textContent).toContain(
      'Teilweise bezahltÜberfällig Bezahlt 100,00 € von 310,90 €, offen 210,90 €.',
    );
    const row = (await within(section).findByRole('rowheader', { name: '20.12.2026' })).closest(
      'tr',
    ) as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['100,00 €', 'bar', 'Erika Musterfrau', 'Entfernen']);

    await userEvent.click(within(section).getByRole('button', { name: 'Zahlung erfassen' }));
    const form = within(section).getByRole('form', { name: 'Zahlung erfassen' });
    expect(within(form).getByRole('textbox', { name: 'Betrag (€)' })).toHaveProperty(
      'value',
      '210,90',
    );
    await userEvent.clear(within(form).getByLabelText('Zahlungseingang am'));
    await userEvent.type(within(form).getByLabelText('Zahlungseingang am'), '2026-12-21');
    await userEvent.clear(within(form).getByRole('textbox', { name: 'Betrag (€)' }));
    await userEvent.type(within(form).getByRole('textbox', { name: 'Betrag (€)' }), '100');
    await userEvent.type(within(form).getByRole('textbox', { name: /^Notiz/ }), 'Überweisung');
    await userEvent.click(within(form).getByRole('button', { name: 'Zahlung speichern' }));
    await waitFor(() =>
      expect(within(section).queryByRole('form', { name: 'Zahlung erfassen' })).toBeNull(),
    );
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      paidOn: '2026-12-21',
      amountCents: 10000,
      note: 'Überweisung',
    });
  });

  it('nimmt keinen unlesbaren Betrag und entfernt eine Zahlung', async () => {
    const { requests } = api(['accounting'], {
      [`GET /invoices/${invoice.id}`]: () => json(issued),
      [`GET /invoices/${invoice.id}/payments`]: () => json({ items: [payment] }),
      [`DELETE /payments/${payment.id}`]: () => new Response(null, { status: 204 }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'Zahlungen' });
    await userEvent.click(within(section).getByRole('button', { name: 'Zahlung erfassen' }));
    const amount = within(section).getByRole('textbox', { name: 'Betrag (€)' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '12.50');
    await userEvent.click(within(section).getByRole('button', { name: 'Zahlung speichern' }));
    expect(
      await within(section).findByText('Bitte einen Betrag wie 310,90 eingeben.'),
    ).toBeTruthy();
    expect(requests().some((request) => request.method === 'POST')).toBe(false);

    await userEvent.click(
      await within(section).findByRole('button', {
        name: 'Zahlung vom 20.12.2026 über 100,00 € entfernen',
      }),
    );
    await waitFor(() =>
      expect(requests().some((request) => request.method === 'DELETE')).toBe(true),
    );
  });

  it('lässt übergebene Zahlungen stehen und zeigt, warum Entfernen scheitert', async () => {
    const exported = {
      ...payment,
      id: '9c3a0000-0000-4000-8000-000000000502',
      paidOn: '2026-12-18',
      exported: true,
    };
    api(['accounting'], {
      [`GET /invoices/${invoice.id}`]: () => json(issued),
      [`GET /invoices/${invoice.id}/payments`]: () => json({ items: [exported, payment] }),
      [`DELETE /payments/${payment.id}`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Zahlung schon übergeben',
            status: 409,
            detail: 'Die Zahlung ist schon an den Steuerberater übergeben.',
          },
          409,
        ),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'Zahlungen' });
    const row = (await within(section).findByRole('rowheader', { name: '18.12.2026' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getAllByRole('cell').at(-1)?.textContent).toBe('An Steuerberater übergeben');
    expect(within(row).queryByRole('button')).toBeNull();

    await userEvent.click(
      within(section).getByRole('button', {
        name: 'Zahlung vom 20.12.2026 über 100,00 € entfernen',
      }),
    );
    expect((await within(section).findByRole('alert')).textContent).toBe(
      'Die Zahlung ist schon an den Steuerberater übergeben.',
    );
  });

  it('zeigt Dispatchern die Zahlungen ohne Erfassen und listet offene Rechnungen', async () => {
    const { requests } = api(['dispatcher'], {
      [`GET /invoices/${invoice.id}`]: () => json(issued),
      [`GET /invoices/${invoice.id}/payments`]: () => json({ items: [payment] }),
      'GET /invoices': () =>
        json({
          items: [{ ...summary, openCents: 21090, paymentStatus: 'partially_paid', overdue: true }],
        }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'Zahlungen' });
    expect(await within(section).findByRole('rowheader', { name: '20.12.2026' })).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Zahlung erfassen' })).toBeNull();
    expect(within(section).queryByRole('button', { name: /entfernen/ })).toBeNull();

    await userEvent.click(screen.getByRole('link', { name: '← Rechnungen' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /Nur offene/ }));
    await waitFor(() =>
      expect(requests().some((request) => request.url.endsWith('/invoices?open=true'))).toBe(true),
    );
    const row = (await screen.findByRole('rowheader', { name: '2026-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getAllByRole('cell').at(-1)?.textContent).toBe(
      'Teilweise bezahlt · offen 210,90 €Überfällig',
    );
  });
});
