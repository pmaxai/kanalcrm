import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Property } from '../../properties';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json, problem } from '../../test/fetch';
import { emptyProperty, toInput } from './PropertyForm';

/** Invented data only. */
const verwaltung = {
  id: '5a0c9b2e-0000-4000-8000-000000000001',
  number: 10001,
  displayName: 'Beispiel Hausverwaltung GmbH',
};
const anlage: Property = {
  id: '5a0c9b2e-0000-4000-8000-0000000000a1',
  displayName: 'Wohnhausanlage Nord',
  label: 'Wohnhausanlage Nord',
  managerReference: 'OBJ-0815',
  address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  location: {
    status: 'found',
    latitude: 48.0167,
    longitude: 16.4597,
    source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
  },
  accessNotes: 'Schlüssel beim Hausbesorger',
  manager: verwaltung,
  units: [
    {
      id: '5a0c9b2e-0000-4000-8000-0000000000b1',
      displayName: 'Stiege 2, Top 5',
      staircase: '2',
      door: '5',
    },
  ],
  version: 2,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const summary = {
  id: anlage.id,
  displayName: anlage.displayName,
  address: anlage.address,
  manager: verwaltung,
  unitCount: 1,
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /properties': () => json({ items: [summary] }),
    [`GET /properties/${anlage.id}`]: () => json(anlage),
    'GET /customers': () =>
      json({
        items: [
          {
            ...verwaltung,
            type: 'property_manager',
            billingAddress: {
              street: 'Musterring 1',
              postalCode: '1010',
              city: 'Wien',
              country: 'AT',
            },
            phones: [],
          },
        ],
      }),
    ...routes,
  });
}

describe('Objekte', () => {
  it('listet Objekte mit Adresse, Verwalter und Zahl der Einheiten', async () => {
    api(['management']);
    renderApp('/objekte');

    const row = within(
      (await screen.findByRole('rowheader', { name: 'Wohnhausanlage Nord' })).closest(
        'tr',
      ) as HTMLElement,
    );
    expect(row.getByText('Testgasse 12, 2485 Testdorf')).toBeTruthy();
    expect(row.getByText('Beispiel Hausverwaltung GmbH (10001)')).toBeTruthy();
    expect(row.getByText('1')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Neues Objekt' })).toBeNull();
  });

  it('zeigt die Objektkarte mit Zugangshinweisen, Verwalter und Einheiten', async () => {
    api(['dispatcher']);
    renderApp(`/objekte/${anlage.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Wohnhausanlage Nord', level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText('Schlüssel beim Hausbesorger')).toBeTruthy();
    expect(screen.getByText('OBJ-0815')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Beispiel Hausverwaltung GmbH (10001)' })
        .getAttribute('href'),
    ).toBe(`/kunden/${verwaltung.id}`);
    expect(screen.getByRole('rowheader', { name: 'Stiege 2, Top 5' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Bearbeiten' })).toBeTruthy();
  });

  it('zeigt die Lage aus dem Adressregister mit Quelle', async () => {
    api(['dispatcher']);
    renderApp(`/objekte/${anlage.id}`);
    expect(await screen.findByText(/48,01670° N, 16,45970° O/)).toBeTruthy();
    expect(
      screen.getByText('© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026'),
    ).toBeTruthy();
  });

  it('sagt, wenn das Adressregister die Adresse nicht kennt', async () => {
    api(['dispatcher'], {
      [`GET /properties/${anlage.id}`]: () =>
        json({
          ...anlage,
          location: {
            status: 'not_found',
            source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
          },
        }),
    });
    renderApp(`/objekte/${anlage.id}`);
    expect(await screen.findByText(/Im Adressregister nicht gefunden/)).toBeTruthy();
  });

  it('legt ein Objekt mit Einheit und Verwalter aus der Kundensuche an', async () => {
    const { requests } = api(['dispatcher'], {
      'POST /properties': () => json(anlage, 201),
    });
    renderApp('/objekte/neu');

    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Straße und Hausnummer' }),
      'Testgasse 12',
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'PLZ' }), '2485');
    await userEvent.type(screen.getByRole('textbox', { name: 'Ort' }), 'Testdorf');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Verwalter' }), 'Beispiel');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Beispiel Hausverwaltung GmbH (10001, Wien)' }),
    );
    expect(screen.getByText('Beispiel Hausverwaltung GmbH (10001)')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Einheit hinzufügen' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Stiege' }), '2');
    await userEvent.type(screen.getByRole('textbox', { name: 'Top' }), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(window.location.pathname).toBe(`/objekte/${anlage.id}`));
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
      managerId: verwaltung.id,
      units: [{ staircase: '2', door: '5' }],
    });
  });

  it('zeigt Fehler an der Einheit', async () => {
    api(['dispatcher'], {
      'POST /properties': () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              {
                pointer: '/units/0/door',
                detail: 'Bitte Stiege, Top oder eine Bezeichnung angeben.',
              },
            ],
          },
          400,
        ),
    });
    renderApp('/objekte/neu');
    await userEvent.click(await screen.findByRole('button', { name: 'Einheit hinzufügen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(
      await screen.findByText('Bitte Stiege, Top oder eine Bezeichnung angeben.'),
    ).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Top' }).getAttribute('aria-invalid')).toBe('true');
  });

  it('zeigt auf der Kundenkarte die Objekte des Kunden mit seiner Rolle', async () => {
    const { requests } = api(['accounting'], {
      [`GET /customers/${verwaltung.id}`]: () =>
        json({
          ...verwaltung,
          type: 'property_manager',
          companyName: verwaltung.displayName,
          billingAddress: {
            street: 'Musterring 1',
            postalCode: '1010',
            city: 'Wien',
            country: 'AT',
          },
          phones: [],
          collectiveInvoice: true,
          purchaseOrderRequired: false,
          contacts: [],
          version: 1,
          createdAt: '2026-12-13T08:00:00Z',
          updatedAt: '2026-12-13T08:00:00Z',
        }),
    });
    renderApp(`/kunden/${verwaltung.id}`);

    const row = within(
      (await screen.findByRole('rowheader', { name: 'Wohnhausanlage Nord' })).closest(
        'tr',
      ) as HTMLElement,
    );
    expect(row.getByText('Verwalter')).toBeTruthy();
    const search = requests()
      .map((request) => new URL(request.url))
      .find((url) => url.pathname === '/api/properties');
    expect(search?.searchParams.get('customerId')).toBe(verwaltung.id);
  });

  it('sperrt Objekte für Techniker', async () => {
    api(['technician']);
    renderApp('/objekte');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Objekte' })).toBeNull();
  });

  it('meldet ein unbekanntes Objekt', async () => {
    api(['dispatcher'], {
      'GET /properties/5a0c9b2e-0000-4000-8000-0000000000ff': () => problem(404, 'Nicht gefunden'),
    });
    renderApp('/objekte/5a0c9b2e-0000-4000-8000-0000000000ff');
    expect(
      await screen.findByRole('heading', { name: 'Dieses Objekt gibt es nicht' }),
    ).toBeTruthy();
  });

  it('schickt leere Felder nicht mit', () => {
    expect(
      toInput({
        ...emptyProperty(),
        label: '  ',
        street: 'Testgasse 12',
        postalCode: '2485',
        city: 'Testdorf',
        units: [{ key: 'k', staircase: '', door: '3', label: '', notes: '' }],
      }),
    ).toEqual({
      address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
      units: [{ door: '3' }],
    });
  });
});
