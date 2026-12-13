import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from './api/ApiProvider';
import { App } from './App';
import { renderWithAuth, signedIn, testUser } from './test/auth';
import { json, mockFetch, problem } from './test/fetch';

const erika = {
  subject: 'test-subject',
  username: 'erika',
  name: 'Erika Musterfrau',
  email: 'erika@example.test',
};

function renderApp(auth = signedIn()) {
  renderWithAuth(
    <BrowserRouter>
      <ApiProvider>
        <App />
      </ApiProvider>
    </BrowserRouter>,
    auth,
  );
  return auth;
}

describe('Weboberfläche', () => {
  it('zeigt den angemeldeten Benutzer laut API', async () => {
    const { requests } = mockFetch(() => json(erika));
    renderApp(signedIn({ user: testUser('token-von-erika') }));

    expect(await screen.findByText('Erika Musterfrau')).toBeTruthy();
    expect(screen.getByText('(erika)')).toBeTruthy();
    expect(screen.getByRole('banner').textContent).toContain('Angemeldet als Erika Musterfrau');
    const [request] = requests();
    expect(request?.url).toBe('https://crm.test/api/me');
    expect(request?.headers.get('Authorization')).toBe('Bearer token-von-erika');
  });

  it('zeigt den Benutzernamen, wenn kein Name hinterlegt ist', async () => {
    mockFetch(() => json({ subject: 'test-subject', username: 'erika' }));
    renderApp();

    expect(await screen.findByText('erika')).toBeTruthy();
    expect(screen.queryByText('(erika)')).toBeNull();
  });

  it('zeigt die Startseite unter /', () => {
    mockFetch(() => json(erika));
    renderApp();

    expect(screen.getByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeTruthy();
  });

  it('zeigt für unbekannte Seiten einen Hinweis mit Weg zur Startseite', () => {
    window.history.pushState(null, '', '/gibt-es-nicht');
    mockFetch(() => json(erika));
    renderApp();

    expect(screen.getByRole('heading', { name: 'Diese Seite gibt es nicht' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zur Startseite' }).getAttribute('href')).toBe('/');
  });

  it('wechselt die Seite ohne Neuladen und ohne neue Anmeldung', async () => {
    window.history.pushState(null, '', '/gibt-es-nicht');
    const { requests } = mockFetch(() => json(erika));
    const auth = renderApp();
    await screen.findByText('Erika Musterfrau');

    await userEvent.click(screen.getByRole('link', { name: 'Zur Startseite' }));

    expect(screen.getByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeTruthy();
    expect(window.location.pathname).toBe('/');
    expect(requests()).toHaveLength(1);
    expect(auth.signinRedirect).not.toHaveBeenCalled();
  });

  it('meldet eine gestörte API verständlich und versucht es auf Wunsch erneut', async () => {
    let available = false;
    mockFetch(() => (available ? json(erika) : problem(503, 'Service Unavailable')));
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
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    renderApp();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Das CRM ist gerade nicht erreichbar.',
    );
  });

  it('startet eine neue Anmeldung, wenn die API das Token ablehnt', async () => {
    window.history.pushState(null, '', '/kunden');
    mockFetch(() => problem(401, 'Nicht angemeldet'));
    const auth = renderApp();

    await waitFor(() =>
      expect(auth.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: '/kunden' } }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('meldet über „Abmelden“ auch beim Login-Dienst ab', async () => {
    mockFetch(() => json(erika));
    const auth = renderApp();

    await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }));

    expect(auth.signoutRedirect).toHaveBeenCalledTimes(1);
  });
});
