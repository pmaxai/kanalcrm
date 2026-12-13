import { useEffect, useRef, type ReactNode } from 'react';
import { hasAuthParams, useAuth } from 'react-oidc-context';
import { StatusMessage } from '../components/StatusMessage';
import { startSignIn } from './session';

/**
 * Zeigt den Inhalt nur angemeldet. Sonst leitet es einmal zum Login-Dienst weiter; schlägt das
 * fehl, gibt es eine verständliche Meldung statt einer Schleife.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const attempted = useRef(false);
  const shouldSignIn =
    !auth.isLoading &&
    !auth.isAuthenticated &&
    !auth.activeNavigator &&
    !auth.error &&
    !hasAuthParams();

  useEffect(() => {
    if (auth.isAuthenticated) {
      attempted.current = false;
    } else if (shouldSignIn && !attempted.current) {
      attempted.current = true;
      void startSignIn(auth);
    }
  }, [auth, shouldSignIn]);

  // Auch wenn das Erneuern im Hintergrund scheitert: Solange das Token gilt, wird weitergearbeitet.
  if (auth.isAuthenticated) return <>{children}</>;

  if (auth.error) {
    return (
      <StatusMessage title="Die Anmeldung hat nicht geklappt." role="alert">
        <p>
          Bitte erneut anmelden. Klappt es weiterhin nicht, ist der Login-Dienst vielleicht gerade
          nicht erreichbar.
        </p>
        <button type="button" onClick={() => void startSignIn(auth)}>
          Erneut anmelden
        </button>
      </StatusMessage>
    );
  }

  return (
    <StatusMessage
      title={auth.activeNavigator === 'signoutRedirect' ? 'Abmeldung läuft …' : 'Anmeldung läuft …'}
    />
  );
}
