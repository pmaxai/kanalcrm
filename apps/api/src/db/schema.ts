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

/** A person who signed in at least once. Roles live in the CRM, accounts in the login service. */
export interface AppUserTable {
  id: Generated<string>;
  /** Subject in the login service, stable across renames */
  subject: string;
  username: string;
  name: string | null;
  email: string | null;
  /** Subset of ROLES, stored in their canonical order */
  roles: ColumnType<string[], string[] | undefined, string[]>;
  created_at: ColumnType<Date, Date | undefined, never>;
  last_sign_in_at: ColumnType<Date, Date | undefined, Date>;
}

export interface Database {
  audit_log: AuditLogTable;
  app_user: AppUserTable;
}
