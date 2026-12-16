import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Job } from '../../jobs';
import type { LegalEntity } from '../../legalEntities';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import { formatDuration, formatVisitRange, isoToVienna, viennaToIso } from '../../viennaTime';
import { progressText, type Visit } from '../../visits';

/** Invented data only. */
const anna = { id: '9c3a0000-0000-4000-8000-0000000000a1', displayName: 'Anna Technikerin' };
const ben = { id: '9c3a0000-0000-4000-8000-0000000000b1', displayName: 'Ben Techniker' };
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
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const visit: Visit = {
  id: '9c3a0000-0000-4000-8000-000000000101',
  jobId: job.id,
  status: 'planned',
  plannedStart: '2026-12-14T07:00:00Z',
  plannedEnd: '2026-12-14T08:30:00Z',
  durationMinutes: 90,
  crew: [ben, anna],
  leadTechnician: ben,
  notes: 'Schlüssel beim Hausbesorger',
  conflicts: [
    {
      visitId: '9c3a0000-0000-4000-8000-000000000102',
      jobId: '9c3a0000-0000-4000-8000-0000000000f2',
      jobNumber: 'A-2026-0003',
      technician: anna,
      plannedStart: '2026-12-14T07:30:00Z',
      plannedEnd: '2026-12-14T08:00:00Z',
    },
  ],
  progress: { state: 'not_started' },
  version: 1,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};

