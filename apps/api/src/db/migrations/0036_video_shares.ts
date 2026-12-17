import { sql, type Kysely } from 'kysely';

/**
 * Share links for videos (issue #112, ADR 0026): copies of selected videos and a page lie under a
 * token nobody can guess in the object storage at Exoscale. The worker uploads them and deletes
 * them on expiry or revocation; mails of a link wait until it is ready. The admin sets the
 * validity chosen in advance.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('video_share')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('token', 'text', (col) => col.notNull().unique())
    .addColumn('media_ids', sql`uuid[]`, (col) => col.notNull())
    .addColumn('validity', 'text', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('content', 'jsonb', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('preparing'))
    .addColumn('attempts', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('next_attempt_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('last_error', 'text')
    .addColumn('created_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull())
    .addColumn('ready_at', 'timestamptz')
    .addColumn('revoked_at', 'timestamptz')
    .addColumn('revoked_by', 'uuid', (col) => col.references('app_user.id'))
    .addColumn('removed_at', 'timestamptz')
    .addCheckConstraint(
      'video_share_status',
      sql`status in ('preparing', 'ready', 'failed', 'revoked', 'expired')`,
    )
    .addCheckConstraint(
      'video_share_validity',
      sql`validity in ('P7D', 'P14D', 'P30D', 'P6M', 'P1Y')`,
    )
    .addCheckConstraint('video_share_media', sql`cardinality(media_ids) > 0`)
    .execute();
  await db.schema.createIndex('video_share_visit').on('video_share').column('visit_id').execute();

  await db.schema
    .createTable('video_share_settings')
    .addColumn('id', 'boolean', (col) => col.primaryKey().defaultTo(true))
    .addColumn('default_validity', 'text', (col) => col.notNull().defaultTo('P30D'))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('video_share_settings_single', sql`id`)
    .addCheckConstraint(
      'video_share_settings_validity',
      sql`default_validity in ('P7D', 'P14D', 'P30D', 'P6M', 'P1Y')`,
    )
    .execute();
  await db.insertInto('video_share_settings').values({ id: true }).execute();

  await db.schema
    .alterTable('outgoing_mail')
    .addColumn('video_share_id', 'uuid', (col) => col.references('video_share.id'))
    .execute();
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'collective_invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning', 'damage_report', 'video_share'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail add constraint outgoing_mail_video_share check ((kind = 'video_share') = (video_share_id is not null))`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`alter table outgoing_mail drop constraint outgoing_mail_video_share`.execute(db);
  await sql`delete from outgoing_mail where kind = 'video_share'`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'collective_invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning', 'damage_report'))`.execute(
    db,
  );
  await db.schema.alterTable('outgoing_mail').dropColumn('video_share_id').execute();
  await db.schema.dropTable('video_share_settings').execute();
  await db.schema.dropTable('video_share').execute();
}
