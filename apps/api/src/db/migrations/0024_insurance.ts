import { sql, type Kysely } from 'kysely';

/**
 * Insurers as master data and the insurance claim of a job (Versicherungsfall). Invoices copy the
 * claim when issued (CLAUDE.md, rule 6), so later changes leave them as they are.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('insurer')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('phone', 'text')
    .addColumn('email', 'text')
    .addColumn('claims_email', 'text')
    .addColumn('street', 'text')
    .addColumn('postal_code', 'text')
    .addColumn('city', 'text')
    .addColumn('country', 'text')
    .addColumn('report_requirements', 'text')
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'insurer_address_complete',
      sql`(street is null) = (postal_code is null) and (street is null) = (city is null) and (street is null) = (country is null)`,
    )
    .execute();
  await sql`create unique index insurer_name on insurer (lower(name))`.execute(db);

  await db.schema
    .createTable('insurance_claim')
    .addColumn('job_id', 'uuid', (col) => col.primaryKey().references('job.id'))
    .addColumn('insurer_id', 'uuid', (col) => col.notNull().references('insurer.id'))
    .addColumn('policy_number', 'text')
    .addColumn('claim_number', 'text')
    .addColumn('damage_date', 'date')
    .addColumn('policyholder_id', 'uuid', (col) => col.notNull().references('customer.id'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('insurance_claim_insurer')
    .on('insurance_claim')
    .column('insurer_id')
    .execute();

  await db.schema.alterTable('invoice').addColumn('insurance', 'jsonb').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('invoice').dropColumn('insurance').execute();
  await db.schema.dropTable('insurance_claim').execute();
  await db.schema.dropTable('insurer').execute();
}
