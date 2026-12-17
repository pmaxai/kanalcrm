import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../jobs';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import type { SignedDocument, Visit } from '../../visits';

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
const first: SignedDocument = {
  id: '9c3a0000-0000-4000-8000-0000000007a1',
  visitId: visit.id,
  kind: 'work_report',
  version: 1,
  sha256: 'a'.repeat(64),
  sizeBytes: 1200,
  createdAt: '2026-12-14T08:05:00Z',
  createdBy: anna,
  signatures: {
    technician: { name: 'Anna Technikerin', signedAt: '2026-12-14T08:05:00Z' },
    customer: { name: 'MIA MIETERIN', signedAt: '2026-12-14T08:04:00Z' },
  },
  grossTotalCents: 22_800,
  uploaded: true,
  receivedAt: '2026-12-14T08:06:00Z',
  replaced: true,
};
const second: SignedDocument = {
  ...first,
  id: '9c3a0000-0000-4000-8000-0000000007a2',
  version: 2,
  createdAt: '2026-12-14T08:20:00Z',
  signatures: {
    technician: { name: 'Anna Technikerin', signedAt: '2026-12-14T08:20:00Z' },
    customerAbsentReason: 'Kunde nicht anwesend',
  },
  uploaded: false,
  receivedAt: undefined,
  replaced: undefined,
};

function api(documents: SignedDocument[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(['dispatcher'])),
    [`GET /jobs/${job.id}`]: () => json(job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () => json({ items: [] }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/media`]: () => json({ items: [] }),
    [`GET /visits/${visit.id}/damage-reports`]: () => json({ items: [] }),
    [`GET /visits/${visit.id}/documents`]: () => json({ items: documents }),
    'GET /technicians': () => json({ items: [anna] }),
    'GET /teams': () => json({ items: [] }),
    'GET /insurers': () => json({ items: [] }),
    ...routes,
  });
}

const section = () => screen.findByRole('region', { name: 'Arbeitsbericht' });

describe('Arbeitsbericht am Einsatz', () => {
  beforeEach(() => {
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:pdf'), revokeObjectURL: vi.fn() });
  });

  it('zeigt alle Fassungen mit Unterschriften; die alte bleibt sichtbar', async () => {
    api([second, first]);
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    const items = await within(reports).findAllByRole('listitem');
    expect(items[0]?.textContent).toContain(
      'Fassung 2 vom 14.12.2026, 09:20 · Techniker Anna Technikerin; Kunde hat nicht unterschrieben: Kunde nicht anwesend',
    );
    expect(items[0]?.textContent).toContain('Wird vom iPhone hochgeladen');
    expect(items[1]?.textContent).toContain(
      'Fassung 1 vom 14.12.2026, 09:05 · Kunde MIA MIETERIN, Techniker Anna Technikerin',
    );
    expect(items[1]?.textContent).toContain('ersetzt');
    expect(
      within(reports).queryByRole('button', { name: 'PDF Arbeitsbericht Fassung 2' }),
    ).toBeNull();
  });

  it('zeigt Auftrag mit Preisinfo und Abtretungserklärung vor dem Arbeitsbericht', async () => {
    const order: SignedDocument = {
      ...first,
      id: '9c3a0000-0000-4000-8000-0000000007b1',
      kind: 'order',
      version: 1,
      grossTotalCents: undefined,
      legalTextVersion: 3,
      confirmations: ['Ich wünsche den sofortigen Beginn der Arbeiten.'],
      replaced: undefined,
    };
    api([second, first, order]);
    renderApp(`/auftraege/${job.id}`);

    const section = await screen.findByRole('region', { name: 'Auftrag mit Preisinfo' });
    expect(within(section).getByRole('listitem').textContent).toContain(
      'Fassung 1 vom 14.12.2026, 09:05 · Kunde MIA MIETERIN, Techniker Anna Technikerin · Text Fassung 3',
    );
    expect(
      within(section).getByRole('button', { name: 'PDF Auftrag mit Preisinfo Fassung 1' }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Abtretungserklärung' })).toBeNull();
  });

  it('lädt das unterschriebene PDF mit Anmeldung', async () => {
    const { requests } = api([first], {
      [`GET /documents/${first.id}/content`]: () =>
        new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          headers: { 'Content-Type': 'application/pdf' },
        }),
    });
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    await userEvent.click(
      await within(reports).findByRole('button', { name: 'PDF Arbeitsbericht Fassung 1' }),
    );
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    expect(
      requests().some((request) => request.url.endsWith(`/documents/${first.id}/content`)),
    ).toBe(true);
  });

  it('sagt vor der Unterschrift, wann der Arbeitsbericht entsteht', async () => {
    api([]);
    renderApp(`/auftraege/${job.id}`);

    const reports = await section();
    expect(
      await within(reports).findByText(
        'Der Kunde unterschreibt ihn auf dem iPhone, bevor der Einsatz abschließt.',
      ),
    ).toBeTruthy();
  });

  it('nennt die Unterschrift im Verlauf des Auftrags', async () => {
    api([], {
      [`GET /jobs/${job.id}/history`]: () =>
        json({
          items: [
            {
              occurredAt: '2026-12-14T08:06:00Z',
              actor: 'Anna Technikerin',
              action: 'work_report_signed',
              visitStart: '2026-12-14T07:00:00Z',
              documentVersion: 2,
              customerSigned: false,
              reason: 'Kunde nicht anwesend',
            },
          ],
        }),
    });
    renderApp(`/auftraege/${job.id}`);

    expect(
      await screen.findByText(
        /Arbeitsbericht für Einsatz am Mo\., 14\.12\.2026, 08:00: Fassung 2 ohne Unterschrift des Kunden \(Kunde nicht anwesend\)/,
      ),
    ).toBeTruthy();
  });
});
