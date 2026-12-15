import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { components } from '@kanalcrm/contracts';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';
import { addDays, formatDay, formatDayLong, minutesInDay, mondayOf } from '../../viennaTime';
import { movedVisit } from './DispatchPage';

type Entry = components['schemas']['ScheduleEntry'];
type JobSummary = components['schemas']['JobSummary'];

/** Invented data only. */
const anna = { id: '9c3a0000-0000-4000-8000-0000000000a1', displayName: 'Anna Technikerin' };
const ben = { id: '9c3a0000-0000-4000-8000-0000000000b1', displayName: 'Ben Techniker' };
const client = {
  id: '9c3a0000-0000-4000-8000-000000000c01',
  number: 10001,
  displayName: 'Mia Mieterin',
};
const job = (
  id: string,
  number: string,
  urgency: JobSummary['urgency'] = 'normal',
): JobSummary => ({
  id,
  number,
  status: 'scheduled',
  urgency,
  problemArea: 'kitchen',
  client,
  property: {
    id: '9c3a0000-0000-4000-8000-000000000d01',
    displayName: 'Testgasse 12, 2485 Testdorf',
    address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  },
  createdAt: '2026-12-13T08:00:00Z',
});
const entry: Entry = {
  job: job('9c3a0000-0000-4000-8000-0000000000f1', 'A-2026-0007', 'emergency'),
  visit: {
    id: '9c3a0000-0000-4000-8000-000000000101',
    jobId: '9c3a0000-0000-4000-8000-0000000000f1',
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
    version: 3,
    createdAt: '2026-12-13T08:00:00Z',
    updatedAt: '2026-12-13T08:00:00Z',
  },
};
const open = {
  ...job('9c3a0000-0000-4000-8000-0000000000f9', 'A-2026-0011'),
  status: 'open' as const,
};
const dataTransfer = () => ({ setData: () => undefined, effectAllowed: '', dropEffect: '' });

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /visits': () => json({ items: [entry] }),
    'GET /technicians': () => json({ items: [anna, ben] }),
    'GET /jobs': () => json({ items: [open] }),
    ...routes,
  });
}

describe('Kalendertage', () => {
  it('zählt Tage und Wochen und zeigt sie österreichisch', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-29', -1)).toBe('2026-03-28');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
    expect(formatDay('2026-12-14')).toBe('Mo., 14.12.');
    expect(formatDayLong('2027-01-04')).toBe('Montag, 4. Jänner 2027');
  });

  it('begrenzt Einsätze über Mitternacht auf den Tag', () => {
    expect(minutesInDay('2026-12-14T07:15:00Z', '2026-12-14')).toBe(8 * 60 + 15);
    expect(minutesInDay('2026-12-13T21:00:00Z', '2026-12-14')).toBe(0);
    expect(minutesInDay('2026-12-15T01:00:00Z', '2026-12-14')).toBe(24 * 60);
  });
});

describe('Verschieben', () => {
  it('tauscht den Techniker, von dem gezogen wurde, und übernimmt die Einsatzleitung', () => {
    const tom = { id: '9c3a0000-0000-4000-8000-0000000000c9', displayName: 'Tom' };
    expect(
      movedVisit(entry, ben.id, { technicianId: tom.id, date: '2026-12-15', time: '10:00' }),
    ).toEqual({
      visitId: entry.visit.id,
      version: 3,
      plannedStart: '2026-12-15T09:00:00.000Z',
      durationMinutes: 90,
      crewIds: [tom.id, anna.id],
      leadTechnicianId: tom.id,
      notes: 'Schlüssel beim Hausbesorger',
    });
    // Auf jemanden, der schon dabei ist: keine doppelte Besetzung.
    expect(
      movedVisit(entry, anna.id, { technicianId: ben.id, date: '2026-12-14', time: '08:00' }),
    ).toMatchObject({ crewIds: [ben.id], leadTechnicianId: ben.id });
  });
});

