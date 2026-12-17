import type { Kysely, Transaction } from 'kysely';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';

type Db = Kysely<Database> | Transaction<Database>;

/**
 * A job becomes "invoiced" once it is done and every visit with recorded billing has a valid
 * invoice (PO decision, 14.12.2026). Called after issuing an invoice and after a job is set to done.
 */
export async function settleJob(trx: Transaction<Database>, jobId: string, actor: string) {
  const job = await trx
    .selectFrom('job')
    .select(['id', 'status', 'version'])
    .where('id', '=', jobId)
    .forUpdate()
    .executeTakeFirst();
  if (job?.status !== 'done') return;
  // Invoiced: an issued invoice of its own, or a section of an issued collective invoice.
  const visits = await trx
    .selectFrom('visit as v')
    .select((eb) => [
      'v.id',
      eb
        .or([
          eb.exists(
            eb
              .selectFrom('invoice as i')
              .select('i.id')
              .whereRef('i.visit_id', '=', 'v.id')
              .where('i.kind', '=', 'invoice')
              .where('i.status', '=', 'issued'),
          ),
          eb.exists(
            eb
              .selectFrom('invoice_section as s')
              .innerJoin('invoice as i', 'i.id', 's.invoice_id')
              .select('i.id')
              .whereRef('s.visit_id', '=', 'v.id')
              .where('i.kind', '=', 'invoice')
              .where('i.status', '=', 'issued'),
          ),
        ])
        .as('invoiced'),
    ])
    .where('v.job_id', '=', jobId)
    .where('v.status', '=', 'planned')
    .where('v.outcome', 'is not', null)
    .execute();
  if (visits.length === 0 || visits.some((visit) => !visit.invoiced)) return;

  await trx
    .updateTable('job')
    .set({ status: 'invoiced', version: job.version + 1, updated_at: new Date() })
    .where('id', '=', jobId)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'job.status_changed',
    entityType: 'job',
    entityId: jobId,
    changes: { status: { before: 'done', after: 'invoiced' }, reason: 'Alle Einsätze verrechnet' },
  });
}

/** Whether a job has invoices that are still valid; then it cannot be cancelled. */
export async function hasValidInvoices(db: Db, jobId: string): Promise<boolean> {
  const row = await db
    .selectFrom('invoice')
    .select('id')
    .where((eb) =>
      eb.or([
        eb('job_id', '=', jobId),
        eb.exists(
          eb
            .selectFrom('invoice_section as s')
            .select('s.invoice_id')
            .whereRef('s.invoice_id', '=', 'invoice.id')
            .where('s.job_id', '=', jobId),
        ),
      ]),
    )
    .where('kind', '=', 'invoice')
    .where('status', 'in', ['draft', 'in_review', 'issued'])
    .executeTakeFirst();
  return row !== undefined;
}

/** After a cancellation the job is no longer fully invoiced: back from "invoiced" to "done". */
export async function unsettleJob(trx: Transaction<Database>, jobId: string, actor: string) {
  const job = await trx
    .selectFrom('job')
    .select(['status', 'version'])
    .where('id', '=', jobId)
    .forUpdate()
    .executeTakeFirst();
  if (job?.status !== 'invoiced') return;
  await trx
    .updateTable('job')
    .set({ status: 'done', version: job.version + 1, updated_at: new Date() })
    .where('id', '=', jobId)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'job.status_changed',
    entityType: 'job',
    entityId: jobId,
    changes: { status: { before: 'invoiced', after: 'done' }, reason: 'Rechnung storniert' },
  });
}

/** The jobs an invoice is about: its own, or those of the sections of a collective invoice. */
export async function jobsOfInvoice(
  db: Db,
  invoice: { id: string; job_id: string | null },
): Promise<string[]> {
  if (invoice.job_id) return [invoice.job_id];
  const rows = await db
    .selectFrom('invoice_section')
    .select('job_id')
    .distinct()
    .where('invoice_id', '=', invoice.id)
    .execute();
  return rows.map((row) => row.job_id).sort();
}

/**
 * The job that names the bill-to customer of an invoice. A collective invoice has none of its
 * own; all its sections share the bill-to customer, so the first one stands for them.
 */
export async function billingJobOf(
  db: Db,
  invoice: { id: string; job_id: string | null },
): Promise<string> {
  if (invoice.job_id) return invoice.job_id;
  const section = await db
    .selectFrom('invoice_section')
    .select('job_id')
    .where('invoice_id', '=', invoice.id)
    .orderBy('position')
    .executeTakeFirstOrThrow();
  return section.job_id;
}

/**
 * When each visit was first invoiced and still is: the earliest issued invoice of its own or
 * collective invoice with a section for it. A cancelled invoice no longer counts.
 */
export async function invoicedAt(db: Db, visitIds: readonly string[]): Promise<Map<string, Date>> {
  const result = new Map<string, Date>();
  if (visitIds.length === 0) return result;
  const own = await db
    .selectFrom('invoice as i')
    .select(['i.visit_id as visit_id', 'i.issued_at'])
    .where('i.visit_id', 'in', visitIds)
    .where('i.kind', '=', 'invoice')
    .where('i.status', '=', 'issued')
    .execute();
  const sections = await db
    .selectFrom('invoice_section as s')
    .innerJoin('invoice as i', 'i.id', 's.invoice_id')
    .select(['s.visit_id as visit_id', 'i.issued_at'])
    .where('s.visit_id', 'in', visitIds)
    .where('i.kind', '=', 'invoice')
    .where('i.status', '=', 'issued')
    .execute();
  for (const row of [...own, ...sections]) {
    if (!row.visit_id || !row.issued_at) continue;
    const known = result.get(row.visit_id);
    if (!known || row.issued_at < known) result.set(row.visit_id, row.issued_at);
  }
  return result;
}
