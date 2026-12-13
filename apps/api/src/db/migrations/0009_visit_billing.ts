import { sql, type Kysely } from 'kysely';

/** What a visit is billed by: time on site, outcome, distance, price list, and free line items. */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('visit')
    .addColumn('work_started_at', 'timestamptz')
    .addColumn('work_ended_at', 'timestamptz')
    .addColumn('outcome', 'text', (col) => col.check(sql`outcome in ('success', 'no_success')`))
    .addColumn('distance_km', 'integer', (col) => col.check(sql`distance_km between 0 and 1000`))
    // Fixed when billing is first recorded, so a later change of the default does not reprice it.
    .addColumn('price_list_id', 'uuid', (col) => col.references('price_list.id'))
    .execute();
  await sql`alter table visit add constraint visit_work_order check (work_ended_at >= work_started_at)`.execute(
    db,
  );

  await db.schema
    .createTable('visit_custom_item')
    .addColumn('visit_id', 'uuid', (col) =>
      col.notNull().references('visit.id').onDelete('cascade'),
    )
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('description', 'text', (col) => col.notNull())
    .addColumn('quantity', 'integer', (col) =>
      col.notNull().check(sql`quantity between 1 and 9999`),
    )
    .addColumn('unit_price_cents', 'integer', (col) =>
      col.notNull().check(sql`unit_price_cents between 0 and 10000000`),
    )
    .addPrimaryKeyConstraint('visit_custom_item_pk', ['visit_id', 'position'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('visit_custom_item').execute();
  await sql`alter table visit drop constraint visit_work_order`.execute(db);
  await db.schema
    .alterTable('visit')
    .dropColumn('work_started_at')
    .dropColumn('work_ended_at')
    .dropColumn('outcome')
    .dropColumn('distance_km')
    .dropColumn('price_list_id')
    .execute();
}
