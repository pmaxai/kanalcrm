import type { Kysely, Transaction } from 'kysely';
import type { Database } from './db/schema.js';

/** Actor for changes the CRM makes on its own, e.g. granting the first admin. */
export const SYSTEM_ACTOR = 'system';

export interface AuditEntry {
  /** Subject of the acting user in the login service, or SYSTEM_ACTOR */
  actorSubject: string;
  /** What happened, e.g. "user.roles_changed" */
  action: string;
  entityType: string;
  entityId: string;
  /** Content of the change; never tokens or passwords */
  changes: Record<string, unknown>;
}

/** Writes one entry to the append-only audit log (CLAUDE.md, rule 11). Call inside the same transaction as the change. */
export async function writeAudit(
  db: Kysely<Database> | Transaction<Database>,
  entry: AuditEntry,
): Promise<void> {
  await db
    .insertInto('audit_log')
    .values({
      actor_subject: entry.actorSubject,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      changes: JSON.stringify(entry.changes),
    })
    .execute();
}
