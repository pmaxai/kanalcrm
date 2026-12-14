import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { basisPointsToInput, parsePercent } from '../../dunning';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';

/** Invented data only. */
const due = {
  invoiceId: '5d1e0000-0000-4000-8000-000000000001',
  invoiceNumber: '2026-0001',
  recipientName: 'Frau Mag. Mia Mieterin',
  jobId: '5d1e0000-0000-4000-8000-0000000000f1',
  jobNumber: 'A-2026-0007',
  dueDate: '2026-12-28',
  grossTotalCents: 31090,
  openCents: 31090,
  daysOverdue: 7,
  stage: 'reminder',
  stageDueOn: '2027-01-04',
  delivery: 'mail',
};
const collection = {
  ...due,
  invoiceId: '5d1e0000-0000-4000-8000-000000000002',
  invoiceNumber: '2026-0002',
  recipientName: 'Beispiel Bau GmbH',
  daysOverdue: 49,
  stage: 'collection',
  lastLevel: 'second_dunning',
  lastIssueDate: '2027-02-01',
};
const notice = {
  id: '5d1e0000-0000-4000-8000-000000000101',
  invoiceId: due.invoiceId,
  jobId: due.jobId,
  jobNumber: due.jobNumber,
  level: 'reminder',
  issueDate: '2027-01-04',
  deadline: '2027-01-18',
  invoiceNumber: '2026-0001',
  invoiceDate: '2026-12-14',
  invoiceDueDate: '2026-12-28',
  invoiceGrossCents: 31090,
  paidCents: 0,
  openCents: 31090,
  interest: [],
  interestCents: 0,
  feeCents: 0,
  totalCents: 31090,
  consumer: true,
  mailRecipient: 'mia@example.test',
  recipient: {
    customerNumber: 10001,
    name: 'Frau Mag. Mia Mieterin',
    address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  },
  createdAt: '2027-01-04T09:00:00Z',
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /dunning/due': () => json({ items: [due, collection] }),
    ...routes,
  });
}

describe('Mahnungen', () => {
  it('erstellt die fällige Erinnerung per Knopf und bietet das PDF an', async () => {
    let created = false;
    const { requests } = api(['accounting'], {
      'GET /dunning/due': () => json({ items: created ? [collection] : [due, collection] }),
      [`POST /invoices/${due.invoiceId}/dunning-notices`]: () => {
        created = true;
        return json(notice, 201);
      },
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Mahnungen' }));
    const row = (await screen.findByRole('rowheader', { name: '2026-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      'Frau Mag. Mia Mieterin',
      '28.12.2026',
      '7',
      '310,90 €',
      '–',
      'per E-Mail',
      'Zahlungserinnerung erstellen',
    ]);
    await userEvent.click(
      within(row).getByRole('button', {
        name: 'Zahlungserinnerung zu Rechnung 2026-0001 erstellen',
      }),
    );
    expect(
      (await screen.findByText(/Zahlungserinnerung zu Rechnung 2026-0001 über 310,90 € erstellt/))
        .textContent,
    ).toContain('Frist 18.01.2027. Geht per E-Mail an mia@example.test.');
    expect(screen.getByRole('button', { name: 'PDF: Zahlungserinnerung' })).toBeTruthy();
    expect(await screen.findByText('Keine Erinnerung oder Mahnung fällig.')).toBeTruthy();
    expect(requests().filter((request) => request.method === 'POST')).toHaveLength(1);

    const handOver = screen.getByRole('region', { name: 'Für Inkasso oder Anwalt' });
    expect(within(handOver).getByText('2. Mahnung vom 01.02.2027')).toBeTruthy();
    expect(within(handOver).queryByRole('button')).toBeNull();
  });

  it('erklärt eine abgelehnte Mahnung und zeigt der Geschäftsführung keine Knöpfe', async () => {
    api(['accounting'], {
      [`POST /invoices/${due.invoiceId}/dunning-notices`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Nichts offen',
            status: 409,
            detail: 'Die Rechnung ist bezahlt.',
          },
          409,
        ),
    });
    renderApp('/mahnungen');
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Zahlungserinnerung zu Rechnung 2026-0001 erstellen',
      }),
    );
    expect((await screen.findByRole('alert')).textContent).toBe('Die Rechnung ist bezahlt.');
  });

  it('zeigt der Geschäftsführung die Liste ohne Knöpfe', async () => {
    api(['management']);
    renderApp('/mahnungen');
    expect(await screen.findByRole('rowheader', { name: '2026-0001' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /erstellen/ })).toBeNull();
  });

  it('nennt Erinnerungen und Mahnungen auf der Rechnungskarte und im Verlauf', async () => {
    const invoice = {
      id: due.invoiceId,
      kind: 'invoice',
      status: 'issued',
      number: '2026-0001',
      issueDate: '2026-12-14',
      dueDate: '2026-12-28',
      legalEntityId: '5d1e0000-0000-4000-8000-0000000000e1',
      seller: {
        name: 'Beispiel Kanalservice e.U.',
        address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
      },
      recipient: notice.recipient,
      serviceLocation: { address: notice.recipient.address },
      jobId: due.jobId,
      jobNumber: due.jobNumber,
      visitId: '5d1e0000-0000-4000-8000-000000000201',
      serviceDate: '2026-12-14',
      lineItems: [],
      netTotalCents: 31090,
      vatCents: 0,
      grossTotalCents: 31090,
      vat: { status: 'small_business', ratePercent: 0 },
      createdAt: '2026-12-14T10:00:00Z',
      paidCents: 0,
      openCents: 31090,
      paymentStatus: 'open',
      overdue: true,
    };
    const first = {
      ...notice,
      id: '5d1e0000-0000-4000-8000-000000000102',
      level: 'first_dunning',
      issueDate: '2027-01-18',
      deadline: '2027-02-01',
      interestCents: 192,
      feeCents: 4000,
      totalCents: 35282,
      mailRecipient: undefined,
    };
    api(['dispatcher'], {
      [`GET /invoices/${invoice.id}`]: () => json(invoice),
      [`GET /invoices/${invoice.id}/payments`]: () => json({ items: [] }),
      [`GET /invoices/${invoice.id}/dunning-notices`]: () => json({ items: [notice, first] }),
      'GET /mails': () => json({ items: [], sendingEnabled: false }),
    });
    renderApp(`/rechnungen/${invoice.id}`);
    const section = await screen.findByRole('region', { name: 'Mahnungen' });
    expect(
      within(section)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Zahlungserinnerung vom 04.01.2027 über 310,90 €, Frist 18.01.2027, per E-Mail an mia@example.test PDF: Zahlungserinnerung',
      '1. Mahnung vom 18.01.2027 über 352,82 € (Zinsen 1,92 €) (Pauschale 40,00 €), Frist 01.02.2027, per Post PDF: 1. Mahnung',
    ]);
  });
});

