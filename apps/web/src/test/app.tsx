import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuthContextProps } from 'react-oidc-context';
import { BrowserRouter } from 'react-router';
import { ApiProvider } from '../api/ApiProvider';
import { App } from '../App';
import type { Role } from '../roles';
import { renderWithAuth, signedIn } from './auth';
import { json, mockFetch } from './fetch';

type Handler = (request: Request) => Response | Promise<Response>;

/** Invented office worker. */
export function me(roles: Role[] = ['dispatcher'], overrides: Record<string, unknown> = {}) {
  return {
    subject: 'test-subject',
    username: 'erika',
    name: 'Erika Musterfrau',
    email: 'erika@example.test',
    roles,
    ...overrides,
  };
}

/**
 * Fake API: "METHOD /path" → answer. Paths without /api prefix and without query string.
 * Unknown requests answer 404, so a test sees requests it did not expect.
 */
export function fakeApi(routes: Record<string, Handler>) {
  return mockFetch((request) => {
    const url = new URL(request.url);
    const key = `${request.method} ${url.pathname.replace(/^\/api/, '')}`;
    const handler = routes[key];
    return handler
      ? handler(request)
      : json({ type: 'about:blank', title: 'Nicht gefunden', status: 404 }, 404);
  });
}

/** Renders the whole interface like Root does, with a fake sign-in and without retries. */
export function renderApp(path = '/', auth: AuthContextProps = signedIn()) {
  window.history.pushState(null, '', path);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  renderWithAuth(
    <BrowserRouter>
      <ApiProvider>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </ApiProvider>
    </BrowserRouter>,
    auth,
  );
  return auth;
}
