import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { splitLine } from '../src/addresses/bev.js';
import { mgiToWgs84 } from '../src/addresses/mgi.js';
import { streetCandidates, streetKey } from '../src/addresses/normalize.js';
import {
  attribution,
  loadRegister,
  locate,
  refreshPropertyLocations,
} from '../src/addresses/register.js';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

const quiet = { info: () => {} };

describe('Straßennamen und Hausnummern', () => {
  it('liest Schreibweisen gleich', () => {
    const key = streetKey('Dr.-Karl-Renner-Straße');
    expect(streetKey('Dr. Karl Renner Str.')).toBe(key);
    expect(streetKey('dr karl renner strasse')).toBe(key);
    expect(streetKey('Dr.-Karl-Renner-Str')).toBe(key);
    expect(streetKey('Sankt-Veit-Gasse')).toBe(streetKey('St. Veit-Gasse'));
    expect(streetKey('Mühlgasse')).toBe('muehlgasse');
    expect(streetKey('Straßäcker')).toBe('strassaecker');
    // "Str" nur am Wortende ist eine Abkürzung.
    expect(streetKey('Strobelgasse')).toBe('strobelgasse');
  });

  it('trennt Straße und Hausnummer, auch mit Zahlen im Straßennamen', () => {
    expect(streetCandidates('Hauptstraße 12a/3/5')).toEqual([
      { street: 'Hauptstraße', houseNumber: 12, houseLetter: 'a' },
    ]);
    expect(streetCandidates('Hauptstraße 12 Stiege 2 Top 7')[2]).toEqual({
      street: 'Hauptstraße',
      houseNumber: 12,
      houseLetter: '',
    });
    expect(streetCandidates('Straße des 1. Mai 5')).toEqual([
      { street: 'Straße des 1. Mai', houseNumber: 5, houseLetter: '' },
      { street: 'Straße des', houseNumber: 1, houseLetter: '' },
    ]);
    expect(streetCandidates('Am Anger 3 B')).toEqual([
      { street: 'Am Anger', houseNumber: 3, houseLetter: 'b' },
    ]);
    expect(streetCandidates('Hauptplatz 1-3, Top 4')[1]).toEqual({
      street: 'Hauptplatz',
      houseNumber: 1,
      houseLetter: '',
    });
    expect(streetCandidates('Kellergasse')).toEqual([]);
  });
});

describe('Umrechnung der Koordinaten', () => {
  // Erwartete Werte aus PROJ (pyproj 3.7), EPSG 3125x nach EPSG 4326.
  it.each([
    [31256, 3046.1, 341121.93, 48.2084931, 16.373118],
    [31256, 9515.5, 319802.61, 48.0167, 16.4597],
    [31255, 70760.41, 352400.06, 48.3059, 14.2864],
    [31254, 80213.05, 237181.11, 47.2686, 11.393],
  ])('EPSG %i: %d / %d', (epsg, easting, northing, latitude, longitude) => {
    const position = mgiToWgs84(epsg, easting, northing);
    expect(position?.latitude).toBeCloseTo(latitude, 6);
    expect(position?.longitude).toBeCloseTo(longitude, 6);
  });

  it('kennt nur die Gauß-Krüger-Streifen des Adressregisters', () => {
    expect(mgiToWgs84(4326, 16, 48)).toBeUndefined();
  });
});

describe('Format des BEV', () => {
  it('liest Anführungszeichen und leere Felder', () => {
    expect(splitLine('"1";"Kellergasse ""Moorberg""";;"x;y";12.50')).toEqual([
      '1',
      'Kellergasse "Moorberg"',
      '',
      'x;y',
      '12.50',
    ]);
  });
});

