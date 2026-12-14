import { sql, type Kysely } from 'kysely';

/**
 * Review queue: an invoice a rule holds back waits without a number ("in_review") until the office
 * releases or discards it. Rules and the threshold are settings of the admin portal.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  // The status check came from the column definition; find its name instead of guessing it.
  const { rows } = await sql<{ conname: string }>`
    select conname from pg_constraint
    where conrelid = 'invoice'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%' and conname <> 'invoice_issued_has_number'`.execute(
    db,
  );
  for (const row of rows)
    await sql`alter table invoice drop constraint ${sql.id(row.conname)}`.execute(db);
  await sql`alter table invoice add constraint invoice_status check (status in ('draft', 'in_review', 'issued', 'cancelled', 'discarded'))`.execute(
    db,
  );
  await sql`alter table invoice drop constraint invoice_issued_has_number`.execute(db);
  await sql`alter table invoice add constraint invoice_issued_has_number check ((status in ('issued', 'cancelled')) = (number is not null) and (number is null) = (issue_date is null))`.execute(
    db,
  );
  await sql`drop index invoice_one_per_visit`.execute(db);
  await sql`create unique index invoice_one_per_visit on invoice (visit_id) where kind = 'invoice' and status in ('draft', 'in_review', 'issued')`.execute(
    db,
  );
  await db.schema.alterTable('invoice').addColumn('review_reasons', 'jsonb').execute();

  await db.schema
    .createTable('review_rule')
    .addColumn('key', 'text', (col) => col.primaryKey())
    .addColumn('enabled', 'boolean', (col) => col.notNull())
    .addColumn('threshold_cents', 'integer', (col) => col.check(sql`threshold_cents >= 0`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  // Defaults from the concept: all rules on, 400 € as the threshold.
  await db
    .insertInto('review_rule')
    .values([
      { key: 'amount_threshold', enabled: true, threshold_cents: 40000 },
      { key: 'custom_items', enabled: true, threshold_cents: null },
      { key: 'collective_invoice', enabled: true, threshold_cents: null },
      { key: 'purchase_order_missing', enabled: true, threshold_cents: null },
      { key: 'no_success_with_items', enabled: true, threshold_cents: null },
    ])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('review_rule').execute();
  await db.schema.alterTable('invoice').dropColumn('review_reasons').execute();
  await sql`drop index invoice_one_per_visit`.execute(db);
  await sql`create unique index invoice_one_per_visit on invoice (visit_id) where kind = 'invoice' and status in ('draft', 'issued')`.execute(
    db,
  );
  await sql`alter table invoice drop constraint invoice_issued_has_number`.execute(db);
  await sql`alter table invoice add constraint invoice_issued_has_number check ((status = 'draft') = (number is null) and (number is null) = (issue_date is null))`.execute(
    db,
  );
  await sql`alter table invoice drop constraint invoice_status`.execute(db);
  await sql`alter table invoice add constraint invoice_status_check check (status in ('draft', 'issued', 'cancelled'))`.execute(
    db,
  );
}
