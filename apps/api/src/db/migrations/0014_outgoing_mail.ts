import { sql, type Kysely } from 'kysely';

/**
 * Outgoing mail: the queue of the worker. A mail is written in the same transaction as the change
 * that causes it (an invoice being issued), the worker sends it later over Microsoft 365. Recipient,
 * subject and text are fixed when the mail is queued; attachments are rendered from immutable
 * documents when it is sent.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('outgoing_mail')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('queued'))
    .addColumn('recipient', 'text', (col) => col.notNull())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('job_id', 'uuid', (col) => col.notNull().references('job.id'))
    .addColumn('invoice_id', 'uuid', (col) => col.references('invoice.id'))
    .addColumn('attempts', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('next_attempt_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('locked_until', 'timestamptz')
    .addColumn('last_error', 'text')
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('sent_at', 'timestamptz')
    .addCheckConstraint('outgoing_mail_kind', sql`kind in ('invoice', 'cancellation_invoice')`)
    .addCheckConstraint(
      'outgoing_mail_status',
      sql`status in ('queued', 'sending', 'sent', 'failed')`,
    )
    .addCheckConstraint(
      'outgoing_mail_invoice',
      sql`(kind in ('invoice', 'cancellation_invoice')) = (invoice_id is not null)`,
    )
    .addCheckConstraint('outgoing_mail_sent_at', sql`(status = 'sent') = (sent_at is not null)`)
    .execute();
  // What the worker looks for: due mails and mails whose sender stopped mid-way.
  await sql`create index outgoing_mail_due on outgoing_mail (next_attempt_at) where status in ('queued', 'sending')`.execute(
    db,
  );
  await db.schema.createIndex('outgoing_mail_job').on('outgoing_mail').column('job_id').execute();
  await db.schema
    .createIndex('outgoing_mail_invoice')
    .on('outgoing_mail')
    .column('invoice_id')
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('outgoing_mail').execute();
}
