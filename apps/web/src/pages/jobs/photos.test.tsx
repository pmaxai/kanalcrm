import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import type { MediaAsset, Visit } from '../../visits';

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
const photo = (id: string, patch: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  visitId: visit.id,
  kind: 'photo',
  phase: 'before',
  sha256: 'a'.repeat(64),
  contentType: 'image/jpeg',
  sizeBytes: 2048,
  capturedAt: '2026-12-14T07:05:00Z',
  capturedBy: anna,
  device: 'iPhone17,1 · iOS 26.2',
  uploaded: true,
  receivedAt: '2026-12-14T07:06:00Z',
  ...patch,
});
const before = photo('9c3a0000-0000-4000-8000-0000000007a1');
const after = photo('9c3a0000-0000-4000-8000-0000000007a2', {
  phase: 'after',
  capturedAt: '2026-12-14T07:55:00Z',
});
const waiting = photo('9c3a0000-0000-4000-8000-0000000007a3', {
  phase: 'after',
  uploaded: false,
  receivedAt: undefined,
});

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    [`GET /jobs/${job.id}`]: () => json(job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () => json({ items: [] }),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [visit] }),
    [`GET /visits/${visit.id}/media`]: () => json({ items: [before, after, waiting] }),
    [`GET /media/${before.id}/content`]: () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    [`GET /media/${after.id}/content`]: () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    'GET /technicians': () => json({ items: [anna] }),
    'GET /teams': () => json({ items: [] }),
    ...routes,
  });
}

