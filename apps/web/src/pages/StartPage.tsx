import { SmallBusinessCard } from '../components/SmallBusinessLimits';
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
        <p>Die Bereiche stehen oben in der Leiste.</p>
      )}
      <SmallBusinessCard roles={roles} />
    </section>
  );
}
