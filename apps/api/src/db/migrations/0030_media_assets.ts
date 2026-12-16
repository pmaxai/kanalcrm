import { sql, type Kysely } from 'kysely';

/**
 * Photos of a visit (issue #98). The app registers a photo with the SHA-256 of the original it took
 * and then uploads the file; the server checks the checksum, keeps the original unchanged in the
 * media directory and sets its own timestamp (`received_at`). Removing keeps the row and the file
 * for evidence, with reason.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('media_asset')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('phase', 'text', (col) => col.notNull())
    .addColumn('sha256', 'text', (col) => col.notNull())
    .addColumn('content_type', 'text', (col) => col.notNull())
    .addColumn('size_bytes', 'integer', (col) => col.notNull())
    .addColumn('captured_at', 'timestamptz', (col) => col.notNull())
    .addColumn('captured_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('device', 'text', (col) => col.notNull())
    .addColumn('received_at', 'timestamptz')
    .addColumn('removed_at', 'timestamptz')
    .addColumn('removed_by', 'uuid', (col) => col.references('app_user.id'))
    .addColumn('removal_reason', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('media_asset_kind', sql`kind in ('photo')`)
    .addCheckConstraint('media_asset_phase', sql`phase in ('before', 'after')`)
    .addCheckConstraint('media_asset_sha256', sql`sha256 ~ '^[0-9a-f]{64}$'`)
    .execute();
  await db.schema
    .createIndex('media_asset_visit')
    .on('media_asset')
    .columns(['visit_id', 'captured_at'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('media_asset').execute();
}
