import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeAuth, renderWithAuth, signedIn } from '../test/auth';
import { RequireAuth } from './RequireAuth';

const geschuetzt = <p>Geschützter Inhalt</p>;

describe('Anmeldepflicht', () => {
  it('zeigt angemeldet den Inhalt', () => {
    const auth = signedIn();
    renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);

    expect(screen.getByText('Geschützter Inhalt')).toBeTruthy();
    expect(auth.signinRedirect).not.toHaveBeenCalled();
  });

  it('leitet ohne Anmeldung einmal zum Login-Dienst und merkt sich die Seite', () => {
    window.history.pushState(null, '', '/kunden?ansicht=liste#oben');
    const auth = fakeAuth();
    const { rerender } = renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);
    rerender(<RequireAuth>{geschuetzt}</RequireAuth>);

    expect(screen.queryByText('Geschützter Inhalt')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Anmeldung läuft');
    expect(auth.signinRedirect).toHaveBeenCalledTimes(1);
    expect(auth.signinRedirect).toHaveBeenCalledWith({
      state: { returnTo: '/kunden?ansicht=liste#oben' },
    });
  });

  it('wartet, solange der Anmeldezustand geladen wird', () => {
    const auth = fakeAuth({ isLoading: true });
    renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);

    expect(screen.getByRole('status').textContent).toContain('Anmeldung läuft');
    expect(auth.signinRedirect).not.toHaveBeenCalled();
  });

  it('leitet nicht weiter, solange die Antwort des Login-Dienstes in der Adresse steht', () => {
    window.history.pushState(null, '', '/?code=abc&state=xyz');
    const auth = fakeAuth();
    renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);

    expect(auth.signinRedirect).not.toHaveBeenCalled();
  });

  it('zeigt bei einem Fehler eine Meldung ohne technische Details und meldet auf Wunsch neu an', async () => {
    const auth = fakeAuth({
      error: Object.assign(new Error('Failed to fetch'), {
        source: 'signinRedirect' as const,
        args: undefined,
      }),
    });
    renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Die Anmeldung hat nicht geklappt.');
    expect(alert.textContent).not.toContain('Failed to fetch');
    expect(auth.signinRedirect).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Erneut anmelden' }));
    expect(auth.signinRedirect).toHaveBeenCalledTimes(1);
  });

  it('arbeitet weiter, wenn nur das Erneuern im Hintergrund scheitert', () => {
    const auth = signedIn({
      error: Object.assign(new Error('Refresh fehlgeschlagen'), { source: 'renewSilent' as const }),
    });
    renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);

    expect(screen.getByText('Geschützter Inhalt')).toBeTruthy();
  });

  it('zeigt beim Abmelden einen Hinweis', () => {
    const auth = fakeAuth({ isLoading: true, activeNavigator: 'signoutRedirect' });
    renderWithAuth(<RequireAuth>{geschuetzt}</RequireAuth>, auth);

    expect(screen.getByRole('status').textContent).toContain('Abmeldung läuft');
  });
});
