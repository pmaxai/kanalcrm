import { sql, type Kysely } from 'kysely';

/**
 * Appointment mails: the on-site contact gets an email address, and the queue knows mails about a
 * visit. Such a mail waits a little before it is sent, can be replaced by a newer one for the same
 * visit and address ("superseded"), and is dropped once the appointment has begun ("expired").
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('job').addColumn('site_contact_email', 'text').execute();

  await db.schema
    .alterTable('outgoing_mail')
    .addColumn('visit_id', 'uuid', (col) => col.references('visit.id'))
    .addColumn('expires_at', 'timestamptz')
    // What the recipient is told: { start, end, previousStart?, previousEnd? }
    .addColumn('appointment', 'jsonb')
    // Order of creation, also within one transaction (same created_at)
    .addColumn('position', 'bigint', (col) => col.generatedAlwaysAsIdentity())
    .execute();
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_status`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_status check (status in ('queued', 'sending', 'sent', 'failed', 'expired', 'superseded'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail add constraint outgoing_mail_visit check ((kind like 'visit_%') = (visit_id is not null and appointment is not null))`.execute(
    db,
  );
  await db.schema
    .createIndex('outgoing_mail_visit')
    .on('outgoing_mail')
    .column('visit_id')
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`delete from outgoing_mail where kind like 'visit_%'`.execute(db);
  await sql`update outgoing_mail set status = 'failed' where status in ('expired', 'superseded')`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_visit`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_status`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_status check (status in ('queued', 'sending', 'sent', 'failed'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'cancellation_invoice'))`.execute(
    db,
  );
  await db.schema
    .alterTable('outgoing_mail')
    .dropColumn('position')
    .dropColumn('appointment')
    .dropColumn('expires_at')
    .dropColumn('visit_id')
    .execute();
  await db.schema.alterTable('job').dropColumn('site_contact_email').execute();
}
