import type { Kysely } from 'kysely';

/**
 * A key per device for the radio (issue #116, ADR 0028): a locked iPhone fetches access to the
 * channel and wakes the others with it, without the sign-in. Only its SHA-256 is kept.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('radio_listener')
    .addColumn('key_sha256', 'text', (col) => col.unique())
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('radio_listener').dropColumn('key_sha256').execute();
}
