import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { Database } from './db/schema.js';

type TechnicianRef = components['schemas']['TechnicianRef'];
type Db = Kysely<Database> | Transaction<Database>;

export const technicianRef = (user: { id: string; name: string | null; username: string }) => ({
  id: user.id,
  displayName: user.name?.trim() || user.username,
});

/** Users with the role technician among the given ids, by id. */
export async function loadTechnicians(db: Db, ids: string[]): Promise<Map<string, TechnicianRef>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('app_user')
    .select(['id', 'name', 'username'])
    .where('id', 'in', ids)
    .where((eb) => eb(eb.val('technician'), '=', eb.fn.any('roles')))
    .execute();
  return new Map(rows.map((row) => [row.id, technicianRef(row)]));
}

/** Field errors for ids that are no technicians. */
export function notTechnicians(
  ids: string[],
  found: Map<string, TechnicianRef>,
  field: string,
): { pointer: string; detail: string }[] {
  return ids
    .map((id, index) => ({ id, index }))
    .filter(({ id }) => !found.has(id))
    .map(({ index }) => ({
      pointer: `/${field}/${index}`,
      detail: 'Nur Benutzer mit der Rolle Techniker können eingeplant werden.',
    }));
}
