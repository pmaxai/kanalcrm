import { sql, type Kysely } from 'kysely';

/** Customers with contacts. Customer numbers start at 10001 (decision of the product owner, 13.12.2026). */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`create sequence customer_number_seq start with 10001`.execute(db);

  await db.schema
    .createTable('customer')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('number', 'integer', (col) =>
      col
        .notNull()
        .unique()
        .defaultTo(sql`nextval('customer_number_seq')`),
    )
    .addColumn('type', 'text', (col) =>
      col
        .notNull()
        .check(sql`type in ('private', 'company', 'property_manager', 'owners_association')`),
    )
    .addColumn('salutation', 'text', (col) => col.check(sql`salutation in ('ms', 'mr')`))
    .addColumn('title', 'text')
    .addColumn('first_name', 'text')
    .addColumn('last_name', 'text')
    .addColumn('company_name', 'text')
    .addColumn('street', 'text', (col) => col.notNull())
    .addColumn('postal_code', 'text', (col) => col.notNull())
    .addColumn('city', 'text', (col) => col.notNull())
    .addColumn('country', 'text', (col) => col.notNull().check(sql`country ~ '^[A-Z]{2}$'`))
    .addColumn('phones', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('email', 'text')
    .addColumn('vat_id', 'text')
    .addColumn('payment_term_days', 'integer', (col) =>
      col.check(sql`payment_term_days between 0 and 120`),
    )
    .addColumn('collective_invoice', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('purchase_order_required', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('notes', 'text')
    .addColumn('display_name', 'text', (col) => col.notNull())
    .addColumn('search_text', 'text', (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'customer_name_present',
      sql`(type = 'private' and last_name is not null) or (type <> 'private' and company_name is not null)`,
    )
    .execute();
  await db.schema
    .createIndex('customer_active_name_idx')
    .on('customer')
    .columns(['archived_at', 'display_name'])
    .execute();

  await db.schema
    .createTable('contact')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('customer_id', 'uuid', (col) => col.notNull().references('customer.id'))
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('job_title', 'text')
    .addColumn('phones', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('email', 'text')
    .execute();
  await db.schema
    .createIndex('contact_customer_idx')
    .on('contact')
    .columns(['customer_id', 'position'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('contact').execute();
  await db.schema.dropTable('customer').execute();
  await sql`drop sequence customer_number_seq`.execute(db);
}
