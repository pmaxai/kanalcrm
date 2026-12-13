import type { Role } from '../roles';

export function StartPage({ roles }: { roles: readonly Role[] }) {
  return (
    <section>
      <h1>Willkommen im KanalMax CRM</h1>
      {roles.length === 0 ? (
        <p className="notice" role="status">
          Diesem Konto ist noch keine Rolle zugewiesen. Bitte beim Admin melden.
        </p>
      ) : (
        <p>
          Aufträge und Disposition folgen als Nächstes. Kunden und Objekte stehen oben in der
          Leiste.
        </p>
      )}
    </section>
  );
}
