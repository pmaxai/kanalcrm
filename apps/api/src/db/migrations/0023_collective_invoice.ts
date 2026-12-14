import { sql, type Kysely } from 'kysely';

/**
 * Collective invoices (Sammelrechnung): one invoice a month per customer and property over all
 * visits. Such an invoice has no single job or visit; its sections name them, each with its lines.
 * Sections are immutable like lines once the invoice has a number (CLAUDE.md, rule 1).
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`alter table invoice alter column job_id drop not null`.execute(db);
  await sql`alter table invoice alter column visit_id drop not null`.execute(db);
  await sql`alter table invoice alter column job_number drop not null`.execute(db);
  await db.schema
    .alterTable('invoice')
    .addColumn('billing_month', 'text', (col) =>
      col.check(sql`billing_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    )
    .execute();
  await sql`alter table invoice add constraint invoice_single_or_collective check (
    (billing_month is null) = (job_id is not null and visit_id is not null and job_number is not null)
  )`.execute(db);

  await db.schema
    .createTable('invoice_section')
    .addColumn('invoice_id', 'uuid', (col) =>
      col.notNull().references('invoice.id').onDelete('cascade'),
    )
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('job_id', 'uuid', (col) => col.notNull().references('job.id'))
    .addColumn('job_number', 'text', (col) => col.notNull())
    .addColumn('purchase_order_number', 'text')
    .addColumn('service_date', 'date', (col) => col.notNull())
    .addColumn('unit', 'text')
    .addColumn('client', 'jsonb')
    .addColumn('net_cents', 'integer', (col) => col.notNull())
    .addPrimaryKeyConstraint('invoice_section_pk', ['invoice_id', 'position'])
    .execute();
  await db.schema
    .createIndex('invoice_section_visit')
    .on('invoice_section')
    .column('visit_id')
    .execute();
  await db.schema
    .createIndex('invoice_section_job')
    .on('invoice_section')
    .column('job_id')
    .execute();
  await sql`create trigger invoice_section_immutable before insert or update or delete on invoice_section for each row execute function invoice_line_immutable()`.execute(
    db,
  );
  await db.schema.alterTable('invoice_line').addColumn('section', 'integer').execute();

  // Mails and dunning notices of a collective invoice belong to no single job.
  await sql`alter table outgoing_mail alter column job_id drop not null`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'collective_invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_invoice`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_invoice check ((kind in ('invoice', 'collective_invoice', 'cancellation_invoice', 'reminder', 'first_dunning', 'second_dunning')) = (invoice_id is not null))`.execute(
    db,
  );
  await sql`alter table dunning_notice alter column job_id drop not null`.execute(db);
  await sql`alter table dunning_notice alter column job_number drop not null`.execute(db);

  // Visits of customers with collective invoices no longer get a single invoice to hold back.
  await db.deleteFrom('review_rule').where('key', '=', 'collective_invoice').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db
    .insertInto('review_rule')
    .values({ key: 'collective_invoice', enabled: true, threshold_cents: null })
    .onConflict((conflict) => conflict.column('key').doNothing())
    .execute();
  await sql`alter table outgoing_mail drop constraint outgoing_mail_invoice`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_invoice check ((kind in ('invoice', 'cancellation_invoice', 'reminder', 'first_dunning', 'second_dunning')) = (invoice_id is not null))`.execute(
    db,
  );
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning'))`.execute(
    db,
  );
  await db.schema.alterTable('invoice_line').dropColumn('section').execute();
  await db.schema.dropTable('invoice_section').execute();
  await sql`alter table invoice drop constraint invoice_single_or_collective`.execute(db);
  await db.schema.alterTable('invoice').dropColumn('billing_month').execute();
}
