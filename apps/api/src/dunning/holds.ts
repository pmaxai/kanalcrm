import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { Database } from '../db/schema.js';

type DunningHold = components['schemas']['DunningHold'];
type Db = Kysely<Database> | Transaction<Database>;

/** Longest hold the office may set (decision of the product owner, 14.12.2026). */
export const MAX_HOLD_DAYS = 180;

/** Holds in force today, by invoice: not lifted, end date today or later (Vienna). */
export async function activeHolds(
  db: Db,
  invoiceIds: string[],
  today: string,
): Promise<Map<string, DunningHold>> {
  if (invoiceIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('dunning_hold as h')
    .leftJoin('app_user as u', 'u.subject', 'h.created_by')
    .select(['h.invoice_id', 'h.reason', 'h.until', 'h.created_at', 'u.name', 'u.username'])
    .where('h.invoice_id', 'in', invoiceIds)
    .where('h.lifted_at', 'is', null)
    .where('h.until', '>=', today)
    .execute();
  return new Map(
    rows.map((row) => [
      row.invoice_id,
      {
        reason: row.reason,
        until: row.until,
        setBy: row.name ?? row.username ?? 'Unbekannt',
        setAt: row.created_at.toISOString(),
      },
    ]),
  );
}
