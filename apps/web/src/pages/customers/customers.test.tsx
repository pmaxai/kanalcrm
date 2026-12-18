import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Customer } from '../../customers';
import { formatAddress, formatPhone } from '../../customers';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json, problem } from '../../test/fetch';
import { emptyCustomer, toInput } from './CustomerForm';

/** Invented customers only. */
const erika: Customer = {
  id: '0d7f5e1a-0000-4000-8000-000000000001',
  number: 10001,
  type: 'private',
  displayName: 'Dr. Erika Müllner',
  salutation: 'ms',
  title: 'Dr.',
  firstName: 'Erika',
  lastName: 'Müllner',
  billingAddress: {
    street: 'Testgasse 7/2/4',
    postalCode: '2485',
    city: 'Testdorf',
    country: 'AT',
  },
  phones: ['+436641234567'],
  email: 'erika@example.test',
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
  version: 3,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};

const verwaltung: Customer = {
  ...erika,
  id: '0d7f5e1a-0000-4000-8000-000000000002',
  number: 10002,
  type: 'property_manager',
  displayName: 'Beispiel Hausverwaltung GmbH',
  salutation: undefined,
  title: undefined,
  firstName: undefined,
  lastName: undefined,
  companyName: 'Beispiel Hausverwaltung GmbH',
  billingAddress: { street: 'Musterring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
  vatId: 'ATU12345678',
  paymentTermDays: 30,
  collectiveInvoice: true,
  contacts: [
    {
      id: '0d7f5e1a-0000-4000-8000-0000000000c1',
      name: 'Sabine Sachbearbeiterin',
      jobTitle: 'Sachbearbeiterin',
      phones: ['+4369911122233'],
    },
  ],
};

const summary = (customer: Customer) => ({
  id: customer.id,
  number: customer.number,
  type: customer.type,
  displayName: customer.displayName,
  billingAddress: customer.billingAddress,
  phones: customer.phones,
});

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /customers': () => json({ items: [summary(verwaltung), summary(erika)] }),
    [`GET /customers/${erika.id}`]: () => json(erika),
    [`GET /customers/${verwaltung.id}`]: () => json(verwaltung),
    ...routes,
  });
}

