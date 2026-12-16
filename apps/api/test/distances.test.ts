import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadRegister } from '../src/addresses/register.js';
import { buildApp } from '../src/app.js';
import {
  osrmRouter,
  roundKm,
  RoutingUnavailable,
  type Point,
  type Router,
} from '../src/distances/osrm.js';
import { loadRoutes, refreshRoutes } from '../src/distances/visits.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const seat = { street: 'Testgasse 12', postalCode: '2999', city: 'Testdorf', country: 'AT' };
const branch = { street: 'Probeweg 3', postalCode: '2998', city: 'Probedorf', country: 'AT' };
const object = { street: 'Objektgasse 5', postalCode: '2997', city: 'Objektdorf', country: 'AT' };
const OSM = '© OpenStreetMap-Mitwirkende';

/** Coordinates the address register below gives, after the conversion to WGS84. */
const SEAT = { latitude: 48.0167, longitude: 16.4597 };
const BRANCH = { latitude: 48.2084931, longitude: 16.373118 };
const OBJECT = { latitude: 48.3059, longitude: 14.2864 };

async function writeRegister(directory: string) {
  const target = join(directory, '20261001');
  await mkdir(target, { recursive: true });
  const streets = [
    'SKZ;STRASSENNAME;STRASSENNAMENZUSATZ;SZUSADRBEST;GKZ;ZUSTELLORT;ZUSTELLORT_ID',
    '"900001";"Testgasse";"";"0";"39901";"Testdorf";"1"',
    '"900002";"Probeweg";"";"0";"39902";"Probedorf";"1"',
    '"900003";"Objektgasse";"";"0";"39903";"Objektdorf";"1"',
  ];
  const header =
    'ADRCD;GKZ;OKZ;PLZ;SKZ;ZAEHLSPRENGEL;HAUSNRTEXT;HAUSNRZAHL1;HAUSNRBUCHSTABE1;HAUSNRVERBINDUNG1;HAUSNRZAHL2;HAUSNRBUCHSTABE2;HAUSNRBEREICH;HNR_ADR_ZUSAMMEN;GNRADRESSE;HOFNAME;RW;HW;EPSG;QUELLADRESSE;BESTIMMUNGSART';
  const addresses = [
    header,
    '"9000001";"39901";"99001";"2999";"900001";"001";"";"12";"";"";"";"";"";"12";"0";"";9515.50;319802.61;31256;"B";"V"',
    '"9000002";"39902";"99002";"2998";"900002";"001";"";"3";"";"";"";"";"";"3";"0";"";3046.10;341121.93;31256;"B";"V"',
    '"9000003";"39903";"99003";"2997";"900003";"001";"";"5";"";"";"";"";"";"5";"0";"";70760.41;352400.06;31255;"B";"V"',
  ];
  await writeFile(join(target, 'STRASSE.csv.gz'), gzipSync(streets.join('\n')));
  await writeFile(join(target, 'ADRESSE.csv.gz'), gzipSync(addresses.join('\n')));
  await writeFile(join(target, '.complete'), '');
}

/** Stand-in for OSRM: answers with the next distance, `null` for no route, or is down. */
function fakeRouter() {
  const calls: { from: Point; to: Point }[] = [];
  const state = { meters: 23_500 as number | null, down: false };
  const router: Router = {
    async distanceMeters(from, to) {
      if (state.down) throw new RoutingUnavailable('TimeoutError');
      calls.push({ from, to });
      return state.meters;
    },
  };
  return { router, calls, state };
}

interface Route {
  status: string;
  distanceKm?: number;
  reason?: string;
  from: string;
  source: string;
}
interface Visit {
  id: string;
  version: number;
  route?: Route;
}

