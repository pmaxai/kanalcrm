import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, me, renderApp } from '../test/app';
import { json, problem } from '../test/fetch';

const chefin = {
  id: '6f1c2a4e-0000-4000-8000-000000000001',
  username: 'chefin',
  name: 'Clara Chefin',
  roles: ['admin'],
  lastSignInAt: '2026-12-13T19:15:00Z',
};
const disponent = {
  id: '6f1c2a4e-0000-4000-8000-000000000002',
  username: 'disponent',
  roles: [],
  lastSignInAt: '2026-07-01T06:05:00Z',
};

function api(overrides: Record<string, (request: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    'GET /me': () => json(me(['admin'], { username: 'chefin', name: 'Clara Chefin' })),
    'GET /users': () => json({ items: [chefin, disponent] }),
    ...overrides,
  });
}

const row = async (name: string) =>
  (await screen.findByRole('rowheader', { name })).closest('tr') as HTMLElement;

describe('Admin-Portal: Benutzer', () => {
  it('listet Benutzer mit Rollen und letzter Anmeldung in Wiener Zeit', async () => {
    api();
    renderApp('/admin/benutzer');

    const clara = within(await row('Clara Chefin'));
    expect(clara.getByRole('checkbox', { name: 'Admin für Clara Chefin' })).toHaveProperty(
      'checked',
      true,
    );
    expect(clara.getByRole('checkbox', { name: 'Dispatcher für Clara Chefin' })).toHaveProperty(
      'checked',
      false,
    );
    expect(clara.getByText('13.12.2026, 20:15')).toBeTruthy();
    // Sommerzeit: 06:05 UTC ist 08:05 in Wien.
    expect(within(await row('disponent')).getByText('01.07.2026, 08:05')).toBeTruthy();
  });

  it('speichert geänderte Rollen in fester Reihenfolge und bestätigt es', async () => {
    const { requests } = api({
      'PUT /users/6f1c2a4e-0000-4000-8000-000000000002/roles': async (request) =>
        json({ ...disponent, roles: (await request.json()).roles }),
    });
    renderApp('/admin/benutzer');
    const dieter = within(await row('disponent'));
    const save = dieter.getByRole('button', { name: 'Speichern' });
    expect(save).toHaveProperty('disabled', true);

    await userEvent.click(dieter.getByRole('checkbox', { name: 'Techniker für disponent' }));
    await userEvent.click(dieter.getByRole('checkbox', { name: 'Dispatcher für disponent' }));
    await userEvent.click(save);

    await waitFor(() => expect(dieter.getByRole('status').textContent).toBe('Gespeichert'));
    const put = requests().find((request) => request.method === 'PUT');
    expect(await put?.json()).toEqual({ roles: ['dispatcher', 'technician'] });
    expect(save).toHaveProperty('disabled', true);
  });

  it('erklärt, warum der letzte Admin die Rolle nicht abgeben kann', async () => {
    api({
      'PUT /users/6f1c2a4e-0000-4000-8000-000000000001/roles': () => problem(409, 'Letzter Admin'),
    });
    renderApp('/admin/benutzer');
    const clara = within(await row('Clara Chefin'));

    await userEvent.click(clara.getByRole('checkbox', { name: 'Admin für Clara Chefin' }));
    await userEvent.click(clara.getByRole('button', { name: 'Speichern' }));

    expect((await clara.findByRole('alert')).textContent).toBe(
      'Der letzte Admin kann die Rolle Admin nicht abgeben.',
    );
  });

  it('meldet andere Fehler beim Speichern ohne technische Details', async () => {
    api({
      'PUT /users/6f1c2a4e-0000-4000-8000-000000000002/roles': () =>
        problem(500, 'Interner Fehler'),
    });
    renderApp('/admin/benutzer');
    const dieter = within(await row('disponent'));

    await userEvent.click(dieter.getByRole('checkbox', { name: 'Buchhaltung für disponent' }));
    await userEvent.click(dieter.getByRole('button', { name: 'Speichern' }));

    expect((await dieter.findByRole('alert')).textContent).toBe(
      'Speichern hat nicht geklappt. Bitte erneut versuchen.',
    );
  });

  it('meldet, wenn die Liste nicht geladen werden kann', async () => {
    api({ 'GET /users': () => problem(503, 'Service Unavailable') });
    renderApp('/admin/benutzer');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Die Benutzer konnten nicht geladen werden.',
    );
  });
});
