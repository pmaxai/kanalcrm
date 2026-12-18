import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, me, renderApp } from './test/app';
import { signedIn, testUser } from './test/auth';
import { json, problem } from './test/fetch';

describe('Weboberfläche', () => {
  it('zeigt den angemeldeten Benutzer laut API', async () => {
    const { requests } = fakeApi({ 'GET /me': () => json(me()) });
    renderApp('/', signedIn({ user: testUser('token-von-erika') }));

    expect(await screen.findByText('Erika Musterfrau')).toBeTruthy();
    expect(screen.getByText('(erika)')).toBeTruthy();
    expect(screen.getByRole('banner').textContent).toContain('Angemeldet als Erika Musterfrau');
    const [request] = requests();
    expect(request?.url).toBe('https://crm.test/api/me');
    expect(request?.headers.get('Authorization')).toBe('Bearer token-von-erika');
  });

  it('zeigt den Benutzernamen, wenn kein Name hinterlegt ist', async () => {
    fakeApi({ 'GET /me': () => json(me(['dispatcher'], { name: undefined })) });
    renderApp();

    expect(await screen.findByText('erika')).toBeTruthy();
    expect(screen.queryByText('(erika)')).toBeNull();
  });

  it('zeigt die Startseite unter /', async () => {
    fakeApi({ 'GET /me': () => json(me()) });
    renderApp();

    expect(await screen.findByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeTruthy();
  });

  it('weist ein Konto ohne Rolle an den Admin', async () => {
    fakeApi({ 'GET /me': () => json(me([])) });
    renderApp();

    expect((await screen.findByRole('status')).textContent).toBe(
      'Diesem Konto ist noch keine Rolle zugewiesen. Bitte beim Admin melden.',
    );
    expect(screen.queryByRole('link', { name: 'Benutzer' })).toBeNull();
  });

  it('zeigt Admins den Bereich „Benutzer“', async () => {
    fakeApi({ 'GET /me': () => json(me(['admin'])) });
    renderApp();
    expect(await screen.findByRole('link', { name: 'Benutzer' })).toBeTruthy();
  });

  it('blendet „Benutzer“ ohne Rolle Admin aus und sperrt die Seite', async () => {
    const { requests } = fakeApi({ 'GET /me': () => json(me(['dispatcher', 'accounting'])) });
    renderApp('/admin/benutzer');

    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Benutzer' })).toBeNull();
    // Keine Benutzerliste; den Jahresumsatz für die Warnung lädt die Buchhaltung immer, den Funk
    // die Disposition.
    expect(requests().map((request) => new URL(request.url).pathname)).toEqual([
      '/api/me',
      '/api/radio',
      '/api/small-business-limits',
    ]);
  });

  it('zeigt für unbekannte Seiten einen Hinweis mit Weg zur Startseite', async () => {
    fakeApi({ 'GET /me': () => json(me()) });
    renderApp('/gibt-es-nicht');

    expect(await screen.findByRole('heading', { name: 'Diese Seite gibt es nicht' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zur Startseite' }).getAttribute('href')).toBe('/');
  });

  it('wechselt die Seite ohne Neuladen und ohne neue Anmeldung', async () => {
    const { requests } = fakeApi({ 'GET /me': () => json(me()) });
    const auth = renderApp('/gibt-es-nicht');

    await userEvent.click(await screen.findByRole('link', { name: 'Zur Startseite' }));

    expect(screen.getByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeTruthy();
    expect(window.location.pathname).toBe('/');
    // Nur die Anmeldung, nichts neu geladen; den Funk lädt die Leiste der Disposition einmal.
    expect(requests().filter((request) => !request.url.endsWith('/radio'))).toHaveLength(1);
    expect(auth.signinRedirect).not.toHaveBeenCalled();
  });

  it('meldet eine gestörte API verständlich und versucht es auf Wunsch erneut', async () => {
    let available = false;
    fakeApi({
      'GET /me': () => (available ? json(me()) : problem(503, 'Service Unavailable')),
    });
    renderApp();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Das CRM ist gerade nicht erreichbar.');
    expect(alert.textContent).not.toMatch(/503|Service Unavailable/);

    available = true;
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText('Erika Musterfrau')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('meldet bei einer nicht erreichbaren API dasselbe', async () => {
    fakeApi({ 'GET /me': () => Promise.reject(new TypeError('Failed to fetch')) });
    renderApp();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Das CRM ist gerade nicht erreichbar.',
    );
  });

  it('startet eine neue Anmeldung, wenn die API das Token ablehnt', async () => {
    fakeApi({ 'GET /me': () => problem(401, 'Nicht angemeldet') });
    const auth = renderApp('/kunden');

    await waitFor(() =>
      expect(auth.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: '/kunden' } }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('meldet über „Abmelden“ auch beim Login-Dienst ab', async () => {
    fakeApi({ 'GET /me': () => json(me()) });
    const auth = renderApp();

    await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }));

    expect(auth.signoutRedirect).toHaveBeenCalledTimes(1);
  });
});
