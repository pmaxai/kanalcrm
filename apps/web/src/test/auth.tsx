import { render } from '@testing-library/react';
import { User } from 'oidc-client-ts';
import type { ReactNode } from 'react';
import { AuthContext, type AuthContextProps } from 'react-oidc-context';
import { vi } from 'vitest';
import { createAuthSettings } from '../auth/settings';

export const TEST_ORIGIN = 'https://crm.test';

/** Erfundener Benutzer mit gültigem Zugriffstoken. */
export function testUser(accessToken = 'test-zugriffstoken'): User {
  const now = Math.floor(Date.now() / 1000);
  return new User({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_at: now + 300,
    profile: {
      iss: `${TEST_ORIGIN}/auth/realms/kanalcrm`,
      sub: 'test-subject',
      aud: 'crm-web',
      iat: now,
      exp: now + 300,
    },
  });
}

/** Anmeldezustand wie von react-oidc-context, mit Attrappen für alle Aktionen. */
export function fakeAuth(overrides: Partial<AuthContextProps> = {}): AuthContextProps {
  return {
    isLoading: false,
    isAuthenticated: false,
    user: null,
    settings: createAuthSettings(TEST_ORIGIN),
    events: {} as AuthContextProps['events'],
    clearStaleState: vi.fn(async () => {}),
    removeUser: vi.fn(async () => {}),
    signinPopup: vi.fn(),
    signinSilent: vi.fn(async () => null),
    signinRedirect: vi.fn(async () => {}),
    signinResourceOwnerCredentials: vi.fn(),
    signoutRedirect: vi.fn(async () => {}),
    signoutPopup: vi.fn(async () => {}),
    signoutSilent: vi.fn(async () => {}),
    querySessionStatus: vi.fn(async () => null),
    revokeTokens: vi.fn(async () => {}),
    startSilentRenew: vi.fn(),
    stopSilentRenew: vi.fn(),
    ...overrides,
  };
}

export function signedIn(overrides: Partial<AuthContextProps> = {}): AuthContextProps {
  return fakeAuth({ isAuthenticated: true, user: testUser(), ...overrides });
}

export function renderWithAuth(ui: ReactNode, auth: AuthContextProps) {
  return render(ui, {
    wrapper: ({ children }) => <AuthContext value={auth}>{children}</AuthContext>,
  });
}
