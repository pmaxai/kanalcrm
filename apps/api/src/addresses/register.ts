import { readdir, stat } from 'node:fs/promises';
import type { Insertable, Kysely, Transaction } from 'kysely';
import type { AddressPointTable, Database } from '../db/schema.js';
import { addressPoints } from './bev.js';
import { streetCandidates, streetKey } from './normalize.js';

type Db = Kysely<Database> | Transaction<Database>;

/**
 * Version of the import itself. Raise it when streetKey() or the reading of the files changes:
 * the worker then loads the same release again, and properties are looked up anew.
 */
export const IMPORT_VERSION = 1;

/** Where the image `address-register` puts the releases: one directory per Stichtag (YYYYMMDD). */
export const DEFAULT_REGISTER_DIR = '/data/address-register';

/** "20261001-1" → "2026-10-01" */
export function referenceDate(dataset: string): string {
  return `${dataset.slice(0, 4)}-${dataset.slice(4, 6)}-${dataset.slice(6, 8)}`;
}

/** The required credit line of the BEV, with the Stichtag of the data used. */
export function attribution(dataset: string): string {
  const [year, month, day] = referenceDate(dataset).split('-');
  return `© Österreichisches Adressregister, Stichtagsdaten vom ${day}.${month}.${year}`;
}

/** Newest complete release in the directory, if any. */
export async function newestRelease(directory: string): Promise<string | undefined> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return undefined;
  }
  const releases = [];
  for (const name of names.filter((entry) => /^\d{8}$/.test(entry))) {
    const complete = await stat(`${directory}/${name}/.complete`).then(
      () => true,
      () => false,
    );
    if (complete) releases.push(name);
  }
  return releases.sort().at(-1);
}

export interface LoadLog {
  info(details: Record<string, unknown>, message: string): void;
}

/**
 * Loads the newest release beside the current one and then switches over, so lookups never see a
 * half-loaded register. Does nothing if that release is loaded already.
 */
export async function loadRegister(
  db: Kysely<Database>,
  directory: string,
  log: LoadLog,
  batchSize = 2000,
): Promise<'loaded' | 'current' | 'missing'> {
  const release = await newestRelease(directory);
  if (!release) return 'missing';
  const dataset = `${release}-${IMPORT_VERSION}`;
  const current = await db.selectFrom('address_register').select('dataset').executeTakeFirst();
  if (current?.dataset === dataset) return 'current';

  log.info({ dataset }, 'loading address register');
  // Left over from an interrupted load.
  await db.deleteFrom('address_point').where('dataset', '=', dataset).execute();
  let count = 0;
  let batch: Insertable<AddressPointTable>[] = [];
  const flush = async () => {
    if (batch.length === 0) return;
    await db.insertInto('address_point').values(batch).execute();
    count += batch.length;
    batch = [];
  };
  for await (const point of addressPoints(`${directory}/${release}`)) {
    batch.push({
      dataset,
      postal_code: point.postalCode,
      street_key: point.streetKey,
      house_number: point.houseNumber,
      house_letter: point.houseLetter,
      latitude: point.latitude,
      longitude: point.longitude,
    });
    if (batch.length >= batchSize) await flush();
  }
  await flush();

  await db.transaction().execute(async (trx) => {
    await trx.deleteFrom('address_register').execute();
    await trx
      .insertInto('address_register')
      .values({ dataset, reference_date: referenceDate(dataset), address_count: count })
      .execute();
  });
  await db.deleteFrom('address_point').where('dataset', '<>', dataset).execute();
  log.info({ dataset, count }, 'address register loaded');
  return 'loaded';
}

export type Location =
  | { status: 'pending' }
  | { status: 'not_found'; dataset: string }
  | { status: 'found'; dataset: string; latitude: number; longitude: number };

/**
 * Coordinates of an Austrian address from the register: postcode, street and house number must
 * match. With a letter ("12a") the same letter wins, then the number alone. Never sends the
 * address anywhere.
 */
export async function locate(
  db: Db,
  address: { street: string; postalCode: string; country: string },
): Promise<Location> {
  const register = await db.selectFrom('address_register').select('dataset').executeTakeFirst();
  if (!register) return { status: 'pending' };
  const { dataset } = register;
  if (address.country !== 'AT') return { status: 'not_found', dataset };
  for (const candidate of streetCandidates(address.street)) {
    const points = await db
      .selectFrom('address_point')
      .select(['house_letter', 'latitude', 'longitude'])
      .where('dataset', '=', dataset)
      .where('postal_code', '=', address.postalCode.trim())
      .where('street_key', '=', streetKey(candidate.street))
      .where('house_number', '=', candidate.houseNumber)
      .execute();
    const point =
      points.find((row) => row.house_letter === candidate.houseLetter) ??
      points.find((row) => row.house_letter === '') ??
      points[0];
    if (point) {
      return { status: 'found', dataset, latitude: point.latitude, longitude: point.longitude };
    }
  }
  return { status: 'not_found', dataset };
}

/** Columns of a property for a location. */
export function locationColumns(location: Location) {
  return location.status === 'found'
    ? {
        latitude: location.latitude,
        longitude: location.longitude,
        location_status: 'found',
        location_dataset: location.dataset,
      }
    : {
        latitude: null,
        longitude: null,
        location_status: location.status === 'pending' ? null : 'not_found',
        location_dataset: location.status === 'pending' ? null : location.dataset,
      };
}

/** Stored columns of an address with a location: property, seat or branch office. */
export interface LocatedRow {
  latitude: number | null;
  longitude: number | null;
  location_status: string | null;
  location_dataset: string | null;
}

/** Location as the API shows it, with the credit line the BEV asks for. */
export function locationOf(
  row: LocatedRow,
):
  | { status: 'pending' }
  | { status: 'not_found'; source: string }
  | { status: 'found'; latitude: number; longitude: number; source: string } {
  if (!row.location_status || !row.location_dataset) return { status: 'pending' };
  const source = attribution(row.location_dataset);
  if (row.location_status === 'found' && row.latitude !== null && row.longitude !== null) {
    return { status: 'found', latitude: row.latitude, longitude: row.longitude, source };
  }
  return { status: 'not_found', source };
}

/** Tables whose rows carry an address and its location. */
const LOCATED_TABLES = ['property', 'legal_entity', 'legal_entity_site'] as const;

/**
 * Looks up properties, seats and branch offices that were not looked up in the current register
 * yet: new ones while the register was missing, and all of them after a new release. Returns how
 * many it looked at.
 */
export async function refreshLocations(db: Kysely<Database>, limit = 200): Promise<number> {
  const register = await db.selectFrom('address_register').select('dataset').executeTakeFirst();
  if (!register) return 0;
  let looked = 0;
  for (const table of LOCATED_TABLES) {
    if (looked >= limit) break;
    const rows = await db
      .selectFrom(table)
      .select(['id', 'street', 'postal_code', 'country'])
      .where((eb) =>
        eb.or([eb('location_dataset', 'is', null), eb('location_dataset', '<>', register.dataset)]),
      )
      .orderBy('created_at')
      .limit(limit - looked)
      .execute();
    for (const row of rows) {
      const location = await locate(db, {
        street: row.street,
        postalCode: row.postal_code,
        country: row.country,
      });
      await db.updateTable(table).set(locationColumns(location)).where('id', '=', row.id).execute();
    }
    looked += rows.length;
  }
  return looked;
}