describe('Fotos am Einsatz', () => {
  const created: string[] = [];
  beforeEach(() => {
    let next = 0;
    Object.assign(URL, {
      createObjectURL: vi.fn(() => {
        next += 1;
        const url = `blob:foto-${next}`;
        created.push(url);
        return url;
      }),
      revokeObjectURL: vi.fn(),
    });
  });
  afterEach(() => {
    created.length = 0;
  });

  it('zeigt Fotos vorher und nachher mit Aufnahmezeit, Techniker und geprüfter Prüfsumme', async () => {
    api(['accounting']);
    renderApp(`/auftraege/${job.id}`);

    const beforeSection = await screen.findByRole('region', { name: 'Fotos vorher' });
    const image = await within(beforeSection).findByRole('img');
    expect(image.getAttribute('src')).toMatch(/^blob:foto-/);
    expect(image.getAttribute('alt')).toBe('Foto vorher, 14.12.2026, 08:05 · Anna Technikerin');
    expect(
      within(beforeSection).getByText('14.12.2026, 08:05 · Anna Technikerin · Prüfsumme geprüft'),
    ).toBeTruthy();

    const afterSection = screen.getByRole('region', { name: 'Fotos nachher' });
    expect(await within(afterSection).findAllByRole('img')).toHaveLength(1);
    expect(within(afterSection).getByText('Wird vom iPhone hochgeladen …')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Foto entfernen' })).toBeNull();
  });

  it('zeigt neben dem Original die markierte Fassung', async () => {
    const marked = photo(before.id, {
      annotation: {
        shapes: [
          {
            kind: 'arrow',
            color: 'red',
            points: [
              { x: 0.1, y: 0.1 },
              { x: 0.5, y: 0.5 },
            ],
          },
          { kind: 'text', color: 'yellow', points: [{ x: 0.6, y: 0.2 }], text: 'Fett' },
        ],
        editedAt: '2026-12-14T07:10:00Z',
        editedBy: anna,
      },
    });
    api(['dispatcher'], { [`GET /visits/${visit.id}/media`]: () => json({ items: [marked] }) });
    renderApp(`/auftraege/${job.id}`);

    const section = await screen.findByRole('region', { name: 'Fotos vorher' });
    const image = await within(section).findByAltText(
      'Foto vorher, 14.12.2026, 08:05 · Anna Technikerin',
    );
    Object.defineProperty(image, 'naturalWidth', { value: 4032 });
    Object.defineProperty(image, 'naturalHeight', { value: 3024 });
    fireEvent.load(image);

    const layer = await within(section).findByRole('img', {
      name: 'Foto vorher, 14.12.2026, 08:05 · Anna Technikerin, mit Markierungen',
    });
    expect(layer.getAttribute('viewBox')).toBe('0 0 4032 3024');
    // Das Original liegt darunter, die Markierungen sind eine eigene Ebene darüber.
    expect(layer.querySelector('image')?.getAttribute('href')).toBe(image.getAttribute('src'));
    expect(layer.querySelector('polyline')?.getAttribute('stroke')).toBe('#E53935');
    expect(layer.querySelector('text')?.textContent).toBe('Fett');
    expect(within(section).getByText(/· 2 Markierungen$/)).toBeTruthy();
  });

  it('entfernt ein Foto im Büro nur mit Grund', async () => {
    const { requests } = api(['dispatcher'], {
      [`POST /media/${before.id}/remove`]: () => new Response(null, { status: 204 }),
    });
    renderApp(`/auftraege/${job.id}`);

    const beforeSection = await screen.findByRole('region', { name: 'Fotos vorher' });
    await userEvent.click(within(beforeSection).getByRole('button', { name: 'Foto entfernen' }));
    const form = within(beforeSection).getByRole('form', { name: 'Foto entfernen' });
    const submit = within(form).getByRole('button', { name: 'Entfernen' });
    expect(submit).toHaveProperty('disabled', true);
    await userEvent.type(within(form).getByLabelText('Grund'), 'Falscher Einsatz');
    await userEvent.click(submit);

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({
      reason: 'Falscher Einsatz',
    });
  });
});

describe('Videos der Kanalkamera am Einsatz', () => {
  const video = (id: string, patch: Partial<MediaAsset> = {}): MediaAsset =>
    photo(id, {
      kind: 'video',
      contentType: 'video/mp4',
      source: 'sewer_camera',
      sizeBytes: 412_345_678,
      capturedAt: '2026-12-14T09:50:00Z',
      recordedAt: '2026-12-14T07:20:00Z',
      durationSeconds: 754,
      ...patch,
    });
  const clip = video('9c3a0000-0000-4000-8000-0000000007b1');
  const pending = video('9c3a0000-0000-4000-8000-0000000007b2', {
    phase: 'after',
    uploaded: false,
    receivedAt: undefined,
    recordedAt: undefined,
    durationSeconds: 3725,
  });
  const ticket = 'T'.repeat(43);

  it('zeigt Videos getrennt von den Fotos und spielt sie über ein Ticket ab', async () => {
    const { requests } = api(['dispatcher'], {
      [`GET /visits/${visit.id}/media`]: () => json({ items: [before, clip, pending] }),
      [`POST /media/${clip.id}/tickets`]: () =>
        json({ ticket, purpose: 'view', expiresAt: '2026-12-14T14:00:00Z' }, 201),
    });
    renderApp(`/auftraege/${job.id}`);

    const section = await screen.findByRole('region', { name: 'Videos vorher' });
    expect(
      within(section).getByText('aufgenommen 14.12.2026, 08:20 · Länge 12:34 · 412,3 MB'),
    ).toBeTruthy();
    expect(
      within(section).getByText(
        'Quelle Kanalkamera · übernommen 14.12.2026, 10:50 · Anna Technikerin · Prüfsumme geprüft',
      ),
    ).toBeTruthy();
    // Videos are not photos: the photo section shows only the one photo.
    expect(screen.queryByRole('region', { name: 'Fotos nachher' })).toBeNull();
    const later = screen.getByRole('region', { name: 'Videos nachher' });
    expect(within(later).getByText('Wird vom iPhone hochgeladen …')).toBeTruthy();
    expect(within(later).getByText('Länge 1:02:05 · 412,3 MB')).toBeTruthy();

    await userEvent.click(within(section).getByRole('button', { name: 'Video vorher 1 öffnen' }));
    const player = await within(section).findByLabelText('Video vorher 1');
    const base = `${window.location.origin}/api/media-tickets/${ticket}/content`;
    expect(player.getAttribute('src')).toBe(base);
    expect(
      within(section).getByRole('link', { name: 'Original herunterladen' }).getAttribute('href'),
    ).toBe(`${base}?download=true`);
    expect(
      await requests()
        .find((request) => request.method === 'POST')
        ?.json(),
    ).toEqual({ purpose: 'view' });
    expect(within(section).getByRole('button', { name: 'Video entfernen' })).toBeTruthy();
  });
});

describe('Freigabelinks für Videos', () => {
  const clip = photo('9c3a0000-0000-4000-8000-0000000007c1', {
    kind: 'video',
    contentType: 'video/mp4',
    source: 'sewer_camera',
    sizeBytes: 412_345_678,
    capturedAt: '2026-12-14T09:50:00Z',
    recordedAt: '2026-12-14T07:20:00Z',
    durationSeconds: 754,
  });
  const share = {
    id: '9c3a0000-0000-4000-8000-0000000008a1',
    visitId: visit.id,
    url: `https://sos.example.test/kanalmax-freigaben/s/${'A'.repeat(43)}`,
    mediaIds: [clip.id],
    validity: 'P30D' as const,
    expiresAt: '2027-01-13T23:00:00Z',
    status: 'ready' as const,
    createdAt: '2026-12-14T10:00:00Z',
    createdBy: anna,
    mails: [
      {
        recipient: 'mia@example.test',
        status: 'sent' as const,
        createdAt: '2026-12-14T10:00:00Z',
        sentAt: '2026-12-14T10:02:00Z',
      },
    ],
  };
  const routes = {
    [`GET /visits/${visit.id}/media`]: () => json({ items: [clip] }),
    'GET /video-share-settings': () => json({ defaultValidity: 'P30D', enabled: true }),
    [`GET /visits/${visit.id}/video-shares`]: () => json({ items: [share] }),
  };

  it('zeigt Links mit Gültigkeit und Mails, kopiert und widerruft sie', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { requests } = api(['dispatcher'], {
      ...routes,
      [`POST /video-shares/${share.id}/revoke`]: () => json({ ...share, status: 'revoked' }),
    });
    renderApp(`/auftraege/${job.id}`);

    const section = await screen.findByRole('region', { name: 'Freigabelinks' });
    expect(await within(section).findByText('Link geht')).toBeTruthy();
    expect(within(section).getByText(/1 Video · gültig bis 13\.01\.2027 · erzeugt/)).toBeTruthy();
    expect(
      within(section).getByText('mia@example.test: Gesendet am 14.12.2026, 11:02'),
    ).toBeTruthy();
    await userEvent.click(within(section).getByRole('button', { name: 'Link kopieren' }));
    expect(writeText).toHaveBeenCalledWith(share.url);

    await userEvent.click(within(section).getByRole('button', { name: 'Widerrufen' }));
    await waitFor(() =>
      expect(
        requests().some(
          (request) =>
            request.method === 'POST' && request.url.endsWith(`/video-shares/${share.id}/revoke`),
        ),
      ).toBe(true),
    );
  });

  it('erzeugt einen Link für ausgewählte Videos mit Gültigkeit und Empfänger', async () => {
    const { requests } = api(['accounting'], {
      ...routes,
      [`GET /visits/${visit.id}/video-shares`]: () => json({ items: [] }),
      [`POST /visits/${visit.id}/video-shares`]: () => json({ ...share, status: 'preparing' }, 201),
    });
    renderApp(`/auftraege/${job.id}`);

    const section = await screen.findByRole('region', { name: 'Freigabelinks' });
    await userEvent.click(within(section).getByRole('button', { name: 'Freigabelink erzeugen' }));
    const form = within(section).getByRole('form', { name: 'Freigabelink erzeugen' });
    const submit = within(form).getByRole('button', { name: 'Link erzeugen' });
    expect(submit).toHaveProperty('disabled', true);
    expect(within(form).getByLabelText('Gültig für')).toHaveProperty('value', 'P30D');
    await userEvent.click(
      within(form).getByLabelText('Vorher 1 · 12:34 · aufgenommen 14.12.2026, 08:20'),
    );
    await userEvent.selectOptions(within(form).getByLabelText('Gültig für'), '6 Monate');
    await userEvent.click(within(form).getByLabelText('An eine andere Adresse'));
    await userEvent.type(within(form).getByLabelText(/E-Mail-Adresse/), 'gutachter@example.test');
    await userEvent.click(submit);

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({
      mediaIds: [clip.id],
      validity: 'P6M',
      recipient: { kind: 'other', email: 'gutachter@example.test' },
    });
  });

  it('zeigt der Geschäftsführung Links ohne Knöpfe und ohne Objektspeicher gar nichts', async () => {
    api(['management'], routes);
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Freigabelinks' });
    expect(await within(section).findByText(/Link geht/)).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Widerrufen' })).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Freigabelink erzeugen' })).toBeNull();
  });
});
