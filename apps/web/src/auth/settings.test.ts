import { OidcClient, UserManager } from 'oidc-client-ts';
import { describe, expect, it, vi } from 'vitest';
import { TEST_ORIGIN, testUser } from '../test/auth';
import { json, mockFetch } from '../test/fetch';
import { createAuthSettings } from './settings';

const realm = `${TEST_ORIGIN}/auth/realms/kanalcrm`;
const metadata = {
  issuer: realm,
  authorization_endpoint: `${realm}/protocol/openid-connect/auth`,
  token_endpoint: `${realm}/protocol/openid-connect/token`,
  end_session_endpoint: `${realm}/protocol/openid-connect/logout`,
};

/** Einstellungen der Weboberfläche, nur ohne Abruf der Metadaten beim Login-Dienst. */
function settings() {
  return { ...createAuthSettings(TEST_ORIGIN), metadata };
}

describe('Anmeldeeinstellungen', () => {
  it('nutzen Login-Dienst, Client und Rücksprung unter derselben Adresse', () => {
    const { authority, client_id, redirect_uri, post_logout_redirect_uri } =
      createAuthSettings(TEST_ORIGIN);
    expect({ authority, client_id, redirect_uri, post_logout_redirect_uri }).toEqual({
      authority: 'https://crm.test/auth/realms/kanalcrm',
      client_id: 'crm-web',
      redirect_uri: 'https://crm.test/',
      post_logout_redirect_uri: 'https://crm.test/',
    });
  });

  it('fordern einen Authorization Code mit PKCE an', async () => {
    const request = await new OidcClient(settings()).createSigninRequest({
      request_type: 'si:r',
      state: { returnTo: '/' },
    });
    const url = new URL(request.url);
    expect(`${url.origin}${url.pathname}`).toBe(metadata.authorization_endpoint);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'crm-web',
      redirect_uri: 'https://crm.test/',
      scope: 'openid profile email',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
  });

  it('merken sich den PKCE-Prüfwert nur für diesen Tab, nicht dauerhaft', async () => {
    await new OidcClient(settings()).createSigninRequest({ request_type: 'si:r' });
    expect(window.sessionStorage.length).toBe(1);
    expect(window.localStorage.length).toBe(0);
  });

  it('halten Tokens nur im Arbeitsspeicher', async () => {
    const userManager = new UserManager(settings());
    await userManager.storeUser(testUser('geheimes-token'));

    expect((await userManager.getUser())?.access_token).toBe('geheimes-token');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    // Wie nach dem Neuladen der Seite: Das Token ist weg.
    expect(await new UserManager(settings()).getUser()).toBeNull();

    await userManager.removeUser();
  });

  it('erneuern das Zugriffstoken vor Ablauf mit dem Refresh-Token', async () => {
    const { requests } = mockFetch(() =>
      json({
        access_token: 'neues-token',
        token_type: 'Bearer',
        expires_in: 300,
        refresh_token: 'neuer-refresh-token',
      }),
    );
    const userManager = new UserManager(settings());
    const user = testUser('altes-token');
    user.refresh_token = 'alter-refresh-token';
    user.expires_in = 30;
    await userManager.storeUser(user);
    await userManager.getUser();

    await vi.waitFor(
      async () => expect((await userManager.getUser())?.access_token).toBe('neues-token'),
      { timeout: 5_000, interval: 100 },
    );
    const [request] = requests();
    expect(request?.url).toBe(metadata.token_endpoint);
    const body = new URLSearchParams(await request?.text());
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('alter-refresh-token');
    expect(body.get('client_id')).toBe('crm-web');

    await userManager.removeUser();
    userManager.stopSilentRenew();
  });
});