describe('Disposition', () => {
  it('zeigt den Tag mit einer Spalte pro Techniker, Überschneidungen und Aufträgen ohne Einsatz', async () => {
    const { requests } = api(['dispatcher']);
    renderApp('/disposition?datum=2026-12-14');

    expect(await screen.findByRole('heading', { name: 'Montag, 14. Dezember 2026' })).toBeTruthy();
    const cards = await screen.findAllByRole('article', {
      name: /^Einsatz A-2026-0007, 08:00–09:30/,
    });
    expect(cards).toHaveLength(2);
    const annas = screen.getByRole('article', {
      name: 'Einsatz A-2026-0007, 08:00–09:30, Anna Technikerin',
    });
    expect(within(annas).getByText('Überschneidung')).toBeTruthy();
    expect(within(annas).getByText('Notfall')).toBeTruthy();
    const bens = screen.getByRole('article', {
      name: 'Einsatz A-2026-0007, 08:00–09:30, Ben Techniker',
    });
    expect(within(bens).queryByText('Überschneidung')).toBeNull();
    expect(within(bens).queryByText(/Vor Ort seit/)).toBeNull();
    expect(within(bens).getByText(/Einsatzleiter/)).toBeTruthy();

    const list = screen.getByRole('list', { name: 'Ohne Einsatz' });
    expect(within(list).getByRole('link', { name: 'A-2026-0011' })).toBeTruthy();

    const schedule = new URL(requests().find((r) => r.url.includes('/visits'))?.url ?? '');
    expect(schedule.searchParams.get('from')).toBe('2026-12-13T23:00:00.000Z');
    expect(schedule.searchParams.get('to')).toBe('2026-12-14T23:00:00.000Z');
    const jobs = new URL(requests().find((r) => r.url.includes('/jobs'))?.url ?? '');
    expect(jobs.searchParams.getAll('status')).toEqual(['open', 'scheduled']);
    expect(jobs.searchParams.get('unplanned')).toBe('true');
  });

  it('zeigt auf der Karte, wo die Techniker stehen', async () => {
    api(['dispatcher'], {
      'GET /visits': () =>
        json({
          items: [
            {
              ...entry,
              visit: {
                ...entry.visit,
                progress: {
                  state: 'on_site',
                  onSite: { at: '2026-12-14T07:05:00Z', reportedBy: ben },
                },
              },
            },
          ],
        }),
    });
    renderApp('/disposition?datum=2026-12-14');
    const card = await screen.findByRole('article', {
      name: 'Einsatz A-2026-0007, 08:00–09:30, Ben Techniker',
    });
    expect(within(card).getByText('Vor Ort seit 08:05 (Ben Techniker)')).toBeTruthy();
  });

  it('verschiebt einen Einsatz per Ziehen auf anderen Techniker und andere Zeit', async () => {
    const { requests } = api(['dispatcher'], {
      [`PUT /visits/${entry.visit.id}`]: () => json(entry.visit),
    });
    renderApp('/disposition?datum=2026-12-14');
    const card = await screen.findByRole('article', {
      name: 'Einsatz A-2026-0007, 08:00–09:30, Ben Techniker',
    });
    expect(card.getAttribute('draggable')).toBe('true');

    fireEvent.dragStart(card, { dataTransfer: dataTransfer() });
    const slot = screen.getByTestId('slot Anna Technikerin 10:30');
    fireEvent.dragOver(slot, { dataTransfer: dataTransfer() });
    fireEvent.drop(slot, { dataTransfer: dataTransfer() });

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toEqual({
      version: 3,
      plannedStart: '2026-12-14T09:30:00.000Z',
      durationMinutes: 90,
      crewIds: [anna.id],
      leadTechnicianId: anna.id,
      notes: 'Schlüssel beim Hausbesorger',
    });
    expect(await screen.findByText('Einsatz A-2026-0007 verschoben.')).toBeTruthy();
  });

  it('plant einen Auftrag ohne Einsatz per Ziehen ein', async () => {
    const { requests } = api(['dispatcher'], {
      [`POST /jobs/${open.id}/visits`]: () => json(entry.visit, 201),
    });
    renderApp('/disposition?datum=2026-12-14');
    const list = await screen.findByRole('list', { name: 'Ohne Einsatz' });
    const item = within(list).getAllByRole('listitem')[0] as HTMLElement;

    fireEvent.dragStart(item, { dataTransfer: dataTransfer() });
    const slot = screen.getByTestId('slot Ben Techniker 13:00');
    fireEvent.dragOver(slot, { dataTransfer: dataTransfer() });
    fireEvent.drop(slot, { dataTransfer: dataTransfer() });

    await waitFor(() => expect(requests().some((r) => r.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'POST')
        ?.json(),
    ).toEqual({
      plannedStart: '2026-12-14T12:00:00.000Z',
      durationMinutes: 60,
      crewIds: [ben.id],
      leadTechnicianId: ben.id,
    });
  });

  it('verschiebt ohne Maus über das Formular', async () => {
    const { requests } = api(['dispatcher'], {
      [`PUT /visits/${entry.visit.id}`]: () => json(entry.visit),
    });
    renderApp('/disposition?datum=2026-12-14');
    const card = await screen.findByRole('article', {
      name: 'Einsatz A-2026-0007, 08:00–09:30, Anna Technikerin',
    });
    await userEvent.click(within(card).getByRole('button', { name: 'Verschieben' }));

    const form = screen.getByRole('form', { name: 'Einsatz A-2026-0007 verschieben' });
    expect(document.activeElement).toBe(within(form).getByRole('combobox', { name: 'Techniker' }));
    await userEvent.selectOptions(within(form).getByRole('combobox', { name: 'Beginn' }), '14:15');
    fireEvent.change(within(form).getByLabelText('Tag'), { target: { value: '2026-12-15' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Verschieben' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toMatchObject({
      plannedStart: '2026-12-15T13:15:00.000Z',
      crewIds: [ben.id, anna.id],
      leadTechnicianId: ben.id,
    });
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
  });

  it('plant ohne Maus mit Dauer ein und erklärt eine Ablehnung', async () => {
    api(['dispatcher'], {
      [`POST /jobs/${open.id}/visits`]: () =>
        json({ type: 'about:blank', title: 'Konflikt', status: 409, detail: 'x' }, 409),
    });
    renderApp('/disposition?datum=2026-12-14');
    await userEvent.click(await screen.findByRole('button', { name: 'Einplanen' }));
    const form = screen.getByRole('form', { name: 'Auftrag A-2026-0011 einplanen' });
    await userEvent.selectOptions(within(form).getByRole('combobox', { name: 'Dauer' }), '120');
    await userEvent.click(within(form).getByRole('button', { name: 'Einplanen' }));
    expect((await screen.findByRole('alert')).textContent).toContain('inzwischen geändert');
  });

  it('zeigt die Woche mit einer Zeile pro Techniker', async () => {
    const { requests } = api(['dispatcher']);
    renderApp('/disposition?datum=2026-12-16&ansicht=woche');
    expect(
      await screen.findByRole('heading', { name: 'Woche von Mo., 14.12. bis So., 20.12.' }),
    ).toBeTruthy();
    const monday = await screen.findByTestId('day Anna Technikerin 2026-12-14');
    expect(within(monday).getByRole('article', { name: /A-2026-0007/ })).toBeTruthy();
    expect(
      within(screen.getByTestId('day Anna Technikerin 2026-12-15')).queryByRole('article'),
    ).toBeNull();
    const schedule = new URL(requests().find((r) => r.url.includes('/visits'))?.url ?? '');
    expect(schedule.searchParams.get('from')).toBe('2026-12-13T23:00:00.000Z');
    expect(schedule.searchParams.get('to')).toBe('2026-12-20T23:00:00.000Z');

    await userEvent.click(screen.getByRole('button', { name: 'Nächste Woche' }));
    expect(
      await screen.findByRole('heading', { name: 'Woche von Mo., 21.12. bis So., 27.12.' }),
    ).toBeTruthy();
  });

  it('zeigt der Buchhaltung den Plan nur zum Lesen', async () => {
    api(['accounting']);
    renderApp('/disposition?datum=2026-12-14');
    const card = await screen.findByRole('article', {
      name: 'Einsatz A-2026-0007, 08:00–09:30, Ben Techniker',
    });
    expect(card.getAttribute('draggable')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Verschieben' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Einplanen' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Disposition' })).toBeTruthy();
  });

  it('ist für Techniker nicht erreichbar', async () => {
    api(['technician']);
    renderApp('/disposition');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
  });
});