describe('Kilometer vom Routendienst', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let directory: string;
  let technician: string;
  let fake: ReturnType<typeof fakeRouter>;
  let entity: { id: string; sites: { id: string }[] };
  let propertyId: string;
  let jobId: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    technician = (
      await database.db
        .selectFrom('app_user')
        .select('id')
        .where('username', '=', 'techniker')
        .executeTakeFirstOrThrow()
    ).id;
    fake = fakeRouter();
    app = buildApp({ db: database.db, verifyToken: signer.verifier, router: fake.router });
    as = requestAs(app, signer);
    directory = await mkdtemp(join(tmpdir(), 'distances-'));
    await writeRegister(directory);
    await loadRegister(database.db, directory, { info: () => {} });
    entity = (
      await as('admin', 'POST', '/legal-entities', {
        name: 'Beispiel Kanalservice e.U.',
        legalForm: 'sole_proprietorship',
        address: seat,
        defaultPaymentTermDays: 14,
        isDefault: true,
        vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
        bankAccounts: [],
        sites: [{ name: 'Außenstelle Probedorf', address: branch }],
      })
    ).json() as typeof entity;
    const customer = (
      await as('dispatcher', 'POST', '/customers', {
        type: 'private',
        lastName: 'Mieterin',
        billingAddress: object,
        phones: [],
        collectiveInvoice: false,
        purchaseOrderRequired: false,
        contacts: [],
      })
    ).json() as { id: string };
    propertyId = (
      (await as('dispatcher', 'POST', '/properties', { address: object, units: [] })).json() as {
        id: string;
      }
    ).id;
    jobId = (
      (
        await as('dispatcher', 'POST', '/jobs', {
          clientId: customer.id,
          billToId: customer.id,
          propertyId,
          problemArea: 'kitchen',
          description: 'Abfluss verstopft',
          urgency: 'normal',
          channel: 'phone',
        })
      ).json() as { id: string }
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
    await rm(directory, { recursive: true, force: true });
  });

  const plan = async (patch: object = {}) => {
    const response = await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
      plannedStart: '2026-12-14T07:00:00Z',
      durationMinutes: 90,
      crewIds: [technician],
      leadTechnicianId: technician,
      ...patch,
    });
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/jobs/{jobId}/visits', 'post', response);
    return response.json() as Visit;
  };
  const moveProperty = (point: { latitude: number; longitude: number }) =>
    database.db.updateTable('property').set(point).where('id', '=', propertyId).execute();
  const routeOf = async (visitId: string) =>
    (await loadRoutes(database.db, [visitId])).get(visitId);

  it('rundet kaufmännisch auf ganze Kilometer', () => {
    expect(roundKm(0)).toBe(0);
    expect(roundKm(499.4)).toBe(0);
    expect(roundKm(499.5)).toBe(1);
    expect(roundKm(23_499.4)).toBe(23);
    expect(roundKm(23_500)).toBe(24);
    expect(roundKm(23_999.9)).toBe(24);
  });

  it('berechnet die Kilometer beim Planen ab dem Firmensitz, für Disposition und App', async () => {
    const visit = await plan();

    expect(visit.route).toEqual({
      status: 'calculated',
      distanceKm: 24,
      from: 'Firmensitz Testdorf',
      source: OSM,
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.from.latitude).toBeCloseTo(SEAT.latitude, 4);
    expect(fake.calls[0]!.from.longitude).toBeCloseTo(SEAT.longitude, 4);
    expect(fake.calls[0]!.to.latitude).toBeCloseTo(OBJECT.latitude, 4);
    expect(fake.calls[0]!.to.longitude).toBeCloseTo(OBJECT.longitude, 4);

    const list = await as('dispatcher', 'GET', `/jobs/${jobId}/visits`);
    expectMatchesContract('/jobs/{jobId}/visits', 'get', list);
    expect((list.json() as { items: Visit[] }).items[0]!.route?.distanceKm).toBe(24);

    const mine = await as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z',
    );
    expect(mine.statusCode).toBe(200);
    expectMatchesContract('/my-visits', 'get', mine);
    expect((mine.json() as { items: Visit[] }).items[0]!.route).toEqual(visit.route);
  });

  it('rechnet ab der Außenstelle neu, wenn der Disponent sie wählt, ohne es im Verlauf zu melden', async () => {
    const visit = await plan();
    fake.state.meters = 41_200;
    const changed = await as('dispatcher', 'PUT', `/visits/${visit.id}`, {
      plannedStart: '2026-12-14T07:00:00Z',
      durationMinutes: 90,
      crewIds: [technician],
      leadTechnicianId: technician,
      startSiteId: entity.sites[0]!.id,
      version: visit.version,
    });
    expect(changed.statusCode).toBe(200);
    expect((changed.json() as Visit).route).toEqual({
      status: 'calculated',
      distanceKm: 41,
      from: 'Außenstelle Probedorf',
      source: OSM,
    });
    expect(fake.calls[1]!.from.latitude).toBeCloseTo(BRANCH.latitude, 4);

    const audit = await database.db
      .selectFrom('audit_log')
      .select('changes')
      .where('entity_id', '=', visit.id)
      .where('action', '=', 'visit.updated')
      .executeTakeFirstOrThrow();
    expect(Object.keys(audit.changes as object)).not.toContain('route');
  });

  it('plant auch ohne Routendienst; der Worker rechnet nach, sobald er wieder antwortet', async () => {
    fake.state.down = true;
    const visit = await plan();
    expect(visit.route).toEqual({ status: 'pending', from: 'Firmensitz Testdorf', source: OSM });

    await expect(refreshRoutes(database.db, fake.router)).rejects.toBeInstanceOf(
      RoutingUnavailable,
    );
    fake.state.down = false;
    expect(await refreshRoutes(database.db, fake.router)).toBe(1);
    expect((await routeOf(visit.id))?.distanceKm).toBe(24);
    // Nichts mehr offen: keine weitere Anfrage an den Routendienst.
    expect(await refreshRoutes(database.db, fake.router)).toBe(0);
  });

  it('rechnet neu, wenn das Objekt woanders liegt', async () => {
    const visit = await plan();
    await moveProperty({ latitude: 48.1, longitude: 16.2 });
    expect((await routeOf(visit.id))?.status).toBe('pending');

    fake.state.meters = 12_000;
    expect(await refreshRoutes(database.db, fake.router)).toBe(1);
    expect(await routeOf(visit.id)).toEqual({
      status: 'calculated',
      distanceKm: 12,
      from: 'Firmensitz Testdorf',
      source: OSM,
    });
  });

  it('sagt, warum es keine Kilometer gibt, und fragt dann nicht immer wieder', async () => {
    fake.state.meters = null;
    const noRoad = await plan();
    expect(noRoad.route).toEqual({
      status: 'not_possible',
      reason: 'no_route',
      from: 'Firmensitz Testdorf',
      source: OSM,
    });
    expect(await refreshRoutes(database.db, fake.router)).toBe(0);

    await database.db
      .updateTable('property')
      .set({ latitude: null, longitude: null, location_status: 'not_found' })
      .where('id', '=', propertyId)
      .execute();
    expect((await routeOf(noRoad.id))?.reason).toBe('property_not_located');
    expect(await refreshRoutes(database.db, fake.router)).toBe(0);
    expect(fake.calls).toHaveLength(1);
  });

  it('lässt die Strecke nach erfasster Abrechnung und bei abgesagten Einsätzen in Ruhe', async () => {
    const billed = await plan();
    await database.db
      .updateTable('visit')
      .set({ outcome: 'success', distance_km: 30 })
      .where('id', '=', billed.id)
      .execute();
    await moveProperty({ latitude: 48.1, longitude: 16.2 });

    expect(await refreshRoutes(database.db, fake.router)).toBe(0);
    // Veraltet und nicht mehr berechnet: keine Angabe statt „wird berechnet“.
    expect(await routeOf(billed.id)).toBeUndefined();

    const cancelled = await plan({ plannedStart: '2026-12-15T07:00:00Z' });
    await as('dispatcher', 'POST', `/visits/${cancelled.id}/cancel`, {});
    expect(await routeOf(cancelled.id)).toBeUndefined();
  });
});

