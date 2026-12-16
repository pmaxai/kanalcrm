import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatDate, formatIban, type LegalEntity } from '../../legalEntities';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json, problem } from '../../test/fetch';
import { emptyLegalEntity, toInput } from './LegalEntityForm';

/** Invented legal entity; the IBAN is the common example IBAN. */
const einzel: LegalEntity = {
  id: '3c2d1e0f-0000-4000-8000-000000000001',
  name: 'Beispiel Kanalservice e.U.',
  legalForm: 'registered_sole_proprietorship',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  phone: '+436641234567',
  companyRegisterNumber: 'FN 123456a',
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [
    { validFrom: '2026-01-01', status: 'small_business' },
    { validFrom: '2027-01-01', status: 'standard' },
  ],
  bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT611904300234573201', bic: 'BKAUATWW' }],
  currentVatStatus: 'small_business',
  currentBankAccount: { validFrom: '2026-01-01', iban: 'AT611904300234573201', bic: 'BKAUATWW' },
  nextInvoiceNumber: '2026-0001',
  location: {
    status: 'found',
    latitude: 48.0167,
    longitude: 16.4597,
    source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
  },
  sites: [
    {
      id: '3c2d1e0f-0000-4000-8000-0000000000f1',
      name: 'Außenstelle Probedorf',
      address: { street: 'Probeweg 3', postalCode: '2998', city: 'Probedorf', country: 'AT' },
      location: {
        status: 'not_found',
        source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
      },
    },
  ],
  version: 1,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /legal-entities': () => json({ items: [einzel] }),
    [`GET /legal-entities/${einzel.id}`]: () => json(einzel),
    ...routes,
  });
}

