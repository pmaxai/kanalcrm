import { useEffect, useState } from 'react';
import { ApiError } from '../api/errors';
import { useSetUserRoles, useUsers, type User } from '../api/queries';
import { displayName, formatDateTime } from '../format';
import { ROLES, ROLE_LABELS, withRole, type Role } from '../roles';

/** Admin-Portal: Rollen der Benutzer. Konten selbst verwaltet der Login-Dienst. */
export function UsersPage() {
  const users = useUsers();

  return (
    <section>
      <h1>Benutzer</h1>
      <p className="lead">
        Rollen legen fest, was jemand im CRM sieht und darf. Konten, Passwörter und Zwei-Faktor
        verwaltet der Login-Dienst; wer sich einmal angemeldet hat, erscheint hier.
      </p>
      {users.isPending && <p role="status">Benutzer werden geladen …</p>}
      {users.isError && (
        <p role="alert" className="notice">
          Die Benutzer konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {users.data && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Benutzername</th>
              {ROLES.map((role) => (
                <th key={role} scope="col" className="center">
                  {ROLE_LABELS[role]}
                </th>
              ))}
              <th scope="col">Zuletzt angemeldet</th>
              <th scope="col">
                <span className="visually-hidden">Aktion</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.data.items.map((user) => (
              <UserRow key={user.id} user={user} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function errorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    return 'Der letzte Admin kann die Rolle Admin nicht abgeben.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

function UserRow({ user }: { user: User }) {
  const [roles, setRoles] = useState<Role[]>(user.roles);
  const save = useSetUserRoles();
  const name = displayName(user);
  const changed = roles.join() !== user.roles.join();

  // Neuer Stand vom Server, z. B. nach dem Speichern.
  useEffect(() => setRoles(user.roles), [user.roles]);

  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{user.username}</td>
      {ROLES.map((role) => (
        <td key={role} className="center">
          <input
            type="checkbox"
            aria-label={`${ROLE_LABELS[role]} für ${name}`}
            checked={roles.includes(role)}
            onChange={(event) => {
              save.reset();
              setRoles(withRole(roles, role, event.target.checked));
            }}
          />
        </td>
      ))}
      <td>{formatDateTime(user.lastSignInAt)}</td>
      <td>
        <div className="row-actions">
          <button
            type="button"
            disabled={!changed || save.isPending}
            onClick={() => save.mutate({ userId: user.id, roles })}
          >
            Speichern
          </button>
          <span role="status">{save.isSuccess && !changed ? 'Gespeichert' : ''}</span>
          {save.isError && (
            <span role="alert" className="error-text">
              {errorText(save.error)}
            </span>
          )}
        </div>
      </td>
    </tr>
  );
}
