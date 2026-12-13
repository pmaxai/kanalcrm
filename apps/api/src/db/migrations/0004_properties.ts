import { sql, type Kysely } from 'kysely';

/** Properties (Objekte, Liegenschaften) with units (Stiege, Top), manager and owner as customers. */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('property')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('label', 'text')
    .addColumn('manager_reference', 'text')
    .addColumn('street', 'text', (col) => col.notNull())
    .addColumn('postal_code', 'text', (col) => col.notNull())
    .addColumn('city', 'text', (col) => col.notNull())
    .addColumn('country', 'text', (col) => col.notNull().check(sql`country ~ '^[A-Z]{2}$'`))
    .addColumn('access_notes', 'text')
    .addColumn('notes', 'text')
    .addColumn('manager_id', 'uuid', (col) => col.references('customer.id'))
    .addColumn('owner_id', 'uuid', (col) => col.references('customer.id'))
    .addColumn('display_name', 'text', (col) => col.notNull())
    .addColumn('search_text', 'text', (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema.createIndex('property_manager_idx').on('property').column('manager_id').execute();
  await db.schema.createIndex('property_owner_idx').on('property').column('owner_id').execute();

  await db.schema
    .createTable('unit')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('property_id', 'uuid', (col) => col.notNull().references('property.id'))
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('staircase', 'text')
    .addColumn('door', 'text')
    .addColumn('label', 'text')
    .addColumn('notes', 'text')
    .addCheckConstraint('unit_named', sql`coalesce(staircase, door, label) is not null`)
    .execute();
  await db.schema
    .createIndex('unit_property_idx')
    .on('unit')
    .columns(['property_id', 'position'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('unit').execute();
  await db.schema.dropTable('property').execute();
}
