import type { Kysely, Transaction } from 'kysely';
import { zipSync } from 'fflate';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { loadInvoice } from '../invoices/issue.js';
import { pdfFileName, renderInvoicePdf } from '../invoices/pdf.js';
import { viennaDate } from '../time.js';
import {
  bmdBookings,
  invoiceBook,
  paymentList,
  type ExportedInvoice,
  type ExportedPayment,
  type ExportSettings,
} from './files.js';

type AccountingExport = components['schemas']['AccountingExport'];
type Db = Kysely<Database> | Transaction<Database>;

export async function loadExportSettings(db: Db): Promise<ExportSettings> {
  const row = await db.selectFrom('export_settings').selectAll().executeTakeFirstOrThrow();
  return {
    customerAccount: row.customer_account,
    revenueAccount: row.revenue_account,
    revenueAccountExempt: row.revenue_account_exempt,
    bankAccount: row.bank_account,
    taxCode: row.tax_code,
    taxCodeExempt: row.tax_code_exempt,
  };
}

/** "2026-02" → first and last day, "2026-02-01" and "2026-02-28". */
export function monthRange(month: string): { first: string; last: string } {
  const [year = 0, number = 1] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  return { first: `${month}-01`, last };
}

/** Invoices with a number and payments dated up to `last` that no export took yet. */
async function pendingIds(db: Db, last: string) {
  const invoices = await db
    .selectFrom('invoice')
    .select(['id', 'issue_date'])
    .where('number', 'is not', null)
    .where('issue_date', '<=', last)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('accounting_export_item')
            .select('export_id')
            .whereRef('accounting_export_item.invoice_id', '=', 'invoice.id'),
        ),
      ),
    )
    .execute();
  const payments = await db
    .selectFrom('payment')
    .select(['id', 'paid_on'])
    .where('paid_on', '<=', last)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('accounting_export_item')
            .select('export_id')
            .whereRef('accounting_export_item.payment_id', '=', 'payment.id'),
        ),
      ),
    )
    .execute();
  return { invoices, payments };
}

export async function pending(db: Db, month: string) {
  const { first, last } = monthRange(month);
  const ids = await pendingIds(db, last);
  return {
    month,
    invoiceCount: ids.invoices.length,
    paymentCount: ids.payments.length,
    lateCount:
      ids.invoices.filter((invoice) => (invoice.issue_date ?? '') < first).length +
      ids.payments.filter((payment) => payment.paid_on < first).length,
  };
}

async function summary(db: Db, exportId: string): Promise<AccountingExport | undefined> {
  const row = await db
    .selectFrom('accounting_export as e')
    .leftJoin('app_user as u', 'u.subject', 'e.created_by')
    .select(['e.id', 'e.month', 'e.created_at', 'u.name', 'u.username'])
    .where('e.id', '=', exportId)
    .executeTakeFirst();
  if (!row) return undefined;
  const { first } = monthRange(row.month);
  const invoices = await db
    .selectFrom('accounting_export_item as x')
    .innerJoin('invoice as i', 'i.id', 'x.invoice_id')
    .select('i.issue_date')
    .where('x.export_id', '=', exportId)
    .execute();
  const payments = await db
    .selectFrom('accounting_export_item as x')
    .innerJoin('payment as p', 'p.id', 'x.payment_id')
    .select('p.paid_on')
    .where('x.export_id', '=', exportId)
    .execute();
  return {
    id: row.id,
    month: row.month,
    invoiceCount: invoices.length,
    paymentCount: payments.length,
    lateCount:
      invoices.filter((invoice) => (invoice.issue_date ?? '') < first).length +
      payments.filter((payment) => payment.paid_on < first).length,
    createdBy: row.name ?? row.username ?? 'Unbekannt',
    createdAt: row.created_at.toISOString(),
  };
}

export async function listExports(db: Db): Promise<AccountingExport[]> {
  const rows = await db
    .selectFrom('accounting_export')
    .select('id')
    .orderBy('created_at', 'desc')
    .execute();
  const items = await Promise.all(rows.map((row) => summary(db, row.id)));
  return items.filter((item): item is AccountingExport => item !== undefined);
}

/** Takes everything pending up to the end of the month into a new export; undefined if none. */
export async function createExport(
  trx: Transaction<Database>,
  month: string,
  actor: string,
  now: Date,
): Promise<AccountingExport | undefined> {
  // One export at a time, so two clicks cannot take the same invoice.
  await trx.selectFrom('export_settings').select('id').forUpdate().executeTakeFirstOrThrow();
  const { last } = monthRange(month);
  const ids = await pendingIds(trx, last);
  if (ids.invoices.length + ids.payments.length === 0) return undefined;
  const settings = await loadExportSettings(trx);
  const { id } = await trx
    .insertInto('accounting_export')
    .values({ month, settings: JSON.stringify(settings), created_by: actor, created_at: now })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('accounting_export_item')
    .values([
      ...ids.invoices.map((invoice) => ({
        export_id: id,
        invoice_id: invoice.id,
        payment_id: null,
      })),
      ...ids.payments.map((payment) => ({
        export_id: id,
        invoice_id: null,
        payment_id: payment.id,
      })),
    ])
    .execute();
  const created = (await summary(trx, id)) as AccountingExport;
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'accounting_export.created',
    entityType: 'accounting_export',
    entityId: id,
    changes: {
      month,
      invoiceCount: created.invoiceCount,
      paymentCount: created.paymentCount,
      lateCount: created.lateCount,
      settings,
    },
  });
  return created;
}

