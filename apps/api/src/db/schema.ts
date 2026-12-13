import type { ColumnType, Generated } from 'kysely';

/** Append-only log of every change to jobs, invoices and documents (CLAUDE.md, rule 11). */
export interface AuditLogTable {
  /** bigint identity; pg returns int8 as string */
  id: Generated<string>;
  occurred_at: ColumnType<Date, Date | undefined, never>;
  /** Subject of the acting user in the login service */
  actor_subject: string;
  action: string;
  entity_type: string;
  entity_id: string;
  /** jsonb, inserted as JSON string */
  changes: ColumnType<unknown, string, never>;
}

export interface Database {
  audit_log: AuditLogTable;
}
