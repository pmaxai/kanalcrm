import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '../roles';
import { limitMessage, shareOfLimit, type SmallBusinessLimit } from '../smallBusinessLimit';
import { fakeApi, me, renderApp } from '../test/app';
import { json } from '../test/fetch';

/** Invented data only. */
const entity = {
  id: '3c2d1e0f-0000-4000-8000-000000000001',
  name: 'Beispiel Kanalservice e.U.',
  legalForm: 'registered_sole_proprietorship',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
  bankAccounts: [],
  currentVatStatus: 'small_business',
  nextInvoiceNumber: '2026-0001',
  location: {
    status: 'pending',
    source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
  },
  sites: [],
  version: 1,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const limit: SmallBusinessLimit = {
  legalEntityId: entity.id,
  legalEntityName: entity.name,
  year: 2026,
  revenueCents: 3_323_000,
  externalRevenueCents: 1_200_000,
  totalCents: 4_523_000,
  previousYearTotalCents: 0,
  noticeCents: 4_400_000,
  limitCents: 5_500_000,
  toleranceCents: 6_050_000,
  level: 'notice',
};

function api(roles: Role[], item: SmallBusinessLimit = limit, routes = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /small-business-limits': () => json({ year: 2026, items: [item] }),
    ...routes,
  });
}

describe('Kleinunternehmergrenze', () => {
  it('beschreibt jede Stufe mit dem, was sie für Rechnungen heißt', () => {
    expect(shareOfLimit(limit)).toBe(82);
    expect(limitMessage({ ...limit, level: 'below' })).toBeUndefined();
    expect(limitMessage(limit)).toBe(
      'Der Jahresumsatz 2026 liegt bei 82 % der Kleinunternehmergrenze von 55.000,00 €.',
    );
    expect(limitMessage({ ...limit, level: 'over_limit' })).toContain(
      'Ab 2027 gilt Umsatzsteuerpflicht. Rechnungen 2026 bleiben bis 60.500,00 € steuerfrei',
    );
    expect(limitMessage({ ...limit, level: 'over_tolerance' })).toContain(
      'Jeder weitere Umsatz ist umsatzsteuerpflichtig',
    );
    expect(limitMessage({ ...limit, level: 'previous_year_over' })).toContain(
      '2025 lag der Jahresumsatz über 55.000,00 €: 2026 gilt keine Kleinunternehmerregelung',
    );
  });

  it('zeigt der Geschäftsführung den Jahresumsatz auf der Startseite, ab 80 % mit Hinweis', async () => {
    api(['management']);
    renderApp('/');
    const card = await screen.findByRole('region', { name: 'Kleinunternehmergrenze' });
    expect(
      await within(card).findByText('Jahresumsatz 45.230,00 € von 55.000,00 € (82 %)'),
    ).toBeTruthy();
    expect(within(card).getByRole('meter', { name: `Jahresumsatz ${entity.name}` })).toHaveProperty(
      'value',
      4_523_000,
    );
    expect(card.textContent).toContain(
      'Rechnungen aus dem CRM 33.230,00 €, außerhalb des CRM 12.000,00 €; Vorjahr 0,00 €.',
    );
    expect(card.textContent).toContain('liegt bei 82 % der Kleinunternehmergrenze');
    // Unter der Grenze noch keine Warnung auf jeder Seite
    expect(screen.queryByRole('region', { name: 'Warnung zur Kleinunternehmergrenze' })).toBeNull();
  });

  it('warnt über der Grenze auf jeder Seite', async () => {
    api(['accounting'], { ...limit, totalCents: 5_520_000, level: 'over_limit' });
    renderApp('/gibt-es-nicht');
    const warning = await screen.findByRole('region', {
      name: 'Warnung zur Kleinunternehmergrenze',
    });
    expect(warning.textContent).toMatch(
      /^Beispiel Kanalservice e\.U\.: Der Jahresumsatz 2026 liegt über 55\.000,00 €: Ab 2027 gilt Umsatzsteuerpflicht\./,
    );
    expect(screen.getByRole('heading', { name: 'Diese Seite gibt es nicht' })).toBeTruthy();
  });

  it('fragt für Dispatcher keinen Jahresumsatz ab', async () => {
    const { requests } = api(['dispatcher']);
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Kleinunternehmergrenze' })).toBeNull();
    expect(requests().some((request) => request.url.includes('small-business-limits'))).toBe(false);
  });
});

describe('Umsatz außerhalb des CRM', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('lässt den Admin den Umsatz eines Jahres eintragen und prüft die Eingabe', async () => {
    let items = [{ year: 2025, amountCents: 300_000, updatedAt: '2026-12-13T08:00:00Z' }];
    const { requests } = api(['admin'], limit, {
      [`GET /legal-entities/${entity.id}`]: () => json(entity),
      [`GET /legal-entities/${entity.id}/external-revenues`]: () => json({ items }),
      [`PUT /legal-entities/${entity.id}/external-revenues/2026`]: async (request: Request) => {
        const body = (await request.json()) as { amountCents: number; note?: string };
        const saved = { year: 2026, ...body, updatedAt: '2026-12-14T10:00:00Z' };
        items = [saved, ...items];
        return json(saved);
      },
    });
    renderApp(`/admin/rechtstraeger/${entity.id}`);
    const section = await screen.findByRole('region', { name: 'Umsatz außerhalb des CRM' });
    const old = (await within(section).findByRole('rowheader', { name: '2025' })).closest(
      'tr',
    ) as HTMLElement;
    expect(
      within(old)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['3.000,00 €', '–']);

    const form = within(section).getByRole('form', { name: 'Umsatz außerhalb eintragen' });
    expect(within(form).getByRole('spinbutton', { name: 'Jahr' })).toHaveProperty('value', '2026');
    await userEvent.type(within(form).getByRole('textbox', { name: 'Betrag (€)' }), '12.50');
    await userEvent.click(within(form).getByRole('button', { name: 'Umsatz speichern' }));
    expect(
      await within(form).findByText('Bitte einen Betrag wie 12.000,00 eingeben.'),
    ).toBeTruthy();

    const amount = within(form).getByRole('textbox', { name: 'Betrag (€)' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '12.000');
    await userEvent.type(within(form).getByRole('textbox', { name: 'Notiz' }), 'Jänner bis März');
    await userEvent.click(within(form).getByRole('button', { name: 'Umsatz speichern' }));
    expect(
      await within(form).findByText('Umsatz außerhalb des CRM 2026 gespeichert.'),
    ).toBeTruthy();
    const put = requests().find((request) => request.method === 'PUT');
    expect(await put?.json()).toEqual({ amountCents: 1_200_000, note: 'Jänner bis März' });
    expect(await within(section).findByRole('rowheader', { name: '2026' })).toBeTruthy();

    // Ein Jahr mit Betrag übernimmt ihn ins Formular
    const year = within(form).getByRole('spinbutton', { name: 'Jahr' });
    await userEvent.clear(year);
    await userEvent.type(year, '2025');
    await waitFor(() =>
      expect(within(form).getByRole('textbox', { name: 'Betrag (€)' })).toHaveProperty(
        'value',
        '3.000,00',
      ),
    );
    await userEvent.clear(year);
    await userEvent.type(year, '2027');
    await userEvent.click(within(form).getByRole('button', { name: 'Umsatz speichern' }));
    expect(await within(form).findByText('Bitte ein Jahr von 2000 bis 2026 angeben.')).toBeTruthy();
  });
});
