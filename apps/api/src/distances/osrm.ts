/** A point in WGS84, as the address register gives it. */
export interface Point {
  latitude: number;
  longitude: number;
}

/** One-way road distance between two points. */
export interface Router {
  /** Metres of the fastest route by car; `null` when there is no route between the points. */
  distanceMeters(from: Point, to: Point): Promise<number | null>;
}

/** The routing service did not answer usefully; try again later. */
export class RoutingUnavailable extends Error {
  override name = 'RoutingUnavailable';
}

/** Attribution the OpenStreetMap licence (ODbL) asks for wherever the distances are shown. */
export const ROUTE_SOURCE = '© OpenStreetMap-Mitwirkende';

/** Commercial rounding to whole kilometres (PO decision, 16.12.2026): from 500 m up. */
export function roundKm(meters: number): number {
  return Math.floor((Math.round(meters) + 500) / 1000);
}

const coordinate = (point: Point) => `${point.longitude.toFixed(7)},${point.latitude.toFixed(7)}`;

/**
 * OSRM in the private network (image `routing`, ADR 0021). Only coordinates go there, never
 * addresses. `NoRoute` and `NoSegment` mean there is no road between the points; everything else
 * counts as unavailable.
 */
export function osrmRouter(baseUrl: string, timeoutMs = 3000): Router {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    async distanceMeters(from, to) {
      const url =
        `${base}/route/v1/driving/${coordinate(from)};${coordinate(to)}` +
        '?overview=false&alternatives=false&steps=false';
      let response: Response;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        throw new RoutingUnavailable((error as Error).name);
      }
      const body = (await response.json().catch(() => null)) as {
        code?: unknown;
        routes?: { distance?: unknown }[];
      } | null;
      if (body?.code === 'NoRoute' || body?.code === 'NoSegment') return null;
      const distance = body?.routes?.[0]?.distance;
      if (!response.ok || body?.code !== 'Ok' || typeof distance !== 'number') {
        throw new RoutingUnavailable(`HTTP ${response.status}`);
      }
      return distance;
    },
  };
}
