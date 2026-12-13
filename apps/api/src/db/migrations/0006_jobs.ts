import { sql, type Kysely } from 'kysely';

/** Jobs with separate roles (CLAUDE.md, rule 5) and job numbers per year. */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('job_number_counter')
    .addColumn('year', 'integer', (col) => col.primaryKey())
    .addColumn('next_number', 'integer', (col) => col.notNull().check(sql`next_number >= 1`))
    .execute();

  await db.schema
    .createTable('job')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('number', 'text', (col) => col.notNull().unique())
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .check(
          sql`status in ('open', 'scheduled', 'in_progress', 'done', 'invoiced', 'cancelled')`,
        ),
    )
    .addColumn('cancellation_reason', 'text')
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('client_id', 'uuid', (col) => col.notNull().references('customer.id'))
    .addColumn('bill_to_id', 'uuid', (col) => col.notNull().references('customer.id'))
    .addColumn('property_id', 'uuid', (col) => col.notNull().references('property.id'))
    .addColumn('unit_id', 'uuid', (col) => col.references('unit.id'))
    .addColumn('site_contact_name', 'text')
    .addColumn('site_contact_phone', 'text')
    .addColumn('problem_area', 'text', (col) =>
      col
        .notNull()
        .check(sql`problem_area in ('kitchen', 'bathroom', 'toilet', 'garden', 'other')`),
    )
    .addColumn('description', 'text', (col) => col.notNull())
    .addColumn('urgency', 'text', (col) =>
      col.notNull().check(sql`urgency in ('emergency', 'today', 'normal')`),
    )
    .addColumn('channel', 'text', (col) =>
      col.notNull().check(sql`channel in ('phone', 'email', 'website', 'on_site')`),
    )
    .addColumn('purchase_order_number', 'text')
    .addColumn('notes', 'text')
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'job_cancellation_has_reason',
      sql`status <> 'cancelled' or cancellation_reason is not null`,
    )
    .execute();
  for (const column of ['client_id', 'bill_to_id', 'property_id', 'status']) {
    await db.schema.createIndex(`job_${column}_idx`).on('job').column(column).execute();
  }
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('job').execute();
  await db.schema.dropTable('job_number_counter').execute();
}
