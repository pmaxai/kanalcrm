import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { Database } from '../db/schema.js';

type PaymentStatus = components['schemas']['PaymentStatus'];
type Db = Kysely<Database> | Transaction<Database>;

export interface Balance {
  paidCents: number;
  openCents: number;
  paymentStatus: PaymentStatus;
  overdue: boolean;
}

/** Sum of the payments per invoice; invoices without payments are missing from the map. */
export async function paidByInvoice(db: Db, invoiceIds: string[]): Promise<Map<string, number>> {
  if (invoiceIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('payment')
    .select(['invoice_id', (eb) => eb.fn.sum<string>('amount_cents').as('paid')])
    .where('invoice_id', 'in', invoiceIds)
    .groupBy('invoice_id')
    .execute();
  return new Map(rows.map((row) => [row.invoice_id, Number(row.paid)]));
}

/**
 * What is paid and open, derived from the payments; the invoice itself never changes (CLAUDE.md,
 * rule 1). Only invoices with a number owe anything. A cancelled invoice owes nothing; money paid
 * on it shows as overpaid, so the office settles it.
 */
export function balance(
  invoice: {
    kind: string;
    status: string;
    number: string | null;
    gross_total_cents: number;
    due_date: string | null;
  },
  paidCents: number,
  today: string,
): Balance | undefined {
  if (invoice.kind !== 'invoice' || !invoice.number) return undefined;
  if (invoice.status === 'cancelled' && paidCents === 0) return undefined;
  const owed = invoice.status === 'cancelled' ? 0 : invoice.gross_total_cents;
  const openCents = Math.max(owed - paidCents, 0);
  const paymentStatus: PaymentStatus =
    paidCents > owed
      ? 'overpaid'
      : paidCents === owed
        ? 'paid'
        : paidCents > 0
          ? 'partially_paid'
          : 'open';
  return {
    paidCents,
    openCents,
    paymentStatus,
    overdue: openCents > 0 && invoice.due_date !== null && invoice.due_date < today,
  };
}
