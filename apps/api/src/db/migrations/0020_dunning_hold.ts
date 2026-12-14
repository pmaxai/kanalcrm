import { sql, type Kysely } from 'kysely';

/**
 * Mahnsperre: no reminder or dunning letter for an invoice until the end date, e.g. while a
 * complaint is open. Holds are kept when lifted or replaced, so the history stays complete.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('dunning_hold')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('invoice_id', 'uuid', (col) => col.notNull().references('invoice.id'))
    .addColumn('reason', 'text', (col) => col.notNull())
    // Last day of the hold, "YYYY-MM-DD" in Vienna, counted
    .addColumn('until', 'date', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('lifted_by', 'text')
    .addColumn('lifted_at', 'timestamptz')
    .addCheckConstraint('dunning_hold_lifted', sql`(lifted_by is null) = (lifted_at is null)`)
    .execute();
  // At most one hold per invoice that nobody lifted; an expired one is replaced on the next set.
  await sql`create unique index dunning_hold_one_open on dunning_hold (invoice_id) where lifted_at is null`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('dunning_hold').execute();
}
