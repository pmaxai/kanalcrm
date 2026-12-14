import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '@kanalcrm/contracts';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';

type Group = components['schemas']['CollectiveInvoiceGroup'];
type Invoice = components['schemas']['Invoice'];

/** Invented data only. */
const address = { street: 'Hofgasse 3', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const group: Group = {
  legalEntityId: '7c0a0000-0000-4000-8000-0000000000e1',
  billToId: '7c0a0000-0000-4000-8000-0000000000c1',
  billToName: 'Beispiel Hausverwaltung GmbH',
  billToNumber: 10002,
  propertyId: '7c0a0000-0000-4000-8000-0000000000d1',
  serviceLocation: { address, managerReference: 'OBJ-0815' },
  vatStatus: 'small_business',
  visits: [
    {
      visitId: '7c0a0000-0000-4000-8000-000000000101',
      jobId: '7c0a0000-0000-4000-8000-0000000000f1',
      jobNumber: 'A-2026-0001',
      serviceDate: '2026-11-25',
      purchaseOrderNumber: 'B-090',
      purchaseOrderMissing: false,
      netTotalCents: 31090,
      late: true,
    },
    {
      visitId: '7c0a0000-0000-4000-8000-000000000102',
      jobId: '7c0a0000-0000-4000-8000-0000000000f2',
      jobNumber: 'A-2026-0002',
      serviceDate: '2026-12-01',
      unit: 'Stiege 1, Top 3',
      purchaseOrderMissing: true,
      netTotalCents: 31090,
      late: false,
    },
  ],
  netTotalCents: 62180,
};
const sections = group.visits.map((visit) => ({
  visitId: visit.visitId,
  jobId: visit.jobId,
  jobNumber: visit.jobNumber,
  serviceDate: visit.serviceDate,
  ...(visit.unit ? { unit: visit.unit } : {}),
  ...(visit.purchaseOrderNumber ? { purchaseOrderNumber: visit.purchaseOrderNumber } : {}),
  lineItems: [
    {
      kind: 'flat_rate' as const,
      description: 'Einsatz zum Fixpreis',
      quantity: 1,
      unitPriceCents: 31090,
      amountCents: 31090,
    },
  ],
  netTotalCents: visit.netTotalCents,
}));
const invoice: Invoice = {
  id: '7c0a0000-0000-4000-8000-0000000005a1',
  kind: 'invoice',
  status: 'issued',
  number: '2027-0001',
  issueDate: '2027-01-12',
  dueDate: '2027-01-26',
  paymentTermDays: 14,
  legalEntityId: group.legalEntityId,
  seller: { name: 'Beispiel Kanalservice e.U.', address },
  recipient: { name: group.billToName, address, customerNumber: 10002 },
  serviceLocation: { address, managerReference: 'OBJ-0815' },
  serviceDate: '2026-12-01',
  billingMonth: '2026-12',
  sections,
  lineItems: sections.flatMap((section) => section.lineItems),
  netTotalCents: 62180,
  vatCents: 0,
  grossTotalCents: 62180,
  vat: { status: 'small_business', ratePercent: 0, note: 'Umsatzsteuerbefreit' },
  createdAt: '2027-01-12T10:00:00Z',
  issuedAt: '2027-01-12T10:00:00Z',
  paidCents: 0,
  openCents: 62180,
  paymentStatus: 'open',
  overdue: false,
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /collective-invoices/pending': (request) =>
      json({
        month: new URL(request.url).searchParams.get('month'),
        groups: new URL(request.url).searchParams.get('month') === '2026-12' ? [group] : [],
      }),
    ...routes,
  });
}