const source = '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026';
const legalEntity: LegalEntity = {
  id: job.legalEntity.id,
  name: job.legalEntity.name,
  legalForm: 'registered_sole_proprietorship',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [],
  bankAccounts: [],
  currentVatStatus: 'none',
  nextInvoiceNumber: '2026-0001',
  location: { status: 'pending', source },
  sites: [],
  version: 1,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    [`GET /jobs/${job.id}`]: () => json(job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () => json({ items: [] }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/billing`]: () =>
      json({
        visitId: visit.id,
        recorded: false,
        customItems: [],
        lineItems: [],
        netTotalCents: 0,
        version: 1,
      }),
    [`GET /legal-entities/${legalEntity.id}`]: () => json(legalEntity),
    'GET /technicians': () => json({ items: [anna, ben] }),
    'GET /teams': () =>
      json({
        items: [
          {
            id: '9c3a0000-0000-4000-8000-000000000e11',
            name: 'Team Nord',
            members: [anna, ben],
            defaultLeadTechnician: ben,
            version: 1,
          },
        ],
      }),
    ...routes,
  });
}

describe('Wiener Zeit', () => {
  it('rechnet zwischen UTC und Wien, im Winter und im Sommer', () => {
    expect(isoToVienna('2026-12-14T07:00:00Z')).toEqual({ date: '2026-12-14', time: '08:00' });
    expect(isoToVienna('2026-07-01T22:15:00Z')).toEqual({ date: '2026-07-02', time: '00:15' });
    expect(viennaToIso('2026-12-14', '08:00')).toBe('2026-12-14T07:00:00.000Z');
    expect(viennaToIso('2026-07-02', '08:00')).toBe('2026-07-02T06:00:00.000Z');
    expect(viennaToIso('2026-03-29', '03:00')).toBe('2026-03-29T01:00:00.000Z');
  });

  it('zeigt Zeitraum und Dauer verständlich', () => {
    expect(formatVisitRange('2026-12-14T07:00:00Z', '2026-12-14T08:30:00Z')).toBe(
      'Mo., 14.12.2026, 08:00–09:30',
    );
    expect(formatDuration(90)).toBe('1:30 h');
    expect(formatDuration(15)).toBe('0:15 h');
  });
});

describe('Einsätze auf der Auftragskarte', () => {
  it('zeigt Termin, Einsatzleiter, Besetzung und Überschneidungen', async () => {
    api(['accounting']);
    renderApp(`/auftraege/${job.id}`);

    expect(await screen.findByText('Mo., 14.12.2026, 08:00–09:30')).toBeTruthy();
    expect(screen.getByText(/Ben Techniker \(Einsatzleiter\), Anna Technikerin/)).toBeTruthy();
    const warning = screen.getByText(/Überschneidung: Anna Technikerin hat/);
    expect(within(warning).getByRole('link', { name: 'A-2026-0003' })).toBeTruthy();
    expect(warning.textContent).toContain('von 08:30 bis 09:00');
    expect(screen.queryByRole('button', { name: 'Einsatz planen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Absagen' })).toBeNull();
  });

  it('zeigt die letzte Statusmeldung der Techniker', async () => {
    api(['accounting'], {
      [`GET /jobs/${job.id}/visits`]: () =>
        json({
          items: [
            {
              ...visit,
              progress: {
                state: 'on_site',
                enRoute: { at: '2026-12-14T06:40:00Z', reportedBy: anna },
                onSite: { at: '2026-12-14T07:05:00Z', reportedBy: anna },
              },
            },
          ],
        }),
    });
    renderApp(`/auftraege/${job.id}`);
    expect(await screen.findByText(/Vor Ort seit 08:05 \(Anna Technikerin\)/)).toBeTruthy();
    expect(screen.queryByText(/· Geplant/)).toBeNull();
  });

  it('nennt Unterwegs und Abgeschlossen in Wiener Zeit', () => {
    expect(
      progressText({
        state: 'en_route',
        enRoute: { at: '2026-07-01T05:50:00Z', reportedBy: anna },
      }),
    ).toBe('Unterwegs seit 07:50 (Anna Technikerin)');
    expect(
      progressText({
        state: 'completed',
        completed: { at: '2026-12-14T08:10:00Z', reportedBy: ben },
      }),
    ).toBe('Abgeschlossen um 09:10 (Ben Techniker)');
    expect(progressText({ state: 'not_started' })).toBeUndefined();
  });

  it('plant einen Einsatz mit Team als Vorlage in Wiener Zeit', async () => {
    const { requests } = api(['dispatcher'], {
      [`POST /jobs/${job.id}/visits`]: () => json({ ...visit, conflicts: [] }, 201),
    });
    renderApp(`/auftraege/${job.id}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Einsatz planen' }));
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '2026-12-14' } });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Beginn' }), '08:00');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Dauer' }), '90');
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Team als Vorlage' }),
      'Team Nord',
    );
    expect(screen.getByRole('checkbox', { name: 'Anna Technikerin' })).toHaveProperty(
      'checked',
      true,
    );
    expect(screen.getByRole('combobox', { name: 'Einsatzleiter' })).toHaveProperty('value', ben.id);
    // Ohne Außenstellen fragt die Oberfläche nicht nach dem Startpunkt.
    expect(requests().some((r) => r.url.endsWith(`/legal-entities/${legalEntity.id}`))).toBe(true);
    expect(screen.queryByRole('combobox', { name: 'Startpunkt' })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Anna Technikerin' }));
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Einsatz planen' }).at(-1) as HTMLElement,
    );

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      plannedStart: '2026-12-14T07:00:00.000Z',
      durationMinutes: 90,
      crewIds: [ben.id],
      leadTechnicianId: ben.id,
    });
  });

  it('lässt den Disponenten eine aktive Außenstelle als Startpunkt wählen', async () => {
    const sued = {
      id: '9c3a0000-0000-4000-8000-0000000005a1',
      name: 'Stützpunkt Süd',
      address: { street: 'Südweg 1', postalCode: '2997', city: 'Süddorf', country: 'AT' },
      location: { status: 'pending' as const, source },
    };
    const alt = {
      ...sued,
      id: '9c3a0000-0000-4000-8000-0000000005a2',
      name: 'Altes Lager',
      archivedAt: '2026-12-01T08:00:00Z',
    };
    const entity: LegalEntity = { ...legalEntity, sites: [sued, alt] };
    const { requests } = api(['dispatcher'], {
      [`GET /legal-entities/${entity.id}`]: () => json(entity),
      [`GET /jobs/${job.id}/visits`]: () =>
        json({ items: [{ ...visit, startSite: { id: alt.id, name: alt.name } }] }),
      [`POST /jobs/${job.id}/visits`]: () => json({ ...visit, conflicts: [] }, 201),
    });
    renderApp(`/auftraege/${job.id}`);

    expect(await screen.findByText('Start ab Altes Lager')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Einsatz planen' }));
    const start = await screen.findByRole('combobox', { name: 'Startpunkt' });
    expect(
      within(start)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Firmensitz (Testgasse 1, 2485 Testdorf)',
      'Stützpunkt Süd (Südweg 1, 2997 Süddorf)',
    ]);
    await userEvent.selectOptions(start, 'Stützpunkt Süd (Südweg 1, 2997 Süddorf)');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ben Techniker' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Einsatzleiter' }), ben.id);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Einsatz planen' }).at(-1) as HTMLElement,
    );

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toMatchObject({ startSiteId: sued.id });
  });

  it('behält beim Ändern eine archivierte Außenstelle, von der der Einsatz schon startet', async () => {
    const alt = {
      id: '9c3a0000-0000-4000-8000-0000000005a2',
      name: 'Altes Lager',
      address: { street: 'Lagerweg 2', postalCode: '2996', city: 'Lagerdorf', country: 'AT' },
      location: { status: 'not_found' as const, source },
      archivedAt: '2026-12-01T08:00:00Z',
    };
    api(['dispatcher'], {
      [`GET /legal-entities/${legalEntity.id}`]: () => json({ ...legalEntity, sites: [alt] }),
      [`GET /jobs/${job.id}/visits`]: () =>
        json({ items: [{ ...visit, startSite: { id: alt.id, name: alt.name } }] }),
    });
    renderApp(`/auftraege/${job.id}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Ändern' }));
    const start = await screen.findByRole('combobox', { name: 'Startpunkt' });
    expect(start).toHaveProperty('value', alt.id);
    expect(screen.getByRole('option', { name: /Altes Lager .* – archiviert/ })).toBeTruthy();
  });

  it('sagt einen Einsatz mit Grund ab', async () => {
    const { requests } = api(['dispatcher'], {
      [`POST /visits/${visit.id}/cancel`]: () =>
        json({
          ...visit,
          status: 'cancelled',
          cancellationReason: 'Kunde nicht da',
          conflicts: [],
        }),
    });
    renderApp(`/auftraege/${job.id}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Absagen' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Grund der Absage' }),
      'Kunde nicht da',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Einsatz absagen' }));

    await waitFor(() =>
      expect(requests().some((r) => r.method === 'POST' && r.url.endsWith('/cancel'))).toBe(true),
    );
    const cancel = requests().find((r) => r.url.endsWith('/cancel'));
    expect(await cancel?.json()).toEqual({ reason: 'Kunde nicht da' });
  });

  it('erklärt eine Ablehnung des Servers', async () => {
    api(['dispatcher'], {
      [`POST /jobs/${job.id}/visits`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              {
                pointer: '/leadTechnicianId',
                detail: 'Der Einsatzleiter muss zur Besetzung gehören.',
              },
            ],
          },
          400,
        ),
    });
    renderApp(`/auftraege/${job.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Einsatz planen' }));
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Einsatz planen' }).at(-1) as HTMLElement,
    );
    expect(await screen.findByText('Der Einsatzleiter muss zur Besetzung gehören.')).toBeTruthy();
  });
});

describe('Teams im Admin-Portal', () => {
  it('legt ein Team mit Standard-Einsatzleiter an und löscht es nach Rückfrage', async () => {
    const { requests } = api(['admin'], {
      'POST /teams': () =>
        json(
          { id: 'x', name: 'Team Süd', members: [anna], defaultLeadTechnician: anna, version: 1 },
          201,
        ),
      'DELETE /teams/9c3a0000-0000-4000-8000-000000000e11': () =>
        new Response(null, { status: 204 }),
    });
    renderApp('/admin/teams');

    expect(await screen.findByRole('rowheader', { name: 'Team Nord' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Neues Team' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name des Teams' }), 'Team Süd');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Anna Technikerin' }));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Standard-Einsatzleiter' }),
      anna.id,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Team speichern' }));
    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({
      name: 'Team Süd',
      memberIds: [anna.id],
      defaultLeadTechnicianId: anna.id,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Löschen bestätigen' }));
    await waitFor(() => expect(requests().some((r) => r.method === 'DELETE')).toBe(true));
  });

  it('zeigt Teams nur Admins', async () => {
    api(['dispatcher']);
    renderApp('/admin/teams');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Teams' })).toBeNull();
  });
});
