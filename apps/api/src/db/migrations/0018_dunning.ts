import { sql, type Kysely } from 'kysely';

/**
 * Dunning: settings of the admin portal, the base rate for interest between businesses, and the
 * reminders and dunning letters themselves. A letter keeps every amount and address of the day it
 * was written (CLAUDE.md, rule 6) and never changes afterwards.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('dunning_settings')
    .addColumn('id', 'boolean', (col) =>
      col
        .primaryKey()
        .defaultTo(true)
        .check(sql`id`),
    )
    .addColumn('reminder_days', 'integer', (col) => col.notNull())
    .addColumn('first_dunning_days', 'integer', (col) => col.notNull())
    .addColumn('second_dunning_days', 'integer', (col) => col.notNull())
    .addColumn('collection_days', 'integer', (col) => col.notNull())
    .addColumn('interest_enabled', 'boolean', (col) => col.notNull())
    .addColumn('lump_sum_enabled', 'boolean', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  // Decisions of the product owner, 14.12.2026
  await db
    .insertInto('dunning_settings')
    .values({
      id: true,
      reminder_days: 7,
      first_dunning_days: 14,
      second_dunning_days: 14,
      collection_days: 14,
      interest_enabled: true,
      lump_sum_enabled: true,
    })
    .execute();

  await db.schema
    .createTable('base_rate')
    .addColumn('valid_from', 'date', (col) => col.primaryKey())
    .addColumn('basis_points', 'integer', (col) =>
      col.notNull().check(sql`basis_points between -1000 and 2000`),
    )
    .execute();
  // Basiszinssatz der OeNB, 1,53 % seit 1. Juli 2025
  await db
    .insertInto('base_rate')
    .values({ valid_from: '2025-07-01', basis_points: 153 })
    .execute();

  await db.schema
    .createTable('dunning_notice')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('invoice_id', 'uuid', (col) => col.notNull().references('invoice.id'))
    .addColumn('job_id', 'uuid', (col) => col.notNull().references('job.id'))
    .addColumn('level', 'text', (col) =>
      col.notNull().check(sql`level in ('reminder', 'first_dunning', 'second_dunning')`),
    )
    .addColumn('issued_at', 'timestamptz', (col) => col.notNull())
    .addColumn('issue_date', 'date', (col) => col.notNull())
    .addColumn('deadline', 'date', (col) => col.notNull())
    .addColumn('invoice_number', 'text', (col) => col.notNull())
    .addColumn('invoice_date', 'date', (col) => col.notNull())
    .addColumn('invoice_due_date', 'date', (col) => col.notNull())
    .addColumn('invoice_gross_cents', 'integer', (col) => col.notNull())
    .addColumn('job_number', 'text', (col) => col.notNull())
    .addColumn('paid_cents', 'integer', (col) => col.notNull())
    .addColumn('open_cents', 'integer', (col) => col.notNull().check(sql`open_cents > 0`))
    .addColumn('interest', 'jsonb', (col) => col.notNull())
    .addColumn('interest_cents', 'integer', (col) => col.notNull())
    .addColumn('fee_cents', 'integer', (col) => col.notNull())
    .addColumn('total_cents', 'integer', (col) => col.notNull())
    .addColumn('consumer', 'boolean', (col) => col.notNull())
    .addColumn('seller', 'jsonb', (col) => col.notNull())
    .addColumn('recipient', 'jsonb', (col) => col.notNull())
    .addColumn('bank_account', 'jsonb', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('dunning_notice_level_once', ['invoice_id', 'level'])
    .addCheckConstraint(
      'dunning_notice_total',
      sql`total_cents = open_cents + interest_cents + fee_cents`,
    )
    .execute();
  await sql`
    create function dunning_notice_immutable() returns trigger language plpgsql as $$
    begin
      raise exception 'Mahnung zu Rechnung % ist unveränderlich', old.invoice_number;
    end $$`.execute(db);
  await sql`create trigger dunning_notice_immutable before update or delete on dunning_notice for each row execute function dunning_notice_immutable()`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('dunning_notice').execute();
  await sql`drop function dunning_notice_immutable`.execute(db);
  await db.schema.dropTable('base_rate').execute();
  await db.schema.dropTable('dunning_settings').execute();
}
