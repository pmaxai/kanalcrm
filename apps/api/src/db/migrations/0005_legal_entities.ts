import { sql, type Kysely } from 'kysely';

/**
 * Legal entities with VAT status and bank accounts per period, and the invoice number counter.
 * Periods have only a start: each lasts until the next one begins, so they can neither overlap nor leave gaps.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('legal_entity')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('legal_form', 'text', (col) =>
      col
        .notNull()
        .check(
          sql`legal_form in ('sole_proprietorship', 'registered_sole_proprietorship', 'limited_company', 'general_partnership', 'limited_partnership')`,
        ),
    )
    .addColumn('street', 'text', (col) => col.notNull())
    .addColumn('postal_code', 'text', (col) => col.notNull())
    .addColumn('city', 'text', (col) => col.notNull())
    .addColumn('country', 'text', (col) => col.notNull().check(sql`country ~ '^[A-Z]{2}$'`))
    .addColumn('phone', 'text')
    .addColumn('email', 'text')
    .addColumn('website', 'text')
    .addColumn('vat_id', 'text')
    .addColumn('company_register_number', 'text')
    .addColumn('company_register_court', 'text')
    .addColumn('default_payment_term_days', 'integer', (col) =>
      col.notNull().check(sql`default_payment_term_days between 0 and 120`),
    )
    .addColumn('is_default', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  // At most one default for new jobs.
  await sql`create unique index legal_entity_one_default on legal_entity (is_default) where is_default`.execute(
    db,
  );

  await db.schema
    .createTable('vat_period')
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('valid_from', 'date', (col) => col.notNull())
    .addColumn('status', 'text', (col) =>
      col.notNull().check(sql`status in ('small_business', 'standard')`),
    )
    .addPrimaryKeyConstraint('vat_period_pk', ['legal_entity_id', 'valid_from'])
    .execute();

  await db.schema
    .createTable('bank_account')
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('valid_from', 'date', (col) => col.notNull())
    .addColumn('iban', 'text', (col) => col.notNull())
    .addColumn('bic', 'text')
    .addColumn('bank_name', 'text')
    .addPrimaryKeyConstraint('bank_account_pk', ['legal_entity_id', 'valid_from'])
    .execute();

  // Next invoice number per legal entity and year; only the server counts it up (CLAUDE.md, rule 2).
  await db.schema
    .createTable('invoice_number_counter')
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('year', 'integer', (col) => col.notNull())
    .addColumn('next_number', 'integer', (col) => col.notNull().check(sql`next_number >= 1`))
    .addColumn('issued', 'boolean', (col) => col.notNull().defaultTo(false))
    .addPrimaryKeyConstraint('invoice_number_counter_pk', ['legal_entity_id', 'year'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('invoice_number_counter').execute();
  await db.schema.dropTable('bank_account').execute();
  await db.schema.dropTable('vat_period').execute();
  await db.schema.dropTable('legal_entity').execute();
}
