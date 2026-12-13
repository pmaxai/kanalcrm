import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { issueInvoiceNumber, peekInvoiceNumber } from '../src/legal-entities/invoice-numbers.js';
import { validOn, viennaDate, viennaYear } from '../src/time.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';

describe('Wiener Kalender', () => {
  it('zählt Tag und Jahr nach Wiener Zeit', () => {
    // 23:30 UTC am Silvesterabend ist in Wien schon Neujahr.
    expect(viennaDate(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(viennaYear(new Date('2026-12-31T22:59:59Z'))).toBe(2026);
    expect(viennaYear(new Date('2026-12-31T23:00:00Z'))).toBe(2027);
    // Sommerzeit: UTC+2
    expect(viennaDate(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
  });

  it('findet den Zeitraum, der an einem Tag gilt', () => {
    const periods = [
      { validFrom: '2027-01-01', status: 'standard' },
      { validFrom: '2026-01-01', status: 'small_business' },
    ];
    expect(validOn(periods, '2025-12-31')).toBeUndefined();
    expect(validOn(periods, '2026-01-01')?.status).toBe('small_business');
    expect(validOn(periods, '2026-12-31')?.status).toBe('small_business');
    expect(validOn(periods, '2027-01-01')?.status).toBe('standard');
  });
});

describe('Rechnungsnummern (CLAUDE.md, fachliche Regel 2)', () => {
  let database: TestDatabase;
  let entities: string[];

  beforeEach(async () => {
    database = await createMigratedDatabase();
    const rows = await database.db
      .insertInto('legal_entity')
      .values(
        ['Erster Rechtsträger', 'Zweiter Rechtsträger'].map((name) => ({
          name,
          legal_form: 'sole_proprietorship',
          street: 'Testgasse 1',
          postal_code: '2485',
          city: 'Testdorf',
          country: 'AT',
          default_payment_term_days: 14,
          is_default: false,
        })),
      )
      .returning('id')
      .execute();
    entities = rows.map((row) => row.id);
  });
  afterEach(async () => {
    await database.drop();
  });

  const issue = (entity: string, at = '2026-06-15T10:00:00Z') =>
    database.db.transaction().execute((trx) => issueInvoiceNumber(trx, entity, new Date(at)));

  it('vergibt fortlaufend im Format Jahr-Nummer', async () => {
    const [first = ''] = entities;
    expect(await issue(first)).toBe('2026-0001');
    expect(await issue(first)).toBe('2026-0002');
    expect(await peekInvoiceNumber(database.db, first, new Date('2026-06-15T10:00:00Z'))).toBe(
      '2026-0003',
    );
  });

  it('zählt je Rechtsträger und je Jahr nach Wiener Zeit', async () => {
    const [first = '', second = ''] = entities;
    expect(await issue(first, '2026-12-31T22:00:00Z')).toBe('2026-0001');
    expect(await issue(second, '2026-12-31T22:00:00Z')).toBe('2026-0001');
    expect(await issue(first, '2026-12-31T23:30:00Z')).toBe('2027-0001');
    expect(await issue(first, '2026-12-31T21:00:00Z')).toBe('2026-0002');
  });

  it('bleibt bei gleichzeitigen Rechnungen eindeutig und lückenlos', async () => {
    const [first = ''] = entities;
    const numbers = await Promise.all(Array.from({ length: 12 }, () => issue(first)));
    expect([...numbers].sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(4, '0')}`),
    );
  });

  it('gibt die Nummer einer abgebrochenen Transaktion zurück', async () => {
    const [first = ''] = entities;
    await issue(first);
    await expect(
      database.db.transaction().execute(async (trx) => {
        await issueInvoiceNumber(trx, first, new Date('2026-06-15T10:00:00Z'));
        throw new Error('Versand gescheitert');
      }),
    ).rejects.toThrow('Versand gescheitert');
    expect(await issue(first)).toBe('2026-0002');
  });
});
