import type { Kysely, Selectable, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database, OutgoingMailTable } from '../db/schema.js';
import { present } from '../records.js';
import type { MailKind } from './templates.js';

type Mail = components['schemas']['Mail'];
type Db = Kysely<Database> | Transaction<Database>;

export interface NewMail {
  kind: MailKind;
  recipient: string;
  subject: string;
  body: string;
  jobId: string;
  invoiceId?: string;
}

/** Where the audit entry goes: the invoice (later also the visit) the mail belongs to. */
export interface MailOwner {
  entityType: 'invoice';
  entityId: string;
  /** Shown in the job history, e.g. the invoice number */
  invoiceNumber?: string;
}

export function toMail(row: Selectable<OutgoingMailTable>): Mail {
  return present({
    id: row.id,
    kind: row.kind as Mail['kind'],
    status: row.status as Mail['status'],
    recipient: row.recipient,
    subject: row.subject,
    body: row.body,
    jobId: row.job_id,
    invoiceId: row.invoice_id,
    attempts: row.attempts,
    nextAttemptAt: row.status === 'queued' ? row.next_attempt_at.toISOString() : undefined,
    lastError: row.last_error,
    createdAt: row.created_at.toISOString(),
    sentAt: row.sent_at?.toISOString(),
  }) as Mail;
}

/**
 * Puts a mail into the queue of the worker, inside the caller's transaction: the mail exists
 * exactly when the change that causes it is committed (CLAUDE.md, rule 11 for the audit entry).
 */
export async function queueMail(
  trx: Transaction<Database>,
  mail: NewMail,
  owner: MailOwner,
  actor: string,
  now: Date,
): Promise<Mail> {
  const row = await trx
    .insertInto('outgoing_mail')
    .values({
      kind: mail.kind,
      status: 'queued',
      recipient: mail.recipient,
      subject: mail.subject,
      body: mail.body,
      job_id: mail.jobId,
      invoice_id: mail.invoiceId ?? null,
      next_attempt_at: now,
      created_by: actor,
      created_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await writeAudit(trx, {
    actorSubject: actor,
    action: `${owner.entityType}.mail_queued`,
    entityType: owner.entityType,
    entityId: owner.entityId,
    changes: present({
      jobId: mail.jobId,
      mailId: row.id,
      kind: mail.kind,
      recipient: mail.recipient,
      invoiceNumber: owner.invoiceNumber,
    }),
  });
  return toMail(row);
}

export async function loadMails(
  db: Db,
  where: { jobId?: string; invoiceId?: string },
  limit = 100,
): Promise<Mail[]> {
  let select = db.selectFrom('outgoing_mail').selectAll();
  if (where.jobId) select = select.where('job_id', '=', where.jobId);
  if (where.invoiceId) select = select.where('invoice_id', '=', where.invoiceId);
  const rows = await select.orderBy('created_at', 'desc').orderBy('id').limit(limit).execute();
  return rows.map(toMail);
}
