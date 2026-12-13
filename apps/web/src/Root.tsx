import type { UserManager } from 'oidc-client-ts';
import { AuthProvider } from 'react-oidc-context';
import { BrowserRouter } from 'react-router';
import { ApiProvider } from './api/ApiProvider';
import { App } from './App';
import { RequireAuth } from './auth/RequireAuth';
import { restoreReturnPath } from './auth/session';

/** Anmeldung, API-Zugriff und Oberfläche, von außen nach innen. */
export function Root({ userManager }: { userManager: UserManager }) {
  return (
    <AuthProvider userManager={userManager} onSigninCallback={restoreReturnPath}>
      <RequireAuth>
        {/* Erst nach der Anmeldung: Der Router liest dann schon die gemerkte Seite. */}
        <BrowserRouter>
          <ApiProvider>
            <App />
          </ApiProvider>
        </BrowserRouter>
      </RequireAuth>
    </AuthProvider>
  );
}
