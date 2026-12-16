import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import type { Visit, VisitBilling } from '../../visits';

/** Invented data only. */
const anna = { id: '9c3a0000-0000-4000-8000-0000000000a1', displayName: 'Anna Technikerin' };
const job: Job = {
  id: '9c3a0000-0000-4000-8000-0000000000f1',
  number: 'A-2026-0007',
  status: 'scheduled',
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
    address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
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
  progress: { state: 'not_started' },
  version: 3,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const empty: VisitBilling = {
  visitId: visit.id,
  recorded: false,
  customItems: [],
  lineItems: [],
  netTotalCents: 0,
  version: 3,
};
const recorded: VisitBilling = {
  visitId: visit.id,
  recorded: true,
  workStartedAt: '2026-12-14T07:05:00Z',
  workEndedAt: '2026-12-14T08:10:00Z',
  workMinutes: 65,
  outcome: 'success',
  distanceKm: 28,
  customItems: [{ description: 'Siphon', quantity: 1, unitPriceCents: 1290 }],
  priceList: {
    id: '9c3a0000-0000-4000-8000-0000000000aa',
    name: 'Website',
    validFrom: '2026-01-01',
  },
  lineItems: [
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
    { kind: 'custom', description: 'Siphon', quantity: 1, unitPriceCents: 1290, amountCents: 1290 },
  ],
  netTotalCents: 32380,
  version: 4,
};

function api(roles: Role[], billing: VisitBilling, routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    [`GET /jobs/${job.id}`]: () => json(job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () =>
      json({
        items: [
          {
            occurredAt: '2026-12-14T09:00:00Z',
            actor: 'Erika Musterfrau',
            action: 'billing_recorded',
            visitStart: visit.plannedStart,
          },
        ],
      }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/billing`]: () => json(billing),
    'GET /technicians': () => json({ items: [anna] }),
    'GET /teams': () => json({ items: [] }),
    ...routes,
  });
}

describe('Abrechnung am Einsatz', () => {
  it('schlägt die berechneten Kilometer vor und nennt Startpunkt und Quelle', async () => {
    const withRoute: Visit = {
      ...visit,
      route: {
        status: 'calculated',
        distanceKm: 24,
        from: 'Firmensitz Testdorf',
        source: '© OpenStreetMap-Mitwirkende',
      },
    };
    api(['dispatcher'], empty, {
      [`GET /jobs/${job.id}/visits`]: () => json({ items: [withRoute] }),
    });
    renderApp(`/auftraege/${job.id}`);
    expect(await screen.findByText(/Strecke: 24 km ab Firmensitz Testdorf/)).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Abrechnung erfassen' }));

    const form = screen.getByRole('form', { name: 'Abrechnung erfassen' });
    const kilometres = within(form).getByLabelText(/^Kilometer/);
    expect(kilometres).toHaveProperty('value', '24');
    expect(kilometres.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      within(form).getByText(
        'Vorschlag: 24 km ab Firmensitz Testdorf (© OpenStreetMap-Mitwirkende).',
      ),
    ).toBeTruthy();
  });

  it('sagt, wenn sich die Kilometer nicht berechnen lassen, und schlägt nichts vor', async () => {
    const withoutRoute: Visit = {
      ...visit,
      route: {
        status: 'not_possible',
        reason: 'property_not_located',
        from: 'Außenstelle Probedorf',
        source: '© OpenStreetMap-Mitwirkende',
      },
    };
    api(['dispatcher'], empty, {
      [`GET /jobs/${job.id}/visits`]: () => json({ items: [withoutRoute] }),
    });
    renderApp(`/auftraege/${job.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Abrechnung erfassen' }));

    const form = screen.getByRole('form', { name: 'Abrechnung erfassen' });
    expect(within(form).getByLabelText(/^Kilometer/)).toHaveProperty('value', '');
    expect(
      within(form).getByText(
        'Kilometer ab Außenstelle Probedorf lassen sich nicht berechnen. Das Objekt ist nicht im Adressregister.',
      ),
    ).toBeTruthy();
  });

  it('erfasst Arbeitszeit, Ergebnis, Kilometer und eine freie Position in Wiener Zeit', async () => {
    const { requests } = api(['dispatcher'], empty, {
      [`PUT /visits/${visit.id}/billing`]: () => json(recorded),
    });
    renderApp(`/auftraege/${job.id}`);
    expect(await screen.findByText('Noch keine Abrechnung erfasst.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Abrechnung erfassen' }));

    const form = screen.getByRole('form', { name: 'Abrechnung erfassen' });
    // Vorschlag: der geplante Termin
    expect(within(form).getByLabelText('Arbeitsbeginn Uhrzeit')).toHaveProperty('value', '08:00');
    expect(within(form).getByLabelText('Arbeitsende Uhrzeit')).toHaveProperty('value', '09:00');
    const start = within(form).getByLabelText('Arbeitsbeginn Uhrzeit');
    await userEvent.clear(start);
    await userEvent.type(start, '08:05');
    const end = within(form).getByLabelText('Arbeitsende Uhrzeit');
    await userEvent.clear(end);
    await userEvent.type(end, '09:10');
    await userEvent.type(within(form).getByLabelText(/^Kilometer/), '28');
    await userEvent.click(within(form).getByRole('button', { name: 'Freie Position hinzufügen' }));
    const item = within(form).getByRole('group', { name: 'Freie Position 1' });
    await userEvent.type(within(item).getByRole('textbox', { name: 'Text' }), 'Siphon');
    await userEvent.type(within(item).getByRole('textbox', { name: 'Einzelpreis (€)' }), '12,90');
    await userEvent.click(within(form).getByRole('button', { name: 'Abrechnung speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toEqual({
      workStartedAt: '2026-12-14T07:05:00.000Z',
      workEndedAt: '2026-12-14T08:10:00.000Z',
      outcome: 'success',
      distanceKm: 28,
      customItems: [{ description: 'Siphon', quantity: 1, unitPriceCents: 1290 }],
      version: 3,
    });
    expect(await screen.findByRole('cell', { name: '323,80 €' })).toBeTruthy();
  });

  it('zeigt Positionen, Preisliste und Summe', async () => {
    api(['accounting'], recorded);
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    expect(
      within(section).getByText(
        /Arbeitszeit Mo\., 14\.12\.2026, 08:05–09:10 \(65 Min\.\) · Erfolg · 28 km/,
      ),
    ).toBeTruthy();
    expect(
      within(section).getByText(/Preisliste Website, Preisstand ab 01\.01\.2026/),
    ).toBeTruthy();
    const row = within(section)
      .getByRole('rowheader', { name: 'Jede weitere angefangene Viertelstunde' })
      .closest('tr') as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['3', '34,50 €', '103,50 €']);
    expect(within(section).getByRole('rowheader', { name: 'Summe netto' })).toBeTruthy();
    expect(within(section).getByRole('cell', { name: '323,80 €' })).toBeTruthy();
    // Die Buchhaltung ändert keine Abrechnung, stellt aber Rechnungen aus.
    expect(within(section).queryByRole('button', { name: 'Abrechnung ändern' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Rechnung erstellen' })).toBeTruthy();
    expect(
      screen.getByText(/Abrechnung für Einsatz am Mo\., 14\.12\.2026, 08:00 erfasst/),
    ).toBeTruthy();
  });

  it('verweist bei Kunden mit Sammelrechnung auf die Sammelrechnung, nur die Buchhaltung stellt einzeln aus', async () => {
    const collective = { ...recorded, collectiveInvoice: true };
    api(['dispatcher'], collective);
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    expect(
      (await within(section).findByText(/^Kommt in die Sammelrechnung seines Monats/)).textContent,
    ).toBe(
      'Kommt in die Sammelrechnung seines Monats; die Buchhaltung stellt sie unter „Sammelrechnungen“ aus.',
    );
    expect(within(section).queryByRole('button', { name: 'Rechnung erstellen' })).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Einzelrechnung ausstellen' })).toBeNull();
  });

  it('lässt die Buchhaltung nach Rückfrage eine Einzelrechnung statt Sammelrechnung ausstellen', async () => {
    const collective = { ...recorded, collectiveInvoice: true };
    const { requests } = api(['accounting'], collective, {
      [`POST /visits/${visit.id}/invoice`]: () =>
        json(
          {
            id: '9c3a0000-0000-4000-8000-0000000005f1',
            kind: 'invoice',
            status: 'issued',
            number: '2026-0009',
            legalEntityId: job.legalEntity.id,
            seller: { name: 'Beispiel Kanalservice e.U.', address: job.property.address },
            recipient: { name: 'Mia Mieterin', address: job.property.address },
            serviceLocation: { address: job.property.address },
            jobId: job.id,
            jobNumber: job.number,
            visitId: visit.id,
            serviceDate: '2026-12-14',
            lineItems: [],
            netTotalCents: 32380,
            vatCents: 0,
            grossTotalCents: 32380,
            vat: { status: 'small_business', ratePercent: 0 },
            createdAt: '2026-12-14T10:00:00Z',
          },
          201,
        ),
    });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Abrechnung' });
    expect(within(section).queryByRole('button', { name: 'Rechnung erstellen' })).toBeNull();
    await userEvent.click(
      await within(section).findByRole('button', { name: 'Einzelrechnung ausstellen' }),
    );
    const confirm = within(section).getByRole('group', { name: 'Einzelrechnung ausstellen' });
    expect(confirm.textContent).toContain('Der Einsatz fällt dann aus der Sammelrechnung.');
    await userEvent.click(
      within(confirm).getByRole('button', { name: 'Einzelrechnung bestätigen' }),
    );
    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({ single: true });
  });

  it('prüft Beträge vor dem Senden und zeigt Ablehnungen des Servers', async () => {
    const { requests } = api(['dispatcher'], recorded, {
      [`PUT /visits/${visit.id}/billing`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Keine Preisliste',
            status: 409,
            detail: 'Für den Tag, an dem der Auftrag angelegt wurde, gilt kein Preisstand.',
          },
          409,
        ),
    });
    renderApp(`/auftraege/${job.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Abrechnung ändern' }));
    const form = screen.getByRole('form', { name: 'Abrechnung erfassen' });
    const price = within(form).getByRole('textbox', { name: 'Einzelpreis (€)' });
    expect(price).toHaveProperty('value', '12,90');
    await userEvent.clear(price);
    await userEvent.type(price, '12.90');
    await userEvent.click(within(form).getByRole('button', { name: 'Abrechnung speichern' }));
    expect(await within(form).findByText('Bitte einen Betrag wie 12,90 eingeben.')).toBeTruthy();
    expect(requests().some((r) => r.method === 'PUT')).toBe(false);

    await userEvent.clear(price);
    await userEvent.type(price, '12,90');
    await userEvent.click(within(form).getByRole('radio', { name: 'Kein Erfolg' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Abrechnung speichern' }));
    expect((await within(form).findByRole('alert')).textContent).toContain('kein Preisstand');
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toMatchObject({ outcome: 'no_success', version: 4 });
  });
});
