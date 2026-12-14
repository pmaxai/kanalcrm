import { sql, type Kysely } from 'kysely';

/**
 * Revenue outside the CRM per legal entity and year, e.g. before the CRM went live or from other
 * activities. It counts towards the small business limit like invoices from the CRM.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('external_revenue')
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('year', 'integer', (col) => col.notNull().check(sql`year between 2000 and 2999`))
    .addColumn('amount_cents', 'integer', (col) => col.notNull().check(sql`amount_cents >= 0`))
    .addColumn('note', 'text')
    .addColumn('updated_by', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('external_revenue_pkey', ['legal_entity_id', 'year'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('external_revenue').execute();
}
