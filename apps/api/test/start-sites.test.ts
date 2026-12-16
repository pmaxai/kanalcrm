import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadRegister, refreshLocations } from '../src/addresses/register.js';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const seat = { street: 'Testgasse 12', postalCode: '2999', city: 'Testdorf', country: 'AT' };
const branch = { street: 'Probeweg 3', postalCode: '2998', city: 'Probedorf', country: 'AT' };
const entity = {
  name: 'Beispiel Kanalservice e.U.',
  legalForm: 'sole_proprietorship',
  address: seat,
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
  bankAccounts: [],
};
const SOURCE = '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026';

/** Address register with the seat and the branch office, in the format of the BEV. */
async function writeRegister(directory: string) {
  const target = join(directory, '20261001');
  await mkdir(target, { recursive: true });
  const streets = [
    'SKZ;STRASSENNAME;STRASSENNAMENZUSATZ;SZUSADRBEST;GKZ;ZUSTELLORT;ZUSTELLORT_ID',
    '"900001";"Testgasse";"";"0";"39901";"Testdorf";"1"',
    '"900002";"Probeweg";"";"0";"39902";"Probedorf";"1"',
  ];
  const header =
    'ADRCD;GKZ;OKZ;PLZ;SKZ;ZAEHLSPRENGEL;HAUSNRTEXT;HAUSNRZAHL1;HAUSNRBUCHSTABE1;HAUSNRVERBINDUNG1;HAUSNRZAHL2;HAUSNRBUCHSTABE2;HAUSNRBEREICH;HNR_ADR_ZUSAMMEN;GNRADRESSE;HOFNAME;RW;HW;EPSG;QUELLADRESSE;BESTIMMUNGSART';
  const addresses = [
    header,
    '"9000001";"39901";"99001";"2999";"900001";"001";"";"12";"";"";"";"";"";"12";"0";"";9515.50;319802.61;31256;"B";"V"',
    '"9000002";"39902";"99002";"2998";"900002";"001";"";"3";"";"";"";"";"";"3";"0";"";3046.10;341121.93;31256;"B";"V"',
  ];
  await writeFile(join(target, 'STRASSE.csv.gz'), gzipSync(streets.join('\n')));
  await writeFile(join(target, 'ADRESSE.csv.gz'), gzipSync(addresses.join('\n')));
  await writeFile(join(target, '.complete'), '');
}

interface Site {
  id: string;
  name: string;
  location: { status: string };
  archivedAt?: string;
}
interface Entity {
  id: string;
  version: number;
  location: { status: string; latitude?: number; source?: string };
  sites: Site[];
}

