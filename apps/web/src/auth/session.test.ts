import { User } from 'oidc-client-ts';
import { describe, expect, it, vi } from 'vitest';
import { testUser } from '../test/auth';
import { currentPath, restoreReturnPath, safeReturnPath, startSignIn } from './session';

describe('Rücksprung nach der Anmeldung', () => {
  it('führt zur gemerkten Seite mit Suche und Anker', () => {
    expect(safeReturnPath({ returnTo: '/kunden?ansicht=liste#oben' })).toBe(
      '/kunden?ansicht=liste#oben',
    );
  });

  it.each([
    ['ohne Zustand', undefined],
    ['leerer Zustand', {}],
    ['kein Text', { returnTo: 42 }],
    ['fremde Adresse', { returnTo: 'https://fremd.example/' }],
    ['Adresse ohne Schema', { returnTo: '//fremd.example/pfad' }],
    ['Backslash', { returnTo: '/\\fremd.example' }],
    ['Tabulator', { returnTo: '/\t/fremd.example' }],
    ['relativer Pfad', { returnTo: 'kunden' }],
  ])('führt bei %s zur Startseite', (_, state) => {
    expect(safeReturnPath(state)).toBe('/');
  });

  it('merkt sich beim Weiterleiten die aktuelle Seite', async () => {
    window.history.pushState(null, '', '/kunden?ansicht=liste#oben');
    const signinRedirect = vi.fn(async () => {});

    await startSignIn({ signinRedirect });

    expect(currentPath()).toBe('/kunden?ansicht=liste#oben');
    expect(signinRedirect).toHaveBeenCalledWith({
      state: { returnTo: '/kunden?ansicht=liste#oben' },
    });
  });

  it('entfernt Code und State aus der Adresse und kehrt zur gemerkten Seite zurück', () => {
    window.history.pushState(null, '', '/?code=abc&state=xyz&session_state=s');
    const { access_token, token_type, profile } = testUser();
    const user = new User({
      access_token,
      token_type,
      profile,
      userState: { returnTo: '/auftraege?status=offen' },
    });

    restoreReturnPath(user);

    expect(currentPath()).toBe('/auftraege?status=offen');
  });
});
