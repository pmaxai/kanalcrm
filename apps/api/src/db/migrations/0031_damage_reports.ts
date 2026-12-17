import { sql, type Kysely } from 'kysely';

/**
 * Damage report (issue #99): versions with everything they print copied at the time they were made
 * (`content`), so the PDF is the same every time. The first version comes with the invoice, later
 * ones when report or photos change. Mails attach versions by id; the insurer gets its own mail.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('damage_report')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('reason', 'text', (col) => col.notNull())
    .addColumn('content', 'jsonb', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull())
    .addUniqueConstraint('damage_report_visit_version', ['visit_id', 'version'])
    .addCheckConstraint('damage_report_reason', sql`reason in ('invoice', 'changed')`)
    .execute();

  await db.schema
    .alterTable('outgoing_mail')
    .addColumn('damage_report_ids', sql`uuid[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .execute();
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'collective_invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning', 'damage_report'))`.execute(
    db,
  );
  await sql`alter table outgoing_mail add constraint outgoing_mail_damage_report check (kind <> 'damage_report' or cardinality(damage_report_ids) > 0)`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`delete from outgoing_mail where kind = 'damage_report'`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_damage_report`.execute(db);
  await sql`alter table outgoing_mail drop constraint outgoing_mail_kind`.execute(db);
  await sql`alter table outgoing_mail add constraint outgoing_mail_kind check (kind in ('invoice', 'collective_invoice', 'cancellation_invoice', 'visit_planned', 'visit_changed', 'visit_cancelled', 'reminder', 'first_dunning', 'second_dunning'))`.execute(
    db,
  );
  await db.schema.alterTable('outgoing_mail').dropColumn('damage_report_ids').execute();
  await db.schema.dropTable('damage_report').execute();
}
