import { sql, type Kysely } from 'kysely';

/**
 * Status reports of the technicians per visit: en route, on site, completed. One row per step,
 * with the time on the device (reports sent later after a dead spot keep their real time) and
 * who reported it.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('visit_progress')
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('step', 'text', (col) => col.notNull())
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull())
    .addColumn('reported_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('received_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('visit_progress_pkey', ['visit_id', 'step'])
    .addCheckConstraint('visit_progress_step', sql`step in ('en_route', 'on_site', 'completed')`)
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('visit_progress').execute();
}
