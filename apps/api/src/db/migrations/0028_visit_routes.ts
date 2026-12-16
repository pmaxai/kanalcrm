import { sql, type Kysely } from 'kysely';

/**
 * Calculated one-way distance of a visit from its start point to the property (routing service,
 * ADR 0021). The coordinates it was calculated from are kept, so a changed address or start point
 * shows the distance as outdated and the worker calculates it again.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('visit')
    .addColumn('route_status', 'text')
    .addColumn('route_distance_km', 'integer')
    .addColumn('route_from_latitude', 'double precision')
    .addColumn('route_from_longitude', 'double precision')
    .addColumn('route_to_latitude', 'double precision')
    .addColumn('route_to_longitude', 'double precision')
    .addColumn('route_calculated_at', 'timestamptz')
    .execute();
  await db.schema
    .alterTable('visit')
    .addCheckConstraint(
      'visit_route_status',
      sql`route_status is null or (route_status = 'found' and route_distance_km >= 0)
        or (route_status = 'not_found' and route_distance_km is null)`,
    )
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('visit').dropConstraint('visit_route_status').execute();
  await db.schema
    .alterTable('visit')
    .dropColumn('route_status')
    .dropColumn('route_distance_km')
    .dropColumn('route_from_latitude')
    .dropColumn('route_from_longitude')
    .dropColumn('route_to_latitude')
    .dropColumn('route_to_longitude')
    .dropColumn('route_calculated_at')
    .execute();
}
