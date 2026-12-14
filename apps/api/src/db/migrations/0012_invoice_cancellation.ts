import type { Kysely } from 'kysely';

/** Reason of a cancellation, printed on the cancellation invoice; immutable like everything else. */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('invoice').addColumn('cancellation_reason', 'text').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('invoice').dropColumn('cancellation_reason').execute();
}
