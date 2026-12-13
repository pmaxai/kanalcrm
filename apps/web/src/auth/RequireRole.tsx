import type { ReactNode } from 'react';
import { hasRole, type Role } from '../roles';

interface RequireRoleProps {
  roles: readonly Role[];
  allowed: Role[];
  children: ReactNode;
}

/** Hides a page without the matching role. Only for display; the server refuses the data anyway. */
export function RequireRole({ roles, allowed, children }: RequireRoleProps) {
  if (hasRole(roles, ...allowed)) return <>{children}</>;
  return (
    <section>
      <h1>Kein Zugriff</h1>
      <p>Für diesen Bereich fehlt die passende Rolle. Bitte beim Admin melden.</p>
    </section>
  );
}