describe('Rechtsträger im Admin-Portal', () => {
  it('listet Rechtsträger mit Standard, Steuerstatus und nächster Rechnungsnummer', async () => {
    api(['admin']);
    renderApp('/admin/rechtstraeger');

    const row = within(
      (await screen.findByRole('rowheader', { name: /Beispiel Kanalservice e\.U\./ })).closest(
        'tr',
      ) as HTMLElement,
    );
    expect(row.getByText('Standard')).toBeTruthy();
    expect(row.getByText('Kleinunternehmer')).toBeTruthy();
    expect(row.getByText('2026-0001')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Rechtsträger' })).toBeTruthy();
  });

  it('zeigt Zeiträume und markiert die aktuelle Bankverbindung', async () => {
    api(['admin']);
    renderApp(`/admin/rechtstraeger/${einzel.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Beispiel Kanalservice e.U.', level: 1 }),
    ).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: '01.01.2027' })).toBeTruthy();
    expect(screen.getByText('Regelbesteuerung')).toBeTruthy();
    expect(screen.getByText('AT61 1904 3002 3457 3201')).toBeTruthy();
    expect(screen.getByText('Aktuell')).toBeTruthy();
    expect(screen.getByText('+43 664 1234567')).toBeTruthy();
    expect(screen.getByText(/48,01670° N, 16,45970° O/)).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'Außenstelle Probedorf' })).toBeTruthy();
    expect(screen.getByText('Probeweg 3, 2998 Probedorf')).toBeTruthy();
    expect(screen.getByText(/Im Adressregister nicht gefunden/)).toBeTruthy();
  });

  it('archiviert eine Außenstelle und legt eine neue an', async () => {
    let sent: unknown;
    api(['admin'], {
      [`PUT /legal-entities/${einzel.id}`]: async (request) => {
        sent = await request.json();
        return json({ ...einzel, version: 2 });
      },
    });
    renderApp(`/admin/rechtstraeger/${einzel.id}/bearbeiten`);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Archiviert' }));
    await userEvent.click(screen.getByRole('button', { name: 'Außenstelle hinzufügen' }));
    const name = screen.getAllByRole('textbox', { name: 'Name der Außenstelle' })[1];
    const street = screen.getAllByRole('textbox', {
      name: 'Straße und Hausnummer der Außenstelle',
    })[1];
    const postalCode = screen.getAllByRole('textbox', { name: 'PLZ der Außenstelle' })[1];
    const city = screen.getAllByRole('textbox', { name: 'Ort der Außenstelle' })[1];
    await userEvent.type(name!, 'Stützpunkt Süd');
    await userEvent.type(street!, 'Südweg 1');
    await userEvent.type(postalCode!, '2997');
    await userEvent.type(city!, 'Süddorf');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(sent).toBeTruthy());
    expect((sent as { sites: unknown[] }).sites).toEqual([
      {
        id: '3c2d1e0f-0000-4000-8000-0000000000f1',
        name: 'Außenstelle Probedorf',
        address: { street: 'Probeweg 3', postalCode: '2998', city: 'Probedorf', country: 'AT' },
        archived: true,
      },
      {
        name: 'Stützpunkt Süd',
        address: { street: 'Südweg 1', postalCode: '2997', city: 'Süddorf', country: 'AT' },
      },
    ]);
  });

  it('legt einen Rechtsträger an, ohne einen Steuerstatus vorzugeben', async () => {
    const { requests } = api(['admin'], { 'POST /legal-entities': () => json(einzel, 201) });
    renderApp('/admin/rechtstraeger/neu');

    expect(await screen.findByRole('combobox', { name: 'Status' })).toHaveProperty('value', '');
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Name' }),
      'Beispiel Kanalservice e.U.',
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Rechtsform' }),
      'registered_sole_proprietorship',
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Straße und Hausnummer' }),
      'Testgasse 1',
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'PLZ' }), '2485');
    await userEvent.type(screen.getByRole('textbox', { name: 'Ort' }), 'Testdorf');
    fireEvent.change(screen.getByLabelText(/^Gültig ab/), { target: { value: '2026-01-01' } });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Status' }),
      'small_business',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Bankverbindung hinzufügen' }));
    fireEvent.change(screen.getAllByLabelText(/^Gültig ab/)[1] as HTMLElement, {
      target: { value: '2026-01-01' },
    });
    await userEvent.type(screen.getByRole('textbox', { name: 'IBAN' }), 'AT61 1904 3002 3457 3201');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Standard für neue Aufträge' }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(window.location.pathname).toBe(`/admin/rechtstraeger/${einzel.id}`));
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      name: 'Beispiel Kanalservice e.U.',
      legalForm: 'registered_sole_proprietorship',
      address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
      defaultPaymentTermDays: 14,
      isDefault: true,
      vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
      bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT61 1904 3002 3457 3201' }],
      sites: [],
    });
  });

  it('erklärt, warum eine Startnummer nicht mehr geändert werden kann', async () => {
    api(['admin'], {
      [`PUT /legal-entities/${einzel.id}`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Nummernkreis bereits in Verwendung',
            status: 409,
            detail:
              'Für 2026 wurden schon Rechnungsnummern vergeben; die Startnummer lässt sich nicht mehr ändern.',
          },
          409,
        ),
    });
    renderApp(`/admin/rechtstraeger/${einzel.id}/bearbeiten`);

    expect(await screen.findByText('2026-0001')).toBeTruthy();
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Jahr' }), '2026');
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Nächste Nummer' }), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Für 2026 wurden schon Rechnungsnummern vergeben',
    );
  });

  it('zeigt Fehler an der IBAN', async () => {
    api(['admin'], {
      [`PUT /legal-entities/${einzel.id}`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              { pointer: '/bankAccounts/0/iban', detail: 'Bitte eine gültige IBAN eingeben.' },
            ],
          },
          400,
        ),
    });
    renderApp(`/admin/rechtstraeger/${einzel.id}/bearbeiten`);
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText('Bitte eine gültige IBAN eingeben.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'IBAN' }).getAttribute('aria-invalid')).toBe('true');
  });

  it.each([['dispatcher'], ['accounting'], ['management']] as const)(
    'zeigt %s das Admin-Portal nicht',
    async (role) => {
      api([role]);
      renderApp('/admin/rechtstraeger');
      expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Rechtsträger' })).toBeNull();
    },
  );

  it('meldet Server-Fehler ohne technische Details', async () => {
    api(['admin'], { 'GET /legal-entities': () => problem(500, 'Interner Fehler') });
    renderApp('/admin/rechtstraeger');
    expect((await screen.findByRole('alert')).textContent).not.toContain('500');
  });

  it('schickt Startnummer und leere Felder richtig', () => {
    expect(
      toInput({ ...emptyLegalEntity(), name: ' X ', startYear: '2026', startNumber: '37' }),
    ).toMatchObject({ name: 'X', invoiceNumberStart: { year: 2026, number: 37 } });
    expect(toInput(emptyLegalEntity())).not.toHaveProperty('invoiceNumberStart');
    expect(toInput(emptyLegalEntity()).vatPeriods).toEqual([{ validFrom: '' }]);
  });

  it('formatiert IBAN und Datum', () => {
    expect(formatIban('AT611904300234573201')).toBe('AT61 1904 3002 3457 3201');
    expect(formatDate('2026-01-01')).toBe('01.01.2026');
  });
});