describe('Sammelrechnungen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-12T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('zeigt je Kunde und Objekt die Einsätze des Vormonats und stellt nach Rückfrage aus', async () => {
    let issued = false;
    const { requests } = api(['accounting'], {
      'GET /collective-invoices/pending': (request) =>
        json({
          month: new URL(request.url).searchParams.get('month'),
          groups: issued ? [] : [group],
        }),
      'POST /collective-invoices': () => {
        issued = true;
        return json(invoice, 201);
      },
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Sammelrechnungen' }));
    expect(screen.getByRole('combobox', { name: 'Monat' })).toHaveProperty('value', '2026-12');
    const card = await screen.findByRole('region', { name: /^Beispiel Hausverwaltung GmbH/ });
    expect(within(card).getByRole('heading', { level: 2 }).textContent).toBe(
      'Beispiel Hausverwaltung GmbH · Kundennummer 10002',
    );
    expect(card.textContent).toContain('Objekt: Hofgasse 3, 2485 Testdorf (Objektnummer OBJ-0815)');
    expect(within(card).getByRole('status').textContent).toBe(
      'Bei einem Einsatz fehlt die verpflichtende Bestellnummer. Bitte vor dem Ausstellen beim Auftrag nachtragen.',
    );
    const rows = within(card)
      .getAllByRole('row')
      .slice(1, 3)
      .map((row) => row.textContent);
    expect(rows).toEqual([
      '25.11.2026NachzüglerA-2026-0001–B-090310,90 €',
      '01.12.2026A-2026-0002Stiege 1, Top 3fehlt310,90 €',
    ]);
    expect(within(card).getByRole('cell', { name: '621,80 €' })).toBeTruthy();

    await userEvent.click(within(card).getByRole('button', { name: 'Sammelrechnung ausstellen' }));
    const confirm = within(card).getByRole('group', { name: 'Sammelrechnung ausstellen' });
    expect(confirm.textContent).toContain('Sammelrechnung über 2 Einsätze jetzt ausstellen?');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Ausstellen' }));

    const done = await screen.findByRole('status', { name: 'Ausgestellt' });
    expect(done.textContent).toBe(
      'Sammelrechnung 2027-0001 an Beispiel Hausverwaltung GmbH ausgestellt, 621,80 €.',
    );
    expect(
      within(done).getByRole('link', { name: 'Sammelrechnung 2027-0001' }).getAttribute('href'),
    ).toBe(`/rechnungen/${invoice.id}`);
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      month: '2026-12',
      legalEntityId: group.legalEntityId,
      billToId: group.billToId,
      propertyId: group.propertyId,
      vatStatus: 'small_business',
    });
    expect(
      await screen.findByText(
        'Bis Ende Dezember 2026 wartet kein Einsatz auf eine Sammelrechnung.',
      ),
    ).toBeTruthy();
  });

  it('zeigt Ablehnungen des Servers', async () => {
    api(['accounting'], {
      'POST /collective-invoices': () =>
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
    renderApp('/sammelrechnungen');
    await userEvent.click(await screen.findByRole('button', { name: 'Sammelrechnung ausstellen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ausstellen' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Am Rechtsträger ist für heute kein Bankkonto hinterlegt.',
    );
  });

  it('lässt die Geschäftsführung sehen, aber nicht ausstellen, und zeigt Dispatchern nichts', async () => {
    api(['management']);
    renderApp('/sammelrechnungen');
    expect(
      await screen.findByRole('region', { name: /^Beispiel Hausverwaltung GmbH/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sammelrechnung ausstellen' })).toBeNull();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Monat' }), '2027-01');
    expect(
      await screen.findByText('Bis Ende Jänner 2027 wartet kein Einsatz auf eine Sammelrechnung.'),
    ).toBeTruthy();
  });

  it('sperrt die Seite für Dispatcher', async () => {
    api(['dispatcher']);
    renderApp('/sammelrechnungen');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sammelrechnungen' })).toBeNull();
  });
});

describe('Sammelrechnung auf der Rechnungskarte', () => {
  it('zeigt Abrechnungsmonat und je Einsatz einen Abschnitt mit Zwischensumme', async () => {
    fakeApi({
      'GET /me': () => json(me(['accounting'])),
      [`GET /invoices/${invoice.id}`]: () => json(invoice),
      [`GET /invoices/${invoice.id}/payments`]: () => json({ items: [] }),
      [`GET /invoices/${invoice.id}/dunning-notices`]: () => json({ items: [] }),
      'GET /mails': () => json({ items: [], sendingEnabled: true }),
      'GET /invoices': () =>
        json({
          items: [
            {
              id: invoice.id,
              kind: 'invoice',
              status: 'issued',
              number: '2027-0001',
              issueDate: '2027-01-12',
              dueDate: '2027-01-26',
              recipientName: group.billToName,
              billingMonth: '2026-12',
              sectionCount: 2,
              grossTotalCents: 62180,
            },
          ],
        }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    expect(await screen.findByRole('heading', { name: 'Sammelrechnung 2027-0001' })).toBeTruthy();
    expect(screen.getByText('Abrechnungsmonat').nextElementSibling?.textContent).toBe(
      'Dezember 2026',
    );
    const second = screen.getByRole('rowgroup', { name: 'Einsatz am 01.12.2026' });
    expect(
      within(second)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual([
      '01.12.2026 · Auftrag A-2026-0002 · Stiege 1, Top 3',
      'Einsatz zum Fixpreis1310,90 €310,90 €',
      'Zwischensumme netto310,90 €',
    ]);
    expect(
      within(second).getByRole('link', { name: 'Auftrag A-2026-0002' }).getAttribute('href'),
    ).toBe(`/auftraege/${sections[1]?.jobId}`);

    await userEvent.click(screen.getByRole('link', { name: '← Rechnungen' }));
    const row = (await screen.findByRole('rowheader', { name: /^2027-0001/ })).closest(
      'tr',
    ) as HTMLElement;
    expect(row.textContent).toContain('Sammelrechnung');
    expect(row.textContent).toContain('Dezember 2026, 2 Einsätze');
  });
});
