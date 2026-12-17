import { sql, type Kysely } from 'kysely';

/**
 * Markings over a photo (issue #100), a layer of their own: the original and its checksum stay as
 * they are. One current layer per photo; who changed it and what is in the audit log.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('media_annotation')
    .addColumn('media_id', 'uuid', (col) => col.primaryKey().references('media_asset.id'))
    .addColumn('shapes', 'jsonb', (col) => col.notNull())
    .addColumn('edited_at', 'timestamptz', (col) => col.notNull())
    .addColumn('edited_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('media_annotation_shapes', sql`jsonb_typeof(shapes) = 'array'`)
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('media_annotation').execute();
}
