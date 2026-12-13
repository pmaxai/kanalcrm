import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { centsToInput, formatEuro, parseEuro } from '../../money';
import type { PriceList } from '../../priceLists';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';

const period = {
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
const list: PriceList = {
  id: '9c3a0000-0000-4000-8000-0000000000aa',
  name: 'Website',
  isDefault: true,
  periods: [period],
  currentPeriod: period,
  version: 4,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};

function api(roles: Role[] = ['admin'], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /price-lists': () => json({ items: [list] }),
    [`GET /price-lists/${list.id}`]: () => json(list),
    ...routes,
  });
}

describe('Beträge', () => {
  it('zeigt Cent als Euro mit österreichischen Trennzeichen', () => {
    expect(formatEuro(123450)).toBe('1.234,50 €');
    expect(formatEuro(5)).toBe('0,05 €');
    expect(formatEuro(100000000)).toBe('1.000.000,00 €');
    expect(formatEuro(-1250)).toBe('−12,50 €');
    expect(centsToInput(280)).toBe('2,80');
  });

  it('liest Eingaben nur, wenn sie eindeutig sind', () => {
    expect(parseEuro('185')).toBe(18500);
    expect(parseEuro('185,5')).toBe(18550);
    expect(parseEuro('1.234,50')).toBe(123450);
    expect(parseEuro(' 1234,50 € ')).toBe(123450);
    expect(parseEuro('0,05')).toBe(5);
    expect(parseEuro('12.50')).toBeUndefined();
    expect(parseEuro('1,234')).toBeUndefined();
    expect(parseEuro('')).toBeUndefined();
    expect(parseEuro('-5')).toBeUndefined();
  });
});

describe('Preislisten im Admin-Portal', () => {
  it('listet Preislisten mit den heute gültigen Preisen', async () => {
    api();
    renderApp('/admin/preislisten');
    const row = (await screen.findByRole('rowheader', { name: /Website/ })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('Standard')).toBeTruthy();
    expect(within(row).getByRole('cell', { name: '01.01.2026' })).toBeTruthy();
    expect(within(row).getByRole('cell', { name: '185,00 €' })).toBeTruthy();
    expect(within(row).getByRole('cell', { name: '2,80 €' })).toBeTruthy();
    expect(within(row).getByRole('cell', { name: '70 %' })).toBeTruthy();
  });

  it('schlägt für eine neue Preisliste die Preise der Website vor und sendet Cent', async () => {
    const { requests } = api(['admin'], {
      'GET /price-lists': () => json({ items: [] }),
      'POST /price-lists': () => json(list, 201),
    });
    renderApp('/admin/preislisten/neu');
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Website');
    const first = screen.getByRole('group', { name: 'Preisstand 1' });
    expect(within(first).getByRole('textbox', { name: 'Fixpreis (€)' })).toHaveProperty(
      'value',
      '185,00',
    );
    expect(screen.getByRole('checkbox', { name: /Standard-Preisliste/ })).toHaveProperty(
      'checked',
      true,
    );
    const date = within(first).getByLabelText(/^Gültig ab/);
    await userEvent.clear(date);
    await userEvent.type(date, '2026-01-01');
    const quarter = within(first).getByRole('textbox', { name: 'Weitere Viertelstunde (€)' });
    await userEvent.clear(quarter);
    await userEvent.type(quarter, '1.034,5');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({
      name: 'Website',
      isDefault: true,
      periods: [{ ...period, extraQuarterHourCents: 103450 }],
    });
  });

  it('nimmt unlesbare Beträge gar nicht erst an', async () => {
    const { requests } = api(['admin'], { 'POST /price-lists': () => json(list, 201) });
    renderApp('/admin/preislisten/neu');
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Website');
    const km = screen.getByRole('textbox', { name: 'Je Kilometer (€)' });
    await userEvent.clear(km);
    await userEvent.type(km, '2.80');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Bitte einen Betrag wie 185,00 eingeben.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /Standard-Preisliste/ })).toHaveProperty(
      'checked',
      false,
    );
    expect(requests().some((r) => r.method === 'POST')).toBe(false);
  });

  it('ergänzt einen Preisstand als Kopie des letzten und speichert mit Version', async () => {
    const { requests } = api(['admin'], { [`PUT /price-lists/${list.id}`]: () => json(list) });
    renderApp(`/admin/preislisten/${list.id}/bearbeiten`);
    await userEvent.click(await screen.findByRole('button', { name: 'Preisstand hinzufügen' }));
    const second = screen.getByRole('group', { name: 'Preisstand 2' });
    expect(within(second).getByRole('textbox', { name: 'Fixpreis (€)' })).toHaveProperty(
      'value',
      '185,00',
    );
    await userEvent.type(within(second).getByLabelText(/^Gültig ab/), '2027-01-01');
    const flat = within(second).getByRole('textbox', { name: 'Fixpreis (€)' });
    await userEvent.clear(flat);
    await userEvent.type(flat, '195');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toEqual({
      name: 'Website',
      isDefault: true,
      periods: [period, { ...period, validFrom: '2027-01-01', flatRateCents: 19500 }],
      version: 4,
    });
  });

  it('zeigt Fehler des Servers am Feld', async () => {
    api(['admin'], {
      [`PUT /price-lists/${list.id}`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              { pointer: '/periods/0/includedMinutes', detail: 'Bitte in Viertelstunden angeben.' },
            ],
          },
          400,
        ),
    });
    renderApp(`/admin/preislisten/${list.id}/bearbeiten`);
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Bitte in Viertelstunden angeben.')).toBeTruthy();
  });

  it('zeigt Preislisten nur Admins', async () => {
    api(['dispatcher']);
    renderApp('/admin/preislisten');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Preislisten' })).toBeNull();
  });
});
