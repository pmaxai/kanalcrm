import type { User } from 'oidc-client-ts';
import type { AuthContextProps } from 'react-oidc-context';

const SAME_ORIGIN = 'https://weboberflaeche.invalid';

/** Aktuelle Seite mit Suche und Anker, als Rücksprung nach der Anmeldung. */
export function currentPath(location: Location = window.location): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

/**
 * Rücksprung aus dem Anmeldezustand. Nur Pfade dieser Weboberfläche, nie fremde Adressen;
 * alles andere führt zur Startseite.
 */
export function safeReturnPath(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('returnTo' in state)) return '/';
  const { returnTo } = state;
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/')) return '/';
  const url = new URL(returnTo, SAME_ORIGIN);
  if (url.origin !== SAME_ORIGIN) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Leitet zum Login-Dienst und merkt sich die aktuelle Seite. */
export function startSignIn(auth: Pick<AuthContextProps, 'signinRedirect'>): Promise<void> {
  return auth.signinRedirect({ state: { returnTo: currentPath() } });
}

/** Nach der Anmeldung: Code und State aus der Adresse entfernen, zurück zur gemerkten Seite. */
export function restoreReturnPath(user: User | undefined): void {
  window.history.replaceState(null, '', safeReturnPath(user?.state));
}
