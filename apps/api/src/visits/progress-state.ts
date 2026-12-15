import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { Database } from '../db/schema.js';
import { technicianRef } from '../technicians.js';

type VisitProgress = components['schemas']['VisitProgress'];
export type Step = components['schemas']['VisitProgressStepName'];

/** The steps in their only allowed order. */
export const STEPS: readonly Step[] = ['en_route', 'on_site', 'completed'];
const KEYS = { en_route: 'enRoute', on_site: 'onSite', completed: 'completed' } as const;

type Db = Kysely<Database> | Transaction<Database>;

/** Status reports of the given visits, keyed by visit. */
export async function loadProgress(
  db: Db,
  visitIds: string[],
): Promise<Map<string, VisitProgress>> {
  const result = new Map<string, VisitProgress>();
  for (const id of visitIds) result.set(id, { state: 'not_started' });
  if (visitIds.length === 0) return result;
  const rows = await db
    .selectFrom('visit_progress as p')
    .innerJoin('app_user as u', 'u.id', 'p.reported_by')
    .select(['p.visit_id', 'p.step', 'p.occurred_at', 'u.id', 'u.name', 'u.username'])
    .where('p.visit_id', 'in', visitIds)
    .execute();
  for (const row of rows) {
    const progress = result.get(row.visit_id);
    if (!progress) continue;
    progress[KEYS[row.step]] = {
      at: row.occurred_at.toISOString(),
      reportedBy: technicianRef(row),
    };
    if (STEPS.indexOf(row.step) > STEPS.indexOf(progress.state as Step)) progress.state = row.step;
  }
  return result;
}
