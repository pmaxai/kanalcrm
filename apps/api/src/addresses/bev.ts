import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { mgiToWgs84 } from './mgi.js';
import { streetKey } from './normalize.js';

/**
 * Reading "Adresse Relationale Tabellen – Stichtagsdaten" of the BEV (interface description
 * V1.5): UTF-8, ";" between fields, text in double quotes with quotes inside doubled, first line
 * with the field names. The image `address-register` stores ADRESSE.csv and STRASSE.csv gzipped.
 */

/** Fields of one line. */
export function splitLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ';') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/** Rows of a gzipped CSV file as records by field name. */
async function* records(path: string): AsyncGenerator<Record<string, string>> {
  const lines = createInterface({
    input: createReadStream(path).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  let names: string[] | undefined;
  for await (const raw of lines) {
    const line = raw.replace(/^﻿/, '');
    if (line.trim() === '') continue;
    const fields = splitLine(line);
    if (!names) {
      names = fields.map((name) => name.trim().toUpperCase());
      continue;
    }
    const record: Record<string, string> = {};
    for (const [index, name] of names.entries()) record[name] = (fields[index] ?? '').trim();
    yield record;
  }
}

export interface AddressPoint {
  postalCode: string;
  streetKey: string;
  houseNumber: number;
  houseLetter: string;
  latitude: number;
  longitude: number;
}

/**
 * Addresses with a street and a house number, at their access coordinate in WGS84. Addresses
 * without a number (farm names, plot numbers) and coordinates outside the valid range ("###") are
 * left out; they cannot be looked up by street and number anyway.
 */
export async function* addressPoints(directory: string): AsyncGenerator<AddressPoint> {
  const streets = new Map<string, string>();
  for await (const street of records(`${directory}/STRASSE.csv.gz`)) {
    if (street.SKZ && street.STRASSENNAME) streets.set(street.SKZ, streetKey(street.STRASSENNAME));
  }
  for await (const address of records(`${directory}/ADRESSE.csv.gz`)) {
    const key = streets.get(address.SKZ ?? '');
    const houseNumber = Number.parseInt(address.HAUSNRZAHL1 ?? '', 10);
    const easting = Number(address.RW);
    const northing = Number(address.HW);
    if (!key || !address.PLZ || !Number.isInteger(houseNumber)) continue;
    if (!address.RW || !address.HW || !Number.isFinite(easting) || !Number.isFinite(northing)) {
      continue;
    }
    const position = mgiToWgs84(Number(address.EPSG), easting, northing);
    if (!position) continue;
    yield {
      postalCode: address.PLZ,
      streetKey: key,
      houseNumber,
      houseLetter: (address.HAUSNRBUCHSTABE1 ?? '').toLowerCase(),
      ...position,
    };
  }
}