/** Erfundene Daten im Format „Adresse Relationale Tabellen – Stichtagsdaten“ (V1.5). */
const STREETS = [
  'SKZ;STRASSENNAME;STRASSENNAMENZUSATZ;SZUSADRBEST;GKZ;ZUSTELLORT;ZUSTELLORT_ID',
  '"900001";"Testgasse";"";"0";"39901";"Testdorf";"1"',
  '"900002";"Dr.-Erfunden-Straße";"";"0";"39901";"Testdorf";"1"',
  '"900003";"Straße des 1. Mai";"";"0";"39901";"Testdorf";"1"',
];
const HEADER =
  'ADRCD;GKZ;OKZ;PLZ;SKZ;ZAEHLSPRENGEL;HAUSNRTEXT;HAUSNRZAHL1;HAUSNRBUCHSTABE1;HAUSNRVERBINDUNG1;HAUSNRZAHL2;HAUSNRBUCHSTABE2;HAUSNRBEREICH;HNR_ADR_ZUSAMMEN;GNRADRESSE;HOFNAME;RW;HW;EPSG;QUELLADRESSE;BESTIMMUNGSART';
const address = (
  id: string,
  skz: string,
  number: string,
  letter: string,
  rw: string,
  hw: string,
  epsg = '31256',
) =>
  `"${id}";"39901";"99001";"2999";"${skz}";"001";"";"${number}";"${letter}";"";"";"";"";"${number}${letter}";"0";"";${rw};${hw};${epsg};"B";"V"`;
const ADDRESSES = [
  HEADER,
  address('9000001', '900001', '12', '', '3046.10', '341121.93'),
  address('9000002', '900001', '12', 'A', '9515.50', '319802.61'),
  address('9000003', '900002', '7', '', '3046.10', '341121.93'),
  address('9000004', '900003', '5', '', '9515.50', '319802.61'),
  // Ohne Hausnummer, Koordinate ungültig, unbekannter Streifen, unbekannte Straße: bleiben weg.
  address('9000005', '900001', '', '', '3046.10', '341121.93'),
  address('9000006', '900001', '14', '', '##########', '##########'),
  address('9000007', '900001', '16', '', '3046.10', '341121.93', '4326'),
  address('9000008', '999999', '1', '', '3046.10', '341121.93'),
];

async function writeRelease(directory: string, release: string, rows = ADDRESSES, done = true) {
  const target = join(directory, release);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'STRASSE.csv.gz'), gzipSync(`﻿${STREETS.join('\r\n')}\r\n`));
  await writeFile(join(target, 'ADRESSE.csv.gz'), gzipSync(`${rows.join('\r\n')}\r\n`));
  if (done) await writeFile(join(target, '.complete'), '');
}

const testdorf = (street: string, postalCode = '2999', country = 'AT') => ({
  street,
  postalCode,
  city: 'Testdorf',
  country,
});

