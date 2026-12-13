import { sql, type Kysely } from 'kysely';

/**
 * Price lists with periods ("Preisstände"). Like VAT periods, a period lasts until the next one
 * of the same list begins. Amounts are whole cents (CLAUDE.md, rule 8).
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('price_list')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('is_default', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  // At most one default price list.
  await sql`create unique index price_list_one_default on price_list (is_default) where is_default`.execute(
    db,
  );

  const cents = (name: string) => (table: any) =>
    table.addColumn(name, 'integer', (col: any) =>
      col.notNull().check(sql`${sql.ref(name)} between 0 and 10000000`),
    );
  let period = db.schema
    .createTable('price_list_period')
    .addColumn('price_list_id', 'uuid', (col) =>
      col.notNull().references('price_list.id').onDelete('cascade'),
    )
    .addColumn('valid_from', 'date', (col) => col.notNull());
  for (const column of [
    'flat_rate_cents',
    'no_success_cents',
    'extra_quarter_hour_cents',
    'per_kilometer_cents',
  ]) {
    period = cents(column)(period);
  }
  await period
    .addColumn('included_minutes', 'integer', (col) =>
      col.notNull().check(sql`included_minutes between 0 and 600 and included_minutes % 15 = 0`),
    )
    .addColumn('included_kilometers', 'integer', (col) =>
      col.notNull().check(sql`included_kilometers between 0 and 500`),
    )
    .addColumn('surcharge_percent', 'integer', (col) =>
      col.notNull().check(sql`surcharge_percent between 0 and 300`),
    )
    .addColumn('night_start', 'text', (col) =>
      col.notNull().check(sql`night_start ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$'`),
    )
    .addColumn('night_end', 'text', (col) =>
      col.notNull().check(sql`night_end ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$'`),
    )
    .addPrimaryKeyConstraint('price_list_period_pk', ['price_list_id', 'valid_from'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('price_list_period').execute();
  await db.schema.dropTable('price_list').execute();
}