describe('OSRM-Anbindung', () => {
  let server: Server;
  let base: string;
  let answer: { status: number; body: unknown };
  let lastUrl = '';

  beforeEach(async () => {
    server = createServer((request, response) => {
      lastUrl = request.url ?? '';
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('fragt nur Koordinaten ab, Länge vor Breite, und liest die Strecke in Metern', async () => {
    answer = {
      status: 200,
      body: { code: 'Ok', routes: [{ distance: 27_345.6, duration: 1500 }] },
    };
    const meters = await osrmRouter(base).distanceMeters(SEAT, BRANCH);
    expect(meters).toBe(27_345.6);
    expect(lastUrl).toBe(
      '/route/v1/driving/16.4597000,48.0167000;16.3731180,48.2084931?overview=false&alternatives=false&steps=false',
    );
  });

  it('kennt keine Straßenverbindung und einen nicht erreichbaren Dienst auseinander', async () => {
    answer = { status: 400, body: { code: 'NoRoute', message: 'Impossible route' } };
    expect(await osrmRouter(base).distanceMeters(SEAT, BRANCH)).toBeNull();
    answer = { status: 400, body: { code: 'NoSegment', message: 'Could not find a segment' } };
    expect(await osrmRouter(base).distanceMeters(SEAT, BRANCH)).toBeNull();
    answer = { status: 500, body: { code: 'InternalError' } };
    await expect(osrmRouter(base).distanceMeters(SEAT, BRANCH)).rejects.toBeInstanceOf(
      RoutingUnavailable,
    );
    await expect(
      osrmRouter('http://127.0.0.1:9/', 500).distanceMeters(SEAT, BRANCH),
    ).rejects.toBeInstanceOf(RoutingUnavailable);
  });
});
