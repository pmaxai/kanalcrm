import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { UserManager } from 'oidc-client-ts';
import { useState } from 'react';
import { AuthProvider } from 'react-oidc-context';
import { BrowserRouter } from 'react-router';
import { ApiProvider } from './api/ApiProvider';
import { createQueryClient } from './api/queries';
import { App } from './App';
import { RequireAuth } from './auth/RequireAuth';
import { restoreReturnPath } from './auth/session';

/** Anmeldung, API-Zugriff und Oberfläche, von außen nach innen. */
export function Root({ userManager }: { userManager: UserManager }) {
  const [queryClient] = useState<QueryClient>(createQueryClient);
  return (
    <AuthProvider userManager={userManager} onSigninCallback={restoreReturnPath}>
      <RequireAuth>
        {/* Erst nach der Anmeldung: Der Router liest dann schon die gemerkte Seite. */}
        <BrowserRouter>
          <ApiProvider>
            <QueryClientProvider client={queryClient}>
              <App />
            </QueryClientProvider>
          </ApiProvider>
        </BrowserRouter>
      </RequireAuth>
    </AuthProvider>
  );
}
