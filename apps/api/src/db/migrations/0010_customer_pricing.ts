import { sql, type Kysely } from 'kysely';

/**
 * Special conditions of a customer: their own price list or a discount, never both. A visit keeps
 * the discount it was first billed with, like its price list.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('customer')
    .addColumn('price_list_id', 'uuid', (col) => col.references('price_list.id'))
    .addColumn('discount_percent', 'integer', (col) =>
      col.check(sql`discount_percent between 1 and 100`),
    )
    .execute();
  await sql`alter table customer add constraint customer_one_condition check (price_list_id is null or discount_percent is null)`.execute(
    db,
  );
  await db.schema
    .alterTable('visit')
    .addColumn('discount_percent', 'integer', (col) =>
      col.check(sql`discount_percent between 1 and 100`),
    )
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('visit').dropColumn('discount_percent').execute();
  await sql`alter table customer drop constraint customer_one_condition`.execute(db);
  await db.schema
    .alterTable('customer')
    .dropColumn('price_list_id')
    .dropColumn('discount_percent')
    .execute();
}
