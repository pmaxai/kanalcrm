import { sql, type Kysely } from 'kysely';

/**
 * Coordinates without sending addresses to a third party (PO decision, 16.12.2026): the address
 * register of the BEV, loaded by the worker. `address_point` holds one row per address, keyed by
 * postcode, normalised street and house number, in WGS84. Rows carry the release (`dataset`) they
 * came from, so a new release loads beside the old one and switches over at once.
 * Properties keep the coordinates found for their address and the dataset they were looked up in.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('address_register')
    .addColumn('id', 'boolean', (col) => col.primaryKey().defaultTo(true))
    .addColumn('dataset', 'text', (col) => col.notNull())
    .addColumn('reference_date', 'date', (col) => col.notNull())
    .addColumn('address_count', 'integer', (col) => col.notNull())
    .addColumn('loaded_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('address_register_single_row', sql`id`)
    .execute();

  await db.schema
    .createTable('address_point')
    .addColumn('dataset', 'text', (col) => col.notNull())
    .addColumn('postal_code', 'text', (col) => col.notNull())
    .addColumn('street_key', 'text', (col) => col.notNull())
    .addColumn('house_number', 'integer', (col) => col.notNull())
    .addColumn('house_letter', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('latitude', 'double precision', (col) => col.notNull())
    .addColumn('longitude', 'double precision', (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex('address_point_lookup')
    .on('address_point')
    .columns(['dataset', 'postal_code', 'street_key', 'house_number'])
    .execute();

  await db.schema
    .alterTable('property')
    .addColumn('latitude', 'double precision')
    .addColumn('longitude', 'double precision')
    .addColumn('location_status', 'text')
    .addColumn('location_dataset', 'text')
    .execute();
  await db.schema
    .alterTable('property')
    .addCheckConstraint('property_location_status', sql`location_status in ('found', 'not_found')`)
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('property').dropConstraint('property_location_status').execute();
  await db.schema
    .alterTable('property')
    .dropColumn('latitude')
    .dropColumn('longitude')
    .dropColumn('location_status')
    .dropColumn('location_dataset')
    .execute();
  await db.schema.dropTable('address_point').execute();
  await db.schema.dropTable('address_register').execute();
}
