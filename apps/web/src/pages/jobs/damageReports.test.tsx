import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import type { DamageReport, Visit } from '../../visits';

/** Invented data only. */
const anna = { id: '9c3a0000-0000-4000-8000-0000000000a1', displayName: 'Anna Technikerin' };
const job: Job = {
  id: '9c3a0000-0000-4000-8000-0000000000f1',
  number: 'A-2026-0007',
  status: 'done',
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
const insured: Job = {
  ...job,
  insuranceClaim: {
    insurer: { id: '9c3a0000-0000-4000-8000-0000000000b1', name: 'Beispiel Versicherung AG' },
    policyholder: { id: job.client.id, number: 10001, displayName: 'Mia Mieterin' },
    updatedAt: '2026-12-11T08:00:00Z',
  },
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
  progress: { state: 'completed' },
  version: 3,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const first: DamageReport = {
  id: '9c3a0000-0000-4000-8000-0000000008a1',
  visitId: visit.id,
  version: 1,
  reason: 'invoice',
  createdAt: '2026-12-14T09:00:00Z',
  photoCount: 2,
  sentAt: '2026-12-14T09:01:00Z',
};
const second: DamageReport = {
  id: '9c3a0000-0000-4000-8000-0000000008a2',
  visitId: visit.id,
  version: 2,
  reason: 'changed',
  createdAt: '2026-12-15T10:30:00Z',
  photoCount: 3,
  videoCount: 1,
};

function api(
  roles: Role[],
  options: { job?: Job; reports?: DamageReport[] } = {},
  routes: Parameters<typeof fakeApi>[0] = {},
) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    [`GET /jobs/${job.id}`]: () => json(options.job ?? job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () => json({ items: [] }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/media`]: () => json({ items: [] }),
    [`GET /visits/${visit.id}/damage-reports`]: () =>
      json({ items: options.reports ?? [second, first] }),
    'GET /technicians': () => json({ items: [anna] }),
    'GET /teams': () => json({ items: [] }),
    'GET /insurers': () => json({ items: [] }),
    ...routes,
  });
}

const section = () => screen.findByRole('region', { name: 'Schadensbericht' });

describe('Schadensbericht am Einsatz', () => {
  beforeEach(() => {
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:pdf'), revokeObjectURL: vi.fn() });
  });

  it('zeigt die Fassungen mit Stand des Versands und meldet eine neue, noch nicht gesendete', async () => {
    api(['dispatcher']);
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    expect(
      await within(reports).findByText(
        'Fassung 2 ist neuer als die gesendete und noch nicht verschickt.',
      ),
    ).toBeTruthy();
    const items = within(reports).getAllByRole('listitem');
    expect(items[0]?.textContent).toContain(
      'Fassung 2 vom 15.12.2026, 11:30, nach Änderung von Bericht, Fotos oder Videos · 3 Fotos · 1 Video · noch nicht gesendet',
    );
    expect(items[1]?.textContent).toContain(
      'Fassung 1 vom 14.12.2026, 10:00, mit der Rechnung · 2 Fotos · gesendet am 14.12.2026, 10:01',
    );
    // Senden nur für die neueste Fassung, an die Versicherung nur im Versicherungsfall.
    expect(within(reports).getAllByRole('button', { name: 'An Kunden senden' })).toHaveLength(1);
    expect(within(reports).queryByRole('button', { name: 'An Versicherung senden' })).toBeNull();
    expect(within(reports).getByRole('button', { name: 'PDF Fassung 1' })).toBeTruthy();
  });

  it('sendet die neueste Fassung an die Versicherung', async () => {
    const { requests } = api(
      ['accounting'],
      { job: insured },
      {
        [`POST /damage-reports/${second.id}/mails`]: () =>
          json(
            {
              id: '9c3a0000-0000-4000-8000-0000000009a1',
              kind: 'damage_report',
              status: 'queued',
              recipient: 'schaden@versicherung.example.test',
              subject: 'Schadensbericht zu Auftrag A-2026-0007',
              body: '…',
              jobId: job.id,
              visitId: visit.id,
              damageReportIds: [second.id],
              attempts: 0,
              createdAt: '2026-12-15T11:00:00Z',
            },
            201,
          ),
      },
    );
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    await userEvent.click(
      await within(reports).findByRole('button', { name: 'An Versicherung senden' }),
    );

    expect(
      await within(reports).findByText('Fassung 2 geht per E-Mail an die Versicherung.'),
    ).toBeTruthy();
    const sent = requests().find((request) => request.method === 'POST');
    expect(await sent?.json()).toEqual({ recipient: 'insurer' });
  });

  it('sagt, warum das Senden nicht geht', async () => {
    api(
      ['dispatcher'],
      {},
      {
        [`POST /damage-reports/${second.id}/mails`]: () =>
          json(
            {
              type: 'about:blank',
              title: 'Senden nicht möglich',
              status: 409,
              detail: 'Für diesen Empfänger ist keine E-Mail-Adresse hinterlegt.',
            },
            409,
          ),
      },
    );
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    await userEvent.click(await within(reports).findByRole('button', { name: 'An Kunden senden' }));
    expect((await within(reports).findByRole('alert')).textContent).toBe(
      'Für diesen Empfänger ist keine E-Mail-Adresse hinterlegt.',
    );
  });

  it('lädt das PDF einer Fassung mit Anmeldung', async () => {
    const { requests } = api(
      ['management'],
      {},
      {
        [`GET /damage-reports/${first.id}/pdf`]: () =>
          new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
            headers: { 'Content-Type': 'application/pdf' },
          }),
      },
    );
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    // Die Geschäftsführung liest, sendet aber nicht.
    expect(within(reports).queryByRole('button', { name: 'An Kunden senden' })).toBeNull();
    await userEvent.click(within(reports).getByRole('button', { name: 'PDF Fassung 1' }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    expect(
      requests().some((request) => request.url.endsWith(`/damage-reports/${first.id}/pdf`)),
    ).toBe(true);
  });

  it('sagt vor der Rechnung, wann der Bericht entsteht', async () => {
    api(['dispatcher'], { reports: [] });
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    expect(
      await within(reports).findByText(
        'Entsteht mit der Rechnung des Einsatzes, sobald der Bericht erfasst ist.',
      ),
    ).toBeTruthy();
  });
});
