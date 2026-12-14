import { sql, type Kysely } from 'kysely';

/**
 * Export for the tax adviser: accounts for the BMD booking file, and which invoices and payments
 * went into which export, so nothing goes twice and late entries come with the next one.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('export_settings')
    .addColumn('id', 'boolean', (col) =>
      col
        .primaryKey()
        .defaultTo(true)
        .check(sql`id`),
    )
    .addColumn('customer_account', 'text', (col) => col.notNull())
    .addColumn('revenue_account', 'text', (col) => col.notNull())
    .addColumn('revenue_account_exempt', 'text', (col) => col.notNull())
    .addColumn('bank_account', 'text', (col) => col.notNull())
    .addColumn('tax_code', 'text', (col) => col.notNull())
    .addColumn('tax_code_exempt', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  // Placeholders until the tax adviser confirms them with the first file
  await db
    .insertInto('export_settings')
    .values({
      id: true,
      customer_account: '200000',
      revenue_account: '4000',
      revenue_account_exempt: '4010',
      bank_account: '2800',
      tax_code: '1',
      tax_code_exempt: '0',
    })
    .execute();

  await db.schema
    .createTable('accounting_export')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    // "YYYY-MM": everything dated up to the end of this month that was not exported before
    .addColumn('month', 'text', (col) =>
      col.notNull().check(sql`month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    )
    .addColumn('settings', 'jsonb', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createTable('accounting_export_item')
    .addColumn('export_id', 'uuid', (col) => col.notNull().references('accounting_export.id'))
    .addColumn('invoice_id', 'uuid', (col) => col.references('invoice.id'))
    .addColumn('payment_id', 'uuid', (col) => col.references('payment.id'))
    .addCheckConstraint(
      'accounting_export_item_one',
      sql`(invoice_id is null) <> (payment_id is null)`,
    )
    .execute();
  // Each invoice and each payment goes to the tax adviser once.
  await sql`create unique index accounting_export_invoice_once on accounting_export_item (invoice_id) where invoice_id is not null`.execute(
    db,
  );
  await sql`create unique index accounting_export_payment_once on accounting_export_item (payment_id) where payment_id is not null`.execute(
    db,
  );
  await db.schema
    .createIndex('accounting_export_item_export')
    .on('accounting_export_item')
    .column('export_id')
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('accounting_export_item').execute();
  await db.schema.dropTable('accounting_export').execute();
  await db.schema.dropTable('export_settings').execute();
}
