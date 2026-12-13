import { InMemoryWebStorage, WebStorageStateStore, type UserManagerSettings } from 'oidc-client-ts';

/** Realm und Client im Login-Dienst, siehe infra/images/keycloak/realm-kanalcrm.json. */
export const REALM = 'kanalcrm';
export const CLIENT_ID = 'crm-web';

/**
 * Anmeldung über den Login-Dienst (ADR 0013).
 *
 * Login-Dienst, Weboberfläche und API liegen unter derselben Adresse. Darum braucht es weder CORS
 * noch Cookies einer fremden Seite.
 */
export function createAuthSettings(
  origin: string,
  redirectStorage: Storage = window.sessionStorage,
): UserManagerSettings {
  return {
    authority: `${origin}/auth/realms/${REALM}`,
    client_id: CLIENT_ID,
    redirect_uri: `${origin}/`,
    post_logout_redirect_uri: `${origin}/`,
    // Authorization Code mit PKCE (S256); oidc-client-ts erzeugt den Prüfwert selbst.
    response_type: 'code',
    scope: 'openid profile email',
    // Tokens nur im Arbeitsspeicher, nie in localStorage oder sessionStorage. Nach dem Neuladen
    // holt die Weiterleitung neue Tokens, ohne Rückfrage, solange die Sitzung im Login-Dienst läuft.
    userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
    // Nur während der Weiterleitung: PKCE-Prüfwert und Rücksprung, je Tab, danach gelöscht.
    stateStore: new WebStorageStateStore({ store: redirectStorage }),
    // Eine Minute vor Ablauf holt der Refresh-Token ein neues Zugriffstoken.
    automaticSilentRenew: true,
    monitorSession: false,
    // Wer angemeldet ist, sagt die API unter /api/me.
    loadUserInfo: false,
  };
}
