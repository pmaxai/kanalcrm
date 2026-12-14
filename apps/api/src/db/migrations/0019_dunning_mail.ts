import { sql, type Kysely } from 'kysely';

/** Reminders and dunning letters go by mail too, with the letter and the invoice as PDF. */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('outgoing_mail')
    .addColumn('dunning_notice_id', 'uuid', (col) => col.references('dunning_notice.id'))
    .execute();
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_invoice`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_invoice check ((kind in ('invoice', 'cancellation_invoice', 'reminder', 'first_dunning', 'second_dunning')) = (invoice_id is not null))`.execute(
    db,
  );
  await sql`alter table outgoing_mail add constraint outgoing_mail_dunning check ((kind in ('reminder', 'first_dunning', 'second_dunning')) = (dunning_notice_id is not null))`.execute(
    db,
  );
  await db.schema
    .createIndex('outgoing_mail_dunning_notice')
    .on('outgoing_mail')
    .column('dunning_notice_id')
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`delete from outgoing_mail where dunning_notice_id is not null`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_dunning`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_invoice`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_invoice check ((kind in ('invoice', 'cancellation_invoice')) = (invoice_id is not null))`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled'))`.execute(
    db,
  );
  await db.schema.alterTable('outgoing_mail').dropColumn('dunning_notice_id').execute();
}
