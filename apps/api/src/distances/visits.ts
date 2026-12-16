import type { components } from '@kanalcrm/contracts';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import { ROUTE_SOURCE, roundKm, type Point, type Router } from './osrm.js';

export type VisitRoute = components['schemas']['VisitRoute'];

/**
 * Start point and property of visits, with the coordinates from the address register and the
 * distance stored last. The start point is the branch office of the visit, else the seat.
 */
function routeRows(db: Kysely<Database>) {
  return db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('property as p', 'p.id', 'j.property_id')
    .innerJoin('legal_entity as le', 'le.id', 'j.legal_entity_id')
    .leftJoin('legal_entity_site as s', 's.id', 'v.start_site_id')
    .select([
      'v.id',
      'v.status',
      'v.outcome',
      'v.start_site_id',
      'v.route_status',
      'v.route_distance_km',
      'v.route_from_latitude',
      'v.route_from_longitude',
      'v.route_to_latitude',
      'v.route_to_longitude',
      'le.city as seat_city',
      'le.latitude as seat_latitude',
      'le.longitude as seat_longitude',
      'le.location_status as seat_status',
      's.name as site_name',
      's.latitude as site_latitude',
      's.longitude as site_longitude',
      's.location_status as site_status',
      'p.latitude as property_latitude',
      'p.longitude as property_longitude',
      'p.location_status as property_status',
    ]);
}

type RouteRow = Awaited<ReturnType<ReturnType<typeof routeRows>['execute']>>[number];

const point = (latitude: number | null, longitude: number | null): Point | undefined =>
  latitude !== null && longitude !== null ? { latitude, longitude } : undefined;

function ends(row: RouteRow) {
  const fromSite = row.start_site_id !== null;
  return {
    from: fromSite
      ? point(row.site_latitude, row.site_longitude)
      : point(row.seat_latitude, row.seat_longitude),
    fromStatus: fromSite ? row.site_status : row.seat_status,
    fromName: fromSite ? (row.site_name ?? 'Außenstelle') : `Firmensitz ${row.seat_city}`,
    to: point(row.property_latitude, row.property_longitude),
  };
}

const same = (a: Point | undefined, latitude: number | null, longitude: number | null) =>
  a !== undefined && a.latitude === latitude && a.longitude === longitude;

/** Route as the API shows it: valid only while start point and property are where they were. */
export function routeOf(row: RouteRow): VisitRoute {
  const { from, fromStatus, fromName, to } = ends(row);
  const base = { from: fromName, source: ROUTE_SOURCE };
  if (!to && row.property_status === 'not_found') {
    return { ...base, status: 'not_possible', reason: 'property_not_located' };
  }
  if (!from && fromStatus === 'not_found') {
    return { ...base, status: 'not_possible', reason: 'start_not_located' };
  }
  const current =
    row.route_status !== null &&
    same(from, row.route_from_latitude, row.route_from_longitude) &&
    same(to, row.route_to_latitude, row.route_to_longitude);
  if (!current) return { ...base, status: 'pending' };
  if (row.route_status === 'found' && row.route_distance_km !== null) {
    return { ...base, status: 'calculated', distanceKm: row.route_distance_km };
  }
  return { ...base, status: 'not_possible', reason: 'no_route' };
}

/**
 * Routes of the given visits, by visit id. Cancelled visits have none; after recorded billing
 * only one that was calculated, because the worker no longer calculates it.
 */
export async function loadRoutes(
  db: Kysely<Database>,
  visitIds: readonly string[],
): Promise<Map<string, VisitRoute>> {
  if (visitIds.length === 0) return new Map();
  const rows = await routeRows(db).where('v.id', 'in', visitIds).execute();
  const routes = new Map<string, VisitRoute>();
  for (const row of rows) {
    if (row.status !== 'planned') continue;
    const route = routeOf(row);
    if (row.outcome !== null && route.status === 'pending') continue;
    routes.set(row.id, route);
  }
  return routes;
}

/**
 * Calculates the distances that are missing or outdated: planned visits without recorded billing
 * whose start point and property have coordinates. Once billing is recorded, its kilometres count
 * and the route stays as it was. Throws `RoutingUnavailable` when the routing service does not
 * answer; what was calculated until then is kept. Returns the number of visits calculated.
 */
export async function refreshRoutes(
  db: Kysely<Database>,
  router: Router,
  options: { visitIds?: readonly string[]; limit?: number; now?: Date } = {},
): Promise<number> {
  const fromLatitude = sql<
    number | null
  >`case when v.start_site_id is null then le.latitude else s.latitude end`;
  const fromLongitude = sql<
    number | null
  >`case when v.start_site_id is null then le.longitude else s.longitude end`;
  let select = routeRows(db)
    .where('v.status', '=', 'planned')
    .where('v.outcome', 'is', null)
    .where('j.status', '<>', 'cancelled')
    .where('p.latitude', 'is not', null)
    .where(fromLatitude, 'is not', null)
    .where(
      sql<boolean>`(v.route_status is null
        or v.route_from_latitude is distinct from ${fromLatitude}
        or v.route_from_longitude is distinct from ${fromLongitude}
        or v.route_to_latitude is distinct from p.latitude
        or v.route_to_longitude is distinct from p.longitude)`,
    )
    .orderBy('v.planned_start')
    .limit(options.limit ?? 100);
  if (options.visitIds) {
    if (options.visitIds.length === 0) return 0;
    select = select.where('v.id', 'in', options.visitIds);
  }
  const rows = await select.execute();
  let calculated = 0;
  for (const row of rows) {
    const { from, to } = ends(row);
    if (!from || !to) continue;
    const meters = await router.distanceMeters(from, to);
    await db
      .updateTable('visit')
      .set({
        route_status: meters === null ? 'not_found' : 'found',
        route_distance_km: meters === null ? null : roundKm(meters),
        route_from_latitude: from.latitude,
        route_from_longitude: from.longitude,
        route_to_latitude: to.latitude,
        route_to_longitude: to.longitude,
        route_calculated_at: options.now ?? new Date(),
      })
      .where('id', '=', row.id)
      .execute();
    calculated += 1;
  }
  return calculated;
}
