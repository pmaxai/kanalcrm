import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import type { ReportCatalog, Visit, VisitReport } from '../../visits';

/** Invented data only. */
const anna = { id: '9c3a0000-0000-4000-8000-0000000000a1', displayName: 'Anna Technikerin' };
const job: Job = {
  id: '9c3a0000-0000-4000-8000-0000000000f1',
  number: 'A-2026-0007',
  status: 'in_progress',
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
  problemArea: 'bathroom',
  description: 'Dusche rinnt nicht ab',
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
  progress: { state: 'on_site' },
  version: 3,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const none: VisitReport = {
  visitId: visit.id,
  recorded: false,
  causes: [],
  methods: [],
  version: 1,
};
const recorded: VisitReport = {
  visitId: visit.id,
  recorded: true,
  side: 'inside',
  symptoms: 'Wasser staut sich zurück.',
  causes: ['Ablagerungen', 'Haare'],
  causeNote: 'Siphon voller Haare',
  methods: ['Spirale'],
  measures: 'Leitung mit der Spirale gereinigt.',
  result: 'recommendation',
  resultNote: 'Kamerainspektion der Leitung empfohlen.',
  version: 2,
  updatedAt: '2026-12-14T08:00:00Z',
};
const catalog: ReportCatalog = {
  causes: ['Fett', 'Ablagerungen'],
  methods: ['Spirale', 'Hochdruckspülung'],
  snippets: {
    symptoms: ['Wasser staut sich zurück.'],
    measures: ['Leitung mit der Spirale gereinigt.'],
    result: ['Kamerainspektion der Leitung empfohlen.'],
  },
  version: 4,
};

function api(roles: Role[], report: VisitReport, routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    [`GET /jobs/${job.id}`]: () => json(job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () =>
      json({
        items: [
          {
            occurredAt: '2026-12-14T08:00:00Z',
            actor: 'Anna Technikerin',
            action: 'report_recorded',
            visitStart: visit.plannedStart,
          },
        ],
      }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/report`]: () => json(report),
    'GET /report-catalog': () => json(catalog),
    'GET /technicians': () => json({ items: [anna] }),
    'GET /teams': () => json({ items: [] }),
    ...routes,
  });
}

describe('Bericht am Einsatz', () => {
  it('zeigt den Bericht aus der App und den Eintrag im Verlauf', async () => {
    api(['accounting'], recorded);
    renderApp(`/auftraege/${job.id}`);

    const section = await screen.findByRole('region', { name: 'Bericht' });
    expect(within(section).getByText('Innen')).toBeTruthy();
    expect(within(section).getByText('Ablagerungen, Haare. Siphon voller Haare')).toBeTruthy();
    expect(
      within(section).getByText(
        'Empfehlung für weitere Schritte: Kamerainspektion der Leitung empfohlen.',
      ),
    ).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Bericht ändern' })).toBeNull();
    expect(await screen.findByText(/Bericht für Einsatz am .* erfasst/)).toBeTruthy();
  });

  it('erfasst den Bericht im Büro mit Auswahl und Textbausteinen', async () => {
    const { requests } = api(['dispatcher'], none, {
      [`PUT /visits/${visit.id}/report`]: () => json(recorded),
    });
    renderApp(`/auftraege/${job.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Bericht erfassen' }));
    const form = screen.getByRole('form', { name: 'Bericht erfassen' });

    await userEvent.click(within(form).getByRole('radio', { name: 'Innen' }));
    await userEvent.selectOptions(
      await within(form).findByRole('combobox', { name: 'Textbaustein für die Symptome' }),
      'Wasser staut sich zurück.',
    );
    await userEvent.click(within(form).getByRole('checkbox', { name: 'Ablagerungen' }));
    await userEvent.click(within(form).getByRole('checkbox', { name: 'Spirale' }));
    await userEvent.click(
      within(form).getByRole('radio', { name: 'Empfehlung für weitere Schritte' }),
    );
    await userEvent.selectOptions(
      within(form).getByRole('combobox', { name: 'Textbaustein für das Ergebnis' }),
      'Kamerainspektion der Leitung empfohlen.',
    );
    await userEvent.click(within(form).getByRole('button', { name: 'Bericht speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toEqual({
      side: 'inside',
      symptoms: 'Wasser staut sich zurück.',
      causes: ['Ablagerungen'],
      methods: ['Spirale'],
      result: 'recommendation',
      resultNote: 'Kamerainspektion der Leitung empfohlen.',
      version: 1,
    });
    expect(await screen.findByText('Ablagerungen, Haare. Siphon voller Haare')).toBeTruthy();
  });

  it('prüft Pflichtangaben vor dem Senden und zeigt Fehler des Servers an der Liste', async () => {
    const { requests } = api(['dispatcher'], none, {
      [`PUT /visits/${visit.id}/report`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [{ pointer: '/causes', detail: 'Bitte eine Ursache wählen oder beschreiben.' }],
          },
          400,
        ),
    });
    renderApp(`/auftraege/${job.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Bericht erfassen' }));
    const form = screen.getByRole('form', { name: 'Bericht erfassen' });
    await userEvent.click(within(form).getByRole('button', { name: 'Bericht speichern' }));

    expect(within(form).getByText('Bitte innen, außen oder beides wählen.')).toBeTruthy();
    expect(requests().some((r) => r.method === 'PUT')).toBe(false);

    await userEvent.click(within(form).getByRole('radio', { name: 'Außen' }));
    await userEvent.click(within(form).getByRole('radio', { name: 'Behoben' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Bericht speichern' }));
    expect(
      await within(form).findByText('Bitte eine Ursache wählen oder beschreiben.'),
    ).toBeTruthy();
  });
});
