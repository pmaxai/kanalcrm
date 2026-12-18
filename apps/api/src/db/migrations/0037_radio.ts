import { sql, type Kysely } from 'kysely';

/**
 * Funk (issue #115, ADR 0027): which devices have the radio switched on and get woken by Apple's
 * Push-to-Talk. Only the current state; no history, no recordings (PO, 18.12.2026).
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('radio_listener')
    .addColumn('push_token', 'text', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('channel_id', 'text', (col) => col.notNull())
    .addColumn('joined_at', 'timestamptz', (col) => col.notNull())
    .addCheckConstraint('radio_listener_channel', sql`channel_id in ('central')`)
    .execute();
  await db.schema
    .createIndex('radio_listener_channel_user')
    .on('radio_listener')
    .columns(['channel_id', 'user_id'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('radio_listener').execute();
}