describe('Außenstellen und Startpunkt', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let directory: string;
  let technician: string;
  let jobBody: Record<string, unknown>;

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
    app = buildApp({ db: database.db, verifyToken: signer.verifier });
    as = requestAs(app, signer);
    directory = await mkdtemp(join(tmpdir(), 'start-sites-'));
    await writeRegister(directory);
    await loadRegister(database.db, directory, { info: () => {} });
    const customer = (
      await as('dispatcher', 'POST', '/customers', {
        type: 'private',
        lastName: 'Mieterin',
        billingAddress: seat,
        phones: [],
        collectiveInvoice: false,
        purchaseOrderRequired: false,
        contacts: [],
      })
    ).json() as { id: string };
    const property = (
      await as('dispatcher', 'POST', '/properties', { address: seat, units: [] })
    ).json() as { id: string };
    jobBody = {
      clientId: customer.id,
      billToId: customer.id,
      propertyId: property.id,
      problemArea: 'kitchen',
      description: 'Abfluss verstopft',
      urgency: 'normal',
      channel: 'phone',
    };
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
    await rm(directory, { recursive: true, force: true });
  });

  const createEntity = async (body: object = entity) => {
    const response = await as('admin', 'POST', '/legal-entities', body);
    expect(response.statusCode).toBe(201);
    expectMatchesContract('/legal-entities', 'post', response);
    return response.json() as Entity;
  };
  const update = (current: Entity, patch: object) =>
    as('admin', 'PUT', `/legal-entities/${current.id}`, {
      ...entity,
      version: current.version,
      ...patch,
    });
  const newJob = async () =>
    ((await as('dispatcher', 'POST', '/jobs', jobBody)).json() as { id: string }).id;
  const visit = (patch: object = {}) => ({
    plannedStart: '2026-12-14T07:00:00Z',
    durationMinutes: 90,
    crewIds: [technician],
    leadTechnicianId: technician,
    ...patch,
  });
  const pointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);

  it('legt Außenstellen an, ändert, archiviert und sucht ihre Lage', async () => {
    const created = await createEntity({
      ...entity,
      sites: [{ name: 'Außenstelle Probedorf', address: branch }],
    });
    expect(created.location).toEqual({
      status: 'found',
      latitude: expect.closeTo(48.0167, 6),
      longitude: expect.closeTo(16.4597, 6),
      source: SOURCE,
    });
    expect(created.sites).toEqual([
      {
        id: expect.any(String),
        name: 'Außenstelle Probedorf',
        address: branch,
        location: {
          status: 'found',
          latitude: expect.closeTo(48.2084931, 6),
          longitude: expect.closeTo(16.373118, 6),
          source: SOURCE,
        },
      },
    ]);
    const [probedorf] = created.sites as [Site];

    const changed = await update(created, {
      sites: [
        { id: probedorf.id, name: 'Stützpunkt Probedorf', address: branch, archived: true },
        { name: 'Außenstelle Nirgendwo', address: { ...branch, street: 'Probeweg 99' } },
      ],
    });
    expect(changed.statusCode).toBe(200);
    expectMatchesContract('/legal-entities/{legalEntityId}', 'put', changed);
    const after = changed.json() as Entity;
    expect(after.sites.map((site) => [site.name, site.location.status, !!site.archivedAt])).toEqual(
      [
        ['Stützpunkt Probedorf', 'found', true],
        ['Außenstelle Nirgendwo', 'not_found', false],
      ],
    );

    // Ohne das Feld bleiben die Außenstellen, wie sie sind.
    const kept = await update(after, {});
    expect((kept.json() as Entity).sites).toHaveLength(2);

    // Eine fremde Kennung gibt es nicht.
    const foreign = await update(kept.json() as Entity, {
      sites: [{ id: '00000000-0000-4000-8000-000000000999', name: 'X', address: branch }],
    });
    expect(foreign.statusCode).toBe(400);
    expect(pointers(foreign)).toEqual(['/sites/0/id']);
  });

  it('sucht Firmensitz und Außenstellen nach, sobald das Adressregister neu da ist', async () => {
    await database.db.deleteFrom('address_register').execute();
    const created = await createEntity({
      ...entity,
      sites: [{ name: 'Außenstelle Probedorf', address: branch }],
    });
    expect(created.location).toEqual({ status: 'pending' });
    expect(created.sites[0]?.location).toEqual({ status: 'pending' });

    await database.db.deleteFrom('address_point').execute();
    await loadRegister(database.db, directory, { info: () => {} });
    // Firmensitz und Außenstelle; das Objekt kennt diesen Stichtag schon.
    expect(await refreshLocations(database.db)).toBe(2);
    const loaded = (await as('admin', 'GET', `/legal-entities/${created.id}`)).json() as Entity;
    expect(loaded.location.status).toBe('found');
    expect(loaded.sites[0]?.location.status).toBe('found');
  });

  it('plant Einsätze ab Firmensitz oder Außenstelle und prüft die Wahl', async () => {
    const created = await createEntity({
      ...entity,
      sites: [
        { name: 'Außenstelle Probedorf', address: branch },
        { name: 'Alte Garage', address: branch, archived: true },
      ],
    });
    const [probedorf, garage] = created.sites as [Site, Site];
    const other = await createEntity({
      ...entity,
      name: 'Andere Kanal GmbH',
      isDefault: false,
      sites: [{ name: 'Fremde Außenstelle', address: branch }],
    });
    const jobId = await newJob();

    const fromSeat = await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, visit());
    expect(fromSeat.statusCode).toBe(201);
    expect(fromSeat.json()).not.toHaveProperty('startSite');

    const fromBranch = await as(
      'dispatcher',
      'POST',
      `/jobs/${jobId}/visits`,
      visit({ plannedStart: '2026-12-15T07:00:00Z', startSiteId: probedorf.id }),
    );
    expect(fromBranch.statusCode).toBe(201);
    expectMatchesContract('/jobs/{jobId}/visits', 'post', fromBranch);
    const planned = fromBranch.json() as { id: string; version: number; startSite?: object };
    expect(planned.startSite).toEqual({ id: probedorf.id, name: 'Außenstelle Probedorf' });

    for (const siteId of [garage.id, other.sites[0]?.id ?? '']) {
      const refused = await as(
        'dispatcher',
        'POST',
        `/jobs/${jobId}/visits`,
        visit({ plannedStart: '2026-12-16T07:00:00Z', startSiteId: siteId }),
      );
      expect(refused.statusCode).toBe(400);
      expect(pointers(refused)).toEqual(['/startSiteId']);
    }

    // Eine inzwischen archivierte Außenstelle bleibt, wo sie gewählt ist.
    const current = (await as('admin', 'GET', `/legal-entities/${created.id}`)).json() as Entity;
    await update(current, {
      sites: [
        { id: probedorf.id, name: 'Außenstelle Probedorf', address: branch, archived: true },
        { id: garage.id, name: 'Alte Garage', address: branch, archived: true },
      ],
    });
    const moved = await as(
      'dispatcher',
      'PUT',
      `/visits/${planned.id}`,
      visit({
        plannedStart: '2026-12-15T08:00:00Z',
        startSiteId: probedorf.id,
        version: planned.version,
      }),
    );
    expect(moved.statusCode).toBe(200);

    // Eine Außenstelle, von der ein Einsatz startet, lässt sich nicht entfernen.
    const latest = (await as('admin', 'GET', `/legal-entities/${created.id}`)).json() as Entity;
    const removed = await update(latest, { sites: [] });
    expect(removed.statusCode).toBe(400);
    expect(pointers(removed)).toEqual(['/sites']);

    // Zurück zum Firmensitz; der Verlauf nennt den Startpunkt.
    const back = await as(
      'dispatcher',
      'PUT',
      `/visits/${planned.id}`,
      visit({
        plannedStart: '2026-12-15T08:00:00Z',
        version: (moved.json() as { version: number }).version,
      }),
    );
    expect(back.statusCode).toBe(200);
    expect(back.json()).not.toHaveProperty('startSite');
    const history = (await as('dispatcher', 'GET', `/jobs/${jobId}/history`)).json() as {
      items: { action: string; fields?: string[] }[];
    };
    expect(
      history.items.filter((entry) => entry.fields?.includes('startSite')).length,
    ).toBeGreaterThan(0);
  });
});
