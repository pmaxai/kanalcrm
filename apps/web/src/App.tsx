import { useAuth } from 'react-oidc-context';
import { Link, Route, Routes } from 'react-router';
import { displayName, useMe } from './api/useMe';
import { NotFoundPage } from './pages/NotFoundPage';
import { StartPage } from './pages/StartPage';

/** Rahmen der Weboberfläche für angemeldete Benutzer. */
export function App() {
  const auth = useAuth();
  const me = useMe();
  return (
    <div className="app">
      <header className="app-header">
        <Link className="brand" to="/">
          KanalMax CRM
        </Link>
        <div className="account">
          {me.status === 'ok' && (
            <span>
              Angemeldet als <strong>{displayName(me.me)}</strong>
              {me.me.name?.trim() && <span className="username"> ({me.me.username})</span>}
            </span>
          )}
          <button type="button" onClick={() => void auth.signoutRedirect()}>
            Abmelden
          </button>
        </div>
      </header>
      <main className="app-main">
        {me.status === 'unavailable' && (
          <div className="notice" role="alert">
            <p>
              <strong>Das CRM ist gerade nicht erreichbar.</strong> Bitte in ein paar Minuten erneut
              versuchen.
            </p>
            <button type="button" onClick={me.retry}>
              Erneut versuchen
            </button>
          </div>
        )}
        <Routes>
          <Route path="/" element={<StartPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
    </div>
  );
}