/** The ZIP of an export; built from immutable invoices, so every download has the same content. */
export async function exportZip(
  db: Db,
  exportId: string,
): Promise<{ name: string; content: Uint8Array } | undefined> {
  const row = await db
    .selectFrom('accounting_export')
    .selectAll()
    .where('id', '=', exportId)
    .executeTakeFirst();
  if (!row) return undefined;
  const settings = row.settings as ExportSettings;

  const invoiceRows = await db
    .selectFrom('accounting_export_item as x')
    .innerJoin('invoice as i', 'i.id', 'x.invoice_id')
    .leftJoin('invoice as o', 'o.id', 'i.cancels_invoice_id')
    .select([
      'i.id',
      'i.number',
      'i.kind',
      'i.issue_date',
      'i.service_date',
      'i.due_date',
      'i.recipient',
      'i.job_number',
      'i.billing_month',
      'i.net_total_cents',
      'i.vat_cents',
      'i.gross_total_cents',
      'i.vat',
      'o.number as cancels_number',
    ])
    .where('x.export_id', '=', exportId)
    .orderBy('i.issue_date')
    .orderBy('i.number')
    .execute();
  // A collective invoice names the jobs of its sections.
  const sections = invoiceRows.length
    ? await db
        .selectFrom('invoice_section')
        .select(['invoice_id', 'job_number'])
        .where(
          'invoice_id',
          'in',
          invoiceRows.map((invoice) => invoice.id),
        )
        .orderBy('position')
        .execute()
    : [];
  const jobNumbersOf = (invoiceId: string) =>
    [
      ...new Set(
        sections
          .filter((section) => section.invoice_id === invoiceId)
          .map((section) => section.job_number),
      ),
    ].join(', ');
  const invoices: ExportedInvoice[] = invoiceRows.map((invoice) => {
    const recipient = invoice.recipient as { name: string; customerNumber?: number };
    const vat = invoice.vat as { status: string; ratePercent: number };
    return {
      number: invoice.number ?? '',
      kind: invoice.kind as ExportedInvoice['kind'],
      issueDate: invoice.issue_date ?? '',
      serviceDate: invoice.service_date,
      dueDate: invoice.due_date,
      customerNumber: recipient.customerNumber,
      customerName: recipient.name,
      jobNumber: invoice.job_number ?? jobNumbersOf(invoice.id),
      collective: invoice.billing_month !== null,
      netCents: invoice.net_total_cents,
      vatCents: invoice.vat_cents,
      grossCents: invoice.gross_total_cents,
      vatPercent: vat.ratePercent,
      exempt: vat.status === 'small_business',
      cancelsNumber: invoice.cancels_number ?? undefined,
    };
  });

  const paymentRows = await db
    .selectFrom('accounting_export_item as x')
    .innerJoin('payment as p', 'p.id', 'x.payment_id')
    .innerJoin('invoice as i', 'i.id', 'p.invoice_id')
    .select(['p.paid_on', 'p.amount_cents', 'p.note', 'i.number', 'i.recipient'])
    .where('x.export_id', '=', exportId)
    .orderBy('p.paid_on')
    .orderBy('i.number')
    .orderBy('p.created_at')
    .execute();
  const payments: ExportedPayment[] = paymentRows.map((payment) => {
    const recipient = payment.recipient as { name: string; customerNumber?: number };
    return {
      paidOn: payment.paid_on,
      invoiceNumber: payment.number ?? '',
      customerNumber: recipient.customerNumber,
      customerName: recipient.name,
      amountCents: payment.amount_cents,
      note: payment.note,
    };
  });

  const encode = (text: string) => new TextEncoder().encode(text);
  const files: Record<string, Uint8Array> = {
    [`BMD-Buchungen-${row.month}.csv`]: encode(bmdBookings(invoices, payments, settings)),
    [`Rechnungsausgangsbuch-${row.month}.csv`]: encode(invoiceBook(invoices)),
    [`Zahlungen-${row.month}.csv`]: encode(paymentList(payments)),
  };
  const today = viennaDate(row.created_at);
  for (const invoiceRow of invoiceRows) {
    const invoice = await loadInvoice(db, invoiceRow.id, today);
    if (invoice) files[`Belege/${pdfFileName(invoice)}`] = await renderInvoicePdf(invoice);
  }
  // A fixed time stamp in every entry keeps the archive the same on every download.
  const mtime = new Date(row.created_at);
  return {
    name: `Export-Steuerberater-${row.month}.zip`,
    content: zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, data]) => [name, [data, { mtime }] as const]),
      ),
    ),
  };
}