describe('Adressregister im CRM', () => {
  let database: TestDatabase;
  let directory: string;

  beforeEach(async () => {
    database = await createMigratedDatabase();
    directory = await mkdtemp(join(tmpdir(), 'address-register-'));
  });
  afterEach(async () => {
    await database.drop();
    await rm(directory, { recursive: true, force: true });
  });

  it('lädt den neuesten vollständigen Stichtag und nur einmal', async () => {
    const db = database.db;
    expect(await loadRegister(db, directory, quiet)).toBe('missing');
    expect(await locate(db, testdorf('Testgasse 12'))).toEqual({ status: 'pending' });

    await writeRelease(directory, '20260401');
    // Unvollständig kopiert: zählt noch nicht.
    await writeRelease(directory, '20261001', ADDRESSES, false);
    expect(await loadRegister(db, directory, quiet, 2)).toBe('loaded');
    const register = await db.selectFrom('address_register').selectAll().executeTakeFirstOrThrow();
    expect(register).toMatchObject({
      dataset: '20260401-1',
      reference_date: '2026-04-01',
      address_count: 4,
    });
    expect(attribution(register.dataset)).toBe(
      '© Österreichisches Adressregister, Stichtagsdaten vom 01.04.2026',
    );
    expect(await loadRegister(db, directory, quiet)).toBe('current');

    // Der neue Stichtag ersetzt den alten vollständig.
    await writeFile(join(directory, '20261001', '.complete'), '');
    expect(await loadRegister(db, directory, quiet)).toBe('loaded');
    const datasets = await db.selectFrom('address_point').select('dataset').distinct().execute();
    expect(datasets).toEqual([{ dataset: '20261001-1' }]);
  });

  it('findet Adressen nach Postleitzahl, Straße und Hausnummer', async () => {
    const db = database.db;
    await writeRelease(directory, '20261001');
    await loadRegister(db, directory, quiet);

    const stephansplatz = { latitude: 48.2084931, longitude: 16.373118 };
    const moosbrunn = { latitude: 48.0167, longitude: 16.4597 };
    const found = async (street: string, postalCode?: string) => {
      const location = await locate(db, testdorf(street, postalCode));
      return location.status === 'found'
        ? { latitude: location.latitude, longitude: location.longitude }
        : location.status;
    };
    const near = (expected: { latitude: number; longitude: number }) => ({
      latitude: expect.closeTo(expected.latitude, 6),
      longitude: expect.closeTo(expected.longitude, 6),
    });

    expect(await found('Testgasse 12')).toEqual(near(stephansplatz));
    expect(await found('Testgasse 12a/Top 3')).toEqual(near(moosbrunn));
    // Buchstabe, den es nicht gibt: die Hausnummer ohne Buchstaben.
    expect(await found('Testgasse 12c')).toEqual(near(stephansplatz));
    expect(await found('Dr. Erfunden Str. 7, Stiege 2')).toEqual(near(stephansplatz));
    expect(await found('Straße des 1. Mai 5')).toEqual(near(moosbrunn));
    expect(await found('Testgasse 13')).toBe('not_found');
    expect(await found('Testgasse 14')).toBe('not_found');
    expect(await found('Testgasse 12', '2998')).toBe('not_found');
    expect((await locate(db, testdorf('Testgasse 12', '2999', 'DE'))).status).toBe('not_found');
  });
});

describe('Lage der Objekte', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let directory: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    app = buildApp({ db: database.db, verifyToken: signer.verifier });
    as = requestAs(app, signer);
    directory = await mkdtemp(join(tmpdir(), 'address-register-'));
    await writeRelease(directory, '20261001');
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
    await rm(directory, { recursive: true, force: true });
  });

  const create = (street: string) =>
    as('dispatcher', 'POST', '/properties', { address: testdorf(street), units: [] });

  it('sucht die Lage beim Anlegen und Ändern', async () => {
    await loadRegister(database.db, directory, quiet);
    const created = await create('Testgasse 12');
    expect(created.statusCode).toBe(201);
    expectMatchesContract('/properties', 'post', created);
    const property = created.json() as { id: string; version: number; location: object };
    expect(property.location).toEqual({
      status: 'found',
      latitude: expect.closeTo(48.2084931, 6),
      longitude: expect.closeTo(16.373118, 6),
      source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
    });

    const changed = await as('dispatcher', 'PUT', `/properties/${property.id}`, {
      address: testdorf('Testgasse 99'),
      units: [],
      version: property.version,
    });
    expect(changed.statusCode).toBe(200);
    expectMatchesContract('/properties/{propertyId}', 'put', changed);
    expect((changed.json() as { location: object }).location).toEqual({
      status: 'not_found',
      source: '© Österreichisches Adressregister, Stichtagsdaten vom 01.10.2026',
    });
  });

  it('sucht Objekte nach, sobald das Adressregister da ist', async () => {
    const { id } = (await create('Testgasse 12')).json() as { id: string };
    const before = await as('dispatcher', 'GET', `/properties/${id}`);
    expectMatchesContract('/properties/{propertyId}', 'get', before);
    expect((before.json() as { location: object }).location).toEqual({ status: 'pending' });

    await loadRegister(database.db, directory, quiet);
    expect(await refreshPropertyLocations(database.db)).toBe(1);
    expect(await refreshPropertyLocations(database.db)).toBe(0);
    const after = (await as('dispatcher', 'GET', `/properties/${id}`)).json() as {
      location: { status: string };
    };
    expect(after.location.status).toBe('found');

    // Ein neuer Stichtag: alle Objekte noch einmal.
    await writeRelease(directory, '20270401');
    await loadRegister(database.db, directory, quiet);
    expect(await refreshPropertyLocations(database.db)).toBe(1);
  });
});
