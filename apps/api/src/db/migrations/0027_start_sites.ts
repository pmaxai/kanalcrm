import { sql, type Kysely } from 'kysely';

/**
 * Where technicians start from (PO decision, 16.12.2026): the seat of the legal entity, or one of
 * its branch offices (`legal_entity_site`), chosen per visit by dispatch. Seat and branch offices
 * get coordinates from the address register like properties, for the routing service.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('legal_entity_site')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('street', 'text', (col) => col.notNull())
    .addColumn('postal_code', 'text', (col) => col.notNull())
    .addColumn('city', 'text', (col) => col.notNull())
    .addColumn('country', 'text', (col) => col.notNull())
    .addColumn('latitude', 'double precision')
    .addColumn('longitude', 'double precision')
    .addColumn('location_status', 'text')
    .addColumn('location_dataset', 'text')
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'legal_entity_site_location_status',
      sql`location_status in ('found', 'not_found')`,
    )
    .execute();

  await db.schema
    .alterTable('legal_entity')
    .addColumn('latitude', 'double precision')
    .addColumn('longitude', 'double precision')
    .addColumn('location_status', 'text')
    .addColumn('location_dataset', 'text')
    .execute();
  await db.schema
    .alterTable('legal_entity')
    .addCheckConstraint(
      'legal_entity_location_status',
      sql`location_status in ('found', 'not_found')`,
    )
    .execute();

  // Null: the seat of the legal entity.
  await db.schema
    .alterTable('visit')
    .addColumn('start_site_id', 'uuid', (col) => col.references('legal_entity_site.id'))
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('visit').dropColumn('start_site_id').execute();
  await db.schema
    .alterTable('legal_entity')
    .dropConstraint('legal_entity_location_status')
    .execute();
  await db.schema
    .alterTable('legal_entity')
    .dropColumn('latitude')
    .dropColumn('longitude')
    .dropColumn('location_status')
    .dropColumn('location_dataset')
    .execute();
  await db.schema.dropTable('legal_entity_site').execute();
}