describe('Einstellungen des Mahnwesens', () => {
  const settings = {
    reminderDays: 7,
    firstDunningDays: 14,
    secondDunningDays: 14,
    collectionDays: 14,
    interestEnabled: true,
    lumpSumEnabled: true,
    baseRates: [{ validFrom: '2025-07-01', basisPoints: 153 }],
  };

  it('liest und schreibt Prozent als Hundertstel', () => {
    expect(basisPointsToInput(153)).toBe('1,53');
    expect(basisPointsToInput(-62)).toBe('-0,62');
    expect(parsePercent('1,53 %')).toBe(153);
    expect(parsePercent('2')).toBe(200);
    expect(parsePercent('−0,62')).toBe(-62);
    expect(parsePercent('1.53')).toBeUndefined();
  });

  it('ändert Fristen und ergänzt einen Basiszinssatz', async () => {
    const { requests } = api(['admin'], {
      'GET /dunning-settings': () => json(settings),
      'PUT /dunning-settings': async (request) => json(await request.json()),
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Mahnwesen' }));
    const reminder = await screen.findByRole('spinbutton', {
      name: 'Zahlungserinnerung, Tage nach der Fälligkeit',
    });
    expect(reminder).toHaveProperty('value', '7');
    await userEvent.clear(reminder);
    await userEvent.type(reminder, '10');
    await userEvent.click(screen.getByRole('checkbox', { name: /40 € Pauschale/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Basiszinssatz hinzufügen' }));
    const added = screen.getByRole('group', { name: 'Basiszinssatz 2' });
    await userEvent.type(within(added).getByLabelText('Gültig ab'), '2027-01-01');
    await userEvent.type(within(added).getByRole('textbox', { name: 'Satz (%)' }), '1.20');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Bitte einen Satz wie 1,53 eingeben.')).toBeTruthy();
    expect(requests().some((request) => request.method === 'PUT')).toBe(false);

    await userEvent.clear(within(added).getByRole('textbox', { name: 'Satz (%)' }));
    await userEvent.type(within(added).getByRole('textbox', { name: 'Satz (%)' }), '1,20');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gespeichert.')).toBeTruthy();
    const put = requests().find((request) => request.method === 'PUT');
    expect(await put?.json()).toEqual({
      ...settings,
      reminderDays: 10,
      lumpSumEnabled: false,
      baseRates: [
        { validFrom: '2025-07-01', basisPoints: 153 },
        { validFrom: '2027-01-01', basisPoints: 120 },
      ],
    });
  });

  it('bietet Dispatchern weder Mahnungen noch Einstellungen an', async () => {
    api(['dispatcher']);
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Aufträge' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Mahnungen' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Mahnwesen' })).toBeNull();
  });
});
