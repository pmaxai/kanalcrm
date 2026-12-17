import { sql, type Kysely } from 'kysely';

/**
 * Videos of the sewer camera (issue #102). The app takes them over from the photo library with
 * their checksum; `source` names where a medium comes from, `recorded_at` and `duration_seconds`
 * come from the file. Tickets let the iPhone upload in the background and the browser play a
 * video without the access token (ADR 0025); only the SHA-256 of a ticket is kept.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`alter table media_asset drop constraint media_asset_kind`.execute(db);
  await sql`alter table media_asset add constraint media_asset_kind
    check (kind in ('photo', 'video'))`.execute(db);
  await db.schema
    .alterTable('media_asset')
    .addColumn('source', 'text', (col) => col.notNull().defaultTo('app_camera'))
    .addColumn('recorded_at', 'timestamptz')
    .addColumn('duration_seconds', 'integer')
    .execute();
  await sql`alter table media_asset add constraint media_asset_source
    check (source in ('app_camera', 'sewer_camera'))`.execute(db);
  await sql`alter table media_asset add constraint media_asset_video
    check ((kind = 'video') = (source = 'sewer_camera'))`.execute(db);

  await db.schema
    .createTable('media_ticket')
    .addColumn('token_sha256', 'text', (col) => col.primaryKey())
    .addColumn('media_id', 'uuid', (col) => col.notNull().references('media_asset.id'))
    .addColumn('purpose', 'text', (col) => col.notNull())
    .addColumn('created_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addCheckConstraint('media_ticket_purpose', sql`purpose in ('upload', 'view')`)
    .execute();
  await db.schema.createIndex('media_ticket_media').on('media_ticket').column('media_id').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('media_ticket').execute();
  await sql`alter table media_asset drop constraint media_asset_video`.execute(db);
  await sql`alter table media_asset drop constraint media_asset_source`.execute(db);
  await db.schema
    .alterTable('media_asset')
    .dropColumn('source')
    .dropColumn('recorded_at')
    .dropColumn('duration_seconds')
    .execute();
  await sql`alter table media_asset drop constraint media_asset_kind`.execute(db);
  await sql`alter table media_asset add constraint media_asset_kind
    check (kind in ('photo'))`.execute(db);
}
