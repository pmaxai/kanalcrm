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
  const visits = await trx
    .selectFrom('visit as v')
    .leftJoin('invoice as i', (join) =>
      join
        .onRef('i.visit_id', '=', 'v.id')
        .on('i.kind', '=', 'invoice')
        .on('i.status', '=', 'issued'),
    )
    .select(['v.id', 'i.id as invoice_id'])
    .where('v.job_id', '=', jobId)
    .where('v.status', '=', 'planned')
    .where('v.outcome', 'is not', null)
    .execute();
  if (visits.length === 0 || visits.some((visit) => !visit.invoice_id)) return;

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
    .where('job_id', '=', jobId)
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
