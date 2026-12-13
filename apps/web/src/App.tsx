import { useAuth } from 'react-oidc-context';
import { Link, NavLink, Route, Routes } from 'react-router';
import { isUnauthorized } from './api/errors';
import { useMe } from './api/queries';
import { RequireRole } from './auth/RequireRole';
import { displayName } from './format';
import { NotFoundPage } from './pages/NotFoundPage';
import { StartPage } from './pages/StartPage';
import { UsersPage } from './pages/UsersPage';
import { hasRole } from './roles';

/** Rahmen der Weboberfläche für angemeldete Benutzer. Bereiche erscheinen nur mit passender Rolle. */
export function App() {
  const auth = useAuth();
  const me = useMe();
  const roles = me.data?.roles ?? [];

  return (
    <div className="app">
      <header className="app-header">
        <Link className="brand" to="/">
          KanalMax CRM
        </Link>
        {me.data && (
          <nav className="app-nav" aria-label="Bereiche">
            {hasRole(roles, 'admin') && <NavLink to="/admin/benutzer">Benutzer</NavLink>}
          </nav>
        )}
        <div className="account">
          {me.data && (
            <span>
              Angemeldet als <strong>{displayName(me.data)}</strong>
              {me.data.name?.trim() && <span className="username"> ({me.data.username})</span>}
            </span>
          )}
          <button type="button" onClick={() => void auth.signoutRedirect()}>
            Abmelden
          </button>
        </div>
      </header>
      <main className="app-main">
        {me.isError && !isUnauthorized(me.error) && (
          <div className="notice" role="alert">
            <p>
              <strong>Das CRM ist gerade nicht erreichbar.</strong> Bitte in ein paar Minuten erneut
              versuchen.
            </p>
            <button type="button" onClick={() => void me.refetch()}>
              Erneut versuchen
            </button>
          </div>
        )}
        {me.data && (
          <Routes>
            <Route path="/" element={<StartPage roles={roles} />} />
            <Route
              path="/admin/benutzer"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <UsersPage />
                </RequireRole>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        )}
      </main>
    </div>
  );
}
