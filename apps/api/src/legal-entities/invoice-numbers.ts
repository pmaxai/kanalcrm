import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { viennaYear } from '../time.js';

/** 2026, 7 → "2026-0007" (decision of the product owner, 13.12.2026). */
export function formatInvoiceNumber(year: number, number: number): string {
  return `${year}-${String(number).padStart(4, '0')}`;
}

/**
 * Issues the next invoice number of a legal entity, inside the caller's transaction (CLAUDE.md, rule 2).
 * The row lock makes concurrent callers wait; a rolled back transaction gives its number back, so
 * numbers stay gapless. The year counts in Vienna.
 */
export async function issueInvoiceNumber(
  trx: Transaction<Database>,
  legalEntityId: string,
  issuedAt: Date,
): Promise<string> {
  const year = viennaYear(issuedAt);
  await trx
    .insertInto('invoice_number_counter')
    .values({ legal_entity_id: legalEntityId, year, next_number: 1 })
    .onConflict((conflict) => conflict.columns(['legal_entity_id', 'year']).doNothing())
    .execute();
  const { next_number } = await trx
    .updateTable('invoice_number_counter')
    .set((eb) => ({ next_number: eb('next_number', '+', 1), issued: true }))
    .where('legal_entity_id', '=', legalEntityId)
    .where('year', '=', year)
    .returning('next_number')
    .executeTakeFirstOrThrow();
  return formatInvoiceNumber(year, next_number - 1);
}

/** The number the next invoice of this year would get, without issuing it. */
export async function peekInvoiceNumber(
  db: Kysely<Database> | Transaction<Database>,
  legalEntityId: string,
  now: Date,
): Promise<string> {
  const year = viennaYear(now);
  const counter = await db
    .selectFrom('invoice_number_counter')
    .select('next_number')
    .where('legal_entity_id', '=', legalEntityId)
    .where('year', '=', year)
    .executeTakeFirst();
  return formatInvoiceNumber(year, counter?.next_number ?? 1);
}