describe('Kundenliste', () => {
  it('zeigt Kunden mit Nummer, Typ, Adresse und Telefon', async () => {
    api(['accounting']);
    renderApp('/kunden');

    const row = (await screen.findByRole('rowheader', { name: 'Dr. Erika Müllner' })).closest('tr');
    const cells = within(row as HTMLElement);
    expect(cells.getByText('10001')).toBeTruthy();
    expect(cells.getByText('Privat')).toBeTruthy();
    expect(cells.getByText('Testgasse 7/2/4, 2485 Testdorf')).toBeTruthy();
    expect(cells.getByText('+43 664 1234567')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Kunden' })).toBeTruthy();
  });

  it('sucht nach kurzer Pause und merkt sich die Suche in der Adresse', async () => {
    const { requests } = api(['dispatcher']);
    renderApp('/kunden');
    await screen.findByRole('rowheader', { name: 'Dr. Erika Müllner' });

    await userEvent.type(screen.getByRole('searchbox', { name: 'Suche' }), '0664 1234567');

    await waitFor(() => expect(window.location.search).toBe('?q=0664+1234567'));
    const searches = requests()
      .map((request) => new URL(request.url))
      .filter((url) => url.pathname === '/api/customers');
    expect(searches.at(-1)?.searchParams.get('q')).toBe('0664 1234567');
    // Nicht bei jedem Tastendruck.
    expect(searches.length).toBeLessThan(4);
  });

  it('zeigt Archivierte nur auf Wunsch', async () => {
    const { requests } = api(['dispatcher']);
    renderApp('/kunden');
    await screen.findByRole('rowheader', { name: 'Dr. Erika Müllner' });

    await userEvent.click(screen.getByRole('checkbox', { name: 'Archivierte zeigen' }));

    await waitFor(() =>
      expect(new URL(requests().at(-1)?.url ?? '').searchParams.get('includeArchived')).toBe(
        'true',
      ),
    );
    const first = requests().find((request) => new URL(request.url).pathname === '/api/customers');
    expect(new URL(first?.url ?? '').searchParams.get('includeArchived')).toBe('false');
  });

  it('bietet „Neuer Kunde“ nur Dispatchern an', async () => {
    api(['accounting', 'management']);
    renderApp('/kunden');
    await screen.findByRole('rowheader', { name: 'Dr. Erika Müllner' });
    expect(screen.queryByRole('link', { name: 'Neuer Kunde' })).toBeNull();
  });

  it('sperrt die Liste für Techniker und blendet den Bereich aus', async () => {
    const { requests } = api(['technician']);
    renderApp('/kunden');

    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Kunden' })).toBeNull();
    expect(requests().map((request) => new URL(request.url).pathname)).toEqual(['/api/me']);
  });

  it('meldet eine leere Suche verständlich', async () => {
    api(['dispatcher'], { 'GET /customers': () => json({ items: [] }) });
    renderApp('/kunden?q=niemand');
    expect(await screen.findByText('Keine Kunden zu dieser Suche gefunden.')).toBeTruthy();
  });
});

describe('Kundenkarte', () => {
  it('zeigt Stammdaten, Verrechnung und Kontaktpersonen', async () => {
    api(['dispatcher']);
    renderApp(`/kunden/${verwaltung.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Beispiel Hausverwaltung GmbH', level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText('Kundennummer 10002 · Hausverwaltung')).toBeTruthy();
    expect(screen.getByText('ATU12345678')).toBeTruthy();
    expect(screen.getByText('30 Tage')).toBeTruthy();
    const contact = within(
      screen
        .getByRole('rowheader', { name: 'Sabine Sachbearbeiterin' })
        .closest('tr') as HTMLElement,
    );
    expect(contact.getByRole('link', { name: '+43 699 11122233' }).getAttribute('href')).toBe(
      'tel:+4369911122233',
    );
  });

  it('archiviert für Dispatcher und zeigt den Zustand', async () => {
    const { requests } = api(['dispatcher'], {
      [`POST /customers/${erika.id}/archive`]: () =>
        json({ ...erika, version: 4, archivedAt: '2026-12-13T19:30:00Z' }),
    });
    renderApp(`/kunden/${erika.id}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Archivieren' }));

    expect(await screen.findByText(/Archiviert am 13\.12\.2026, 20:30/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Wiederherstellen' })).toBeTruthy();
    expect(requests().some((request) => request.method === 'POST')).toBe(true);
  });

  it('zeigt Lesenden keine Knöpfe zum Ändern', async () => {
    api(['management']);
    renderApp(`/kunden/${erika.id}`);
    await screen.findByRole('heading', { name: 'Dr. Erika Müllner', level: 1 });
    expect(screen.queryByRole('link', { name: 'Bearbeiten' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archivieren' })).toBeNull();
  });

  it('meldet einen unbekannten Kunden', async () => {
    api(['dispatcher'], {
      'GET /customers/0d7f5e1a-0000-4000-8000-000000000099': () => problem(404, 'Nicht gefunden'),
    });
    renderApp('/kunden/0d7f5e1a-0000-4000-8000-000000000099');
    expect(
      await screen.findByRole('heading', { name: 'Diesen Kunden gibt es nicht' }),
    ).toBeTruthy();
  });
});

describe('Kundenformular', () => {
  it('legt einen Privatkunden an und öffnet danach die Karte', async () => {
    const { requests } = api(['dispatcher'], {
      'POST /customers': () => json(erika, 201),
    });
    renderApp('/kunden/neu');

    await userEvent.type(await screen.findByRole('textbox', { name: 'Nachname' }), 'Müllner');
    await userEvent.type(screen.getByRole('textbox', { name: 'Vorname' }), 'Erika');
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Straße und Hausnummer' }),
      'Testgasse 7/2/4',
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'PLZ' }), '2485');
    await userEvent.type(screen.getByRole('textbox', { name: 'Ort' }), 'Testdorf');
    await userEvent.type(screen.getByRole('textbox', { name: 'Telefon' }), '0664 1234567');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(
      await screen.findByRole('heading', { name: 'Dr. Erika Müllner', level: 1 }),
    ).toBeTruthy();
    expect(window.location.pathname).toBe(`/kunden/${erika.id}`);
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      type: 'private',
      firstName: 'Erika',
      lastName: 'Müllner',
      billingAddress: {
        street: 'Testgasse 7/2/4',
        postalCode: '2485',
        city: 'Testdorf',
        country: 'AT',
      },
      phones: ['0664 1234567'],
      collectiveInvoice: false,
      purchaseOrderRequired: false,
      contacts: [],
    });
  });

  it('zeigt die Fehler des Servers an den Feldern', async () => {
    api(['dispatcher'], {
      'POST /customers': () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              { pointer: '/lastName', detail: 'Bitte den Nachnamen eingeben.' },
              {
                pointer: '/phones/0',
                detail: 'Bitte eine gültige Telefonnummer eingeben, z. B. 0664 1234567.',
              },
            ],
          },
          400,
        ),
    });
    renderApp('/kunden/neu');

    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Bitte die markierten Felder prüfen.',
    );
    const lastName = screen.getByRole('textbox', { name: 'Nachname' });
    expect(lastName.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Bitte den Nachnamen eingeben.').id).toBe(
      lastName.getAttribute('aria-describedby'),
    );
    expect(screen.getByText(/gültige Telefonnummer/)).toBeTruthy();
  });

  it('bearbeitet mit Version und behält Kontaktpersonen samt Kennung', async () => {
    const { requests } = api(['dispatcher'], {
      [`PUT /customers/${verwaltung.id}`]: async (request) => json({ ...verwaltung, version: 4 }),
    });
    renderApp(`/kunden/${verwaltung.id}/bearbeiten`);

    const city = await screen.findByRole('textbox', { name: 'Ort' });
    await userEvent.clear(city);
    await userEvent.type(city, 'Wien-Innere Stadt');
    await userEvent.click(screen.getByRole('button', { name: 'Kontaktperson hinzufügen' }));
    const names = screen.getAllByRole('textbox', { name: 'Name' });
    await userEvent.type(names.at(-1) as HTMLElement, 'Neue Kollegin');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(window.location.pathname).toBe(`/kunden/${verwaltung.id}`));
    const body = await requests()
      .find((request) => request.method === 'PUT')
      ?.json();
    expect(body).toMatchObject({
      version: 3,
      companyName: 'Beispiel Hausverwaltung GmbH',
      billingAddress: { city: 'Wien-Innere Stadt' },
      contacts: [
        {
          id: verwaltung.contacts[0]?.id,
          name: 'Sabine Sachbearbeiterin',
          phones: ['+4369911122233'],
        },
        { name: 'Neue Kollegin', phones: [] },
      ],
    });
    expect(body.contacts[1]).not.toHaveProperty('id');
  });

  it('behält Eingaben, wenn jemand anderer inzwischen gespeichert hat', async () => {
    api(['dispatcher'], {
      [`PUT /customers/${erika.id}`]: () => problem(409, 'Inzwischen geändert'),
    });
    renderApp(`/kunden/${erika.id}/bearbeiten`);

    const city = await screen.findByRole('textbox', { name: 'Ort' });
    await userEvent.clear(city);
    await userEvent.type(city, 'Neudorf');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('inzwischen von jemand anderem geändert');
    expect(within(alert).getByRole('link', { name: 'Aktuellen Stand laden' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Ort' })).toHaveProperty('value', 'Neudorf');
  });

  it('sperrt das Formular für Lesende', async () => {
    api(['accounting']);
    renderApp('/kunden/neu');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
  });

  it('schickt nur die Felder des gewählten Kundentyps', () => {
    const values = {
      ...emptyCustomer(),
      type: 'company' as const,
      companyName: ' Beispiel GmbH ',
      firstName: 'Rest vom Privatkunden',
      vatId: 'ATU12345678',
      paymentTermDays: '14',
      street: 'Musterring 1',
      postalCode: '1010',
      city: 'Wien',
      phones: ['', '01 5874455'],
    };
    expect(toInput(values)).toEqual({
      type: 'company',
      companyName: 'Beispiel GmbH',
      vatId: 'ATU12345678',
      paymentTermDays: 14,
      billingAddress: { street: 'Musterring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
      phones: ['01 5874455'],
      collectiveInvoice: false,
      purchaseOrderRequired: false,
      contacts: [],
    });
  });
});

describe('Anzeige von Kundendaten', () => {
  it('formatiert Telefonnummern und Adressen', () => {
    expect(formatPhone('+4315874455')).toBe('+43 1 5874455');
    expect(formatPhone('kaputt')).toBe('kaputt');
    expect(
      formatAddress({
        street: 'Hauptstraße 1',
        postalCode: '80331',
        city: 'München',
        country: 'DE',
      }),
    ).toBe('Hauptstraße 1, 80331 München, DE');
  });
});

describe('Sonderkonditionen', () => {
  const lists = {
    items: [
      {
        id: '9c3a0000-0000-4000-8000-0000000000aa',
        name: 'Website',
        isDefault: true,
        periods: [],
        version: 1,
        createdAt: '2026-12-13T08:00:00Z',
        updatedAt: '2026-12-13T08:00:00Z',
      },
      {
        id: '9c3a0000-0000-4000-8000-0000000000ab',
        name: 'Rahmenvertrag',
        isDefault: false,
        periods: [],
        version: 1,
        createdAt: '2026-12-13T08:00:00Z',
        updatedAt: '2026-12-13T08:00:00Z',
      },
    ],
  };

  it('vergibt eine eigene Preisliste, aber nie zugleich einen Abschlag', async () => {
    const { requests } = api(['dispatcher'], {
      'GET /price-lists': () => json(lists),
      [`PUT /customers/${verwaltung.id}`]: () => json({ ...verwaltung, version: 4 }),
    });
    renderApp(`/kunden/${verwaltung.id}/bearbeiten`);
    const group = await screen.findByRole('group', { name: 'Sonderkondition' });
    await userEvent.click(within(group).getByRole('radio', { name: 'Abschlag' }));
    await userEvent.type(within(group).getByRole('spinbutton', { name: 'Abschlag in %' }), '10');
    await userEvent.click(within(group).getByRole('radio', { name: 'Eigene Preisliste' }));
    const select = within(group).getByRole('combobox', { name: 'Preisliste' });
    // Die Standard-Preisliste ist keine Sonderkondition.
    expect(within(select).queryByRole('option', { name: 'Website' })).toBeNull();
    await userEvent.selectOptions(select, 'Rahmenvertrag');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    const body = await requests()
      .find((r) => r.method === 'PUT')
      ?.json();
    expect(body).toMatchObject({ priceListId: '9c3a0000-0000-4000-8000-0000000000ab' });
    expect(body).not.toHaveProperty('discountPercent');
  });

  it('zeigt die Sonderkondition auf der Kundenkarte', async () => {
    api(['accounting'], {
      'GET /price-lists': () => json(lists),
      [`GET /customers/${verwaltung.id}`]: () =>
        json({ ...verwaltung, priceListId: '9c3a0000-0000-4000-8000-0000000000ab' }),
      [`GET /customers/${erika.id}`]: () => json({ ...erika, discountPercent: 10 }),
    });
    renderApp(`/kunden/${verwaltung.id}`);
    expect(await screen.findByText('Preisliste Rahmenvertrag')).toBeTruthy();
  });

  it('zeigt einen Abschlag und schickt ihn nur bei gewählter Kondition', async () => {
    api(['accounting'], {
      [`GET /customers/${erika.id}`]: () => json({ ...erika, discountPercent: 10 }),
    });
    renderApp(`/kunden/${erika.id}`);
    expect(await screen.findByText('Abschlag 10 %')).toBeTruthy();
    expect(
      toInput({ ...emptyCustomer(), lastName: 'X', pricing: 'none', discountPercent: '10' }),
    ).not.toHaveProperty('discountPercent');
    expect(
      toInput({ ...emptyCustomer(), lastName: 'X', pricing: 'discount', discountPercent: '10' }),
    ).toMatchObject({
      discountPercent: 10,
    });
  });
});
