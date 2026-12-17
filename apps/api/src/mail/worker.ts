import { sql, type Kysely, type Selectable, type Updateable } from 'kysely';
import type { Database, OutgoingMailTable } from '../db/schema.js';
import { toNotice } from '../dunning/notices.js';
import { noticeFileName, renderNoticePdf, type NoticeForPdf } from '../dunning/pdf.js';
import { loadInvoice } from '../invoices/issue.js';
import { pdfFileName, renderInvoicePdf } from '../invoices/pdf.js';
import { viennaDate } from '../time.js';
import { SYSTEM_ACTOR } from '../audit.js';
import { queueDamageReportMail } from '../damage-reports/versions.js';
import type { DamageReportContent } from '../damage-reports/content.js';
import { damageReportFileName, renderDamageReportPdf } from '../damage-reports/pdf.js';
import { previewsFrom } from '../media/preview.js';
import { signedPdf } from '../signed-documents/routes.js';
import type { Attachment, MailTransport, SendResult } from './graph.js';

/** After this many tries a mail counts as failed; the office can send it again by hand. */
export const MAX_ATTEMPTS = 8;
/** How long a worker owns a mail while sending; after that another may take it over. */
export const LEASE_MS = 5 * 60_000;

const MINUTE = 60_000;

/** Wait before try n + 1: 1, 2, 4, 8, 16, 32 and then 60 minutes, about two hours in all. */
export function retryDelayMs(attempts: number): number {
  return Math.min(60, 2 ** Math.max(0, attempts - 1)) * MINUTE;
}

/** Only ids, kinds, states and error codes: never addresses, names or text (CLAUDE.md). */
export interface WorkerLog {
  info(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

export type Outcome = 'none' | 'sent' | 'retry' | 'failed' | 'expired';

type Row = Selectable<OutgoingMailTable>;

/**
 * Takes the next due mail, or one whose worker stopped mid-way, and marks it as being sent.
 * SKIP LOCKED lets several workers run side by side without taking the same mail.
 */
async function claim(db: Kysely<Database>, now: Date): Promise<Row | undefined> {
  return db
    .updateTable('outgoing_mail')
    .set({
      status: 'sending',
      attempts: sql<number>`attempts + 1`,
      locked_until: new Date(now.getTime() + LEASE_MS),
      updated_at: now,
    })
    .where('id', '=', (eb) =>
      eb
        .selectFrom('outgoing_mail')
        .select('id')
        .where((w) =>
          w.or([
            w.and([w('status', '=', 'queued'), w('next_attempt_at', '<=', now)]),
            w.and([w('status', '=', 'sending'), w('locked_until', '<=', now)]),
          ]),
        )
        // A mail with a share link waits until the worker has copied the videos (ADR 0026).
        .where((w) =>
          w.or([
            w('video_share_id', 'is', null),
            w.exists(
              w
                .selectFrom('video_share as s')
                .select('s.id')
                .whereRef('s.id', '=', 'outgoing_mail.video_share_id')
                .where('s.status', '=', 'ready'),
            ),
          ]),
        )
        .orderBy('next_attempt_at')
        .orderBy('created_at')
        .limit(1)
        .forUpdate()
        .skipLocked(),
    )
    .returningAll()
    .executeTakeFirst();
}

/**
 * Microsoft Graph takes at most 4 MB per request, and attachments go base64 encoded: a third more.
 * Damage reports that do not fit any more follow in mails of their own (ADR 0022).
 */
export const MAX_ATTACHMENT_BYTES = 2_500_000;

type File = Attachment & { damageReportId?: string };

export interface WorkerOptions {
  /** Originals of photos for damage reports */
  mediaDir?: string;
  /** Tests make it smaller; MAX_ATTACHMENT_BYTES otherwise */
  maxAttachmentBytes?: number;
}

async function attachments(
  db: Kysely<Database>,
  mail: Row,
  now: Date,
  options: WorkerOptions,
): Promise<File[]> {
  const files: File[] = [];
  // Letters and invoices are immutable, so the PDFs are the same as on the day the mail was queued.
  if (mail.dunning_notice_id) {
    const row = await db
      .selectFrom('dunning_notice')
      .selectAll()
      .where('id', '=', mail.dunning_notice_id)
      .executeTakeFirstOrThrow();
    const notice: NoticeForPdf = {
      ...toNotice(row),
      seller: row.seller as NoticeForPdf['seller'],
      bankAccount: row.bank_account as NoticeForPdf['bankAccount'],
    };
    files.push({
      name: noticeFileName(notice),
      contentType: 'application/pdf',
      content: await renderNoticePdf(notice),
    });
  }
  if (mail.invoice_id) {
    const invoice = await loadInvoice(db, mail.invoice_id, viennaDate(now));
    if (!invoice?.number) throw new Error('invoice without number');
    files.push({
      name: pdfFileName(invoice),
      contentType: 'application/pdf',
      content: await renderInvoicePdf(invoice),
    });
  }
  // Signed work reports, unchanged as they came from the iPhone.
  for (const id of mail.document_ids) {
    const { name, content } = await signedPdf(db, options.mediaDir, id);
    files.push({ name, contentType: 'application/pdf', content });
  }
  // Damage reports: each version is fixed, the photos come from the unchanged originals.
  if (mail.damage_report_ids.length > 0) {
    const reports = await db
      .selectFrom('damage_report')
      .select(['id', 'version', 'content', 'created_at'])
      .where('id', 'in', mail.damage_report_ids)
      .execute();
    const loadPreview = previewsFrom(options.mediaDir);
    for (const id of mail.damage_report_ids) {
      const row = reports.find((report) => report.id === id);
      if (!row) throw new Error('damage report missing');
      const report = {
        version: row.version,
        createdAt: row.created_at,
        content: row.content as DamageReportContent,
      };
      files.push({
        name: damageReportFileName(report),
        contentType: 'application/pdf',
        content: await renderDamageReportPdf(report, loadPreview),
        damageReportId: id,
      });
    }
  }
  return files;
}

/**
 * Keeps the attachments of one mail below what Microsoft Graph takes. Invoices and letters always
 * stay; damage reports stay in order as long as they fit, the others are queued as mails of their
 * own to the same address, and this mail then lists only the reports it carries.
 */
async function fitIntoOneMail(
  db: Kysely<Database>,
  mail: Row,
  files: File[],
  now: Date,
  limit: number,
): Promise<File[]> {
  const kept: File[] = [];
  const later: string[] = [];
  let size = 0;
  for (const file of files) {
    const fits = size + file.content.length <= limit;
    if (file.damageReportId && !fits && kept.length > 0) {
      later.push(file.damageReportId);
      continue;
    }
    kept.push(file);
    size += file.content.length;
  }
  if (later.length === 0) return files;
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable('outgoing_mail')
      .set({
        damage_report_ids: kept.flatMap((file) => file.damageReportId ?? []),
        updated_at: now,
      })
      .where('id', '=', mail.id)
      .execute();
    for (const id of later) {
      const queued = await queueDamageReportMail(trx, id, 'customer', {
        actor: SYSTEM_ACTOR,
        now,
        address: mail.recipient,
      });
      if (typeof queued === 'string') throw new Error(`damage report not queued: ${queued}`);
    }
  });
  return kept;
}

async function finish(db: Kysely<Database>, mail: Row, result: SendResult, now: Date) {
  let outcome: Exclude<Outcome, 'none' | 'expired'>;
  let values: Updateable<OutgoingMailTable>;
  if (result.ok) {
    outcome = 'sent';
    values = { status: 'sent', sent_at: now, last_error: null };
  } else if (!result.retry || mail.attempts >= MAX_ATTEMPTS) {
    outcome = 'failed';
    values = { status: 'failed', last_error: result.error };
  } else {
    outcome = 'retry';
    const delay = Math.max(retryDelayMs(mail.attempts), (result.retryAfterSeconds ?? 0) * 1000);
    values = {
      status: 'queued',
      next_attempt_at: new Date(now.getTime() + delay),
      last_error: result.error,
    };
  }
  // Only while the mail is still ours: status "sending" from our claim.
  await db
    .updateTable('outgoing_mail')
    .set({ ...values, locked_until: null, updated_at: now })
    .where('id', '=', mail.id)
    .where('status', '=', 'sending')
    .execute();
  return outcome;
}

/** Sends one due mail, if there is one. */
export async function sendNextMail(
  db: Kysely<Database>,
  transport: MailTransport,
  log: WorkerLog,
  clock: () => Date = () => new Date(),
  options: WorkerOptions = {},
): Promise<Outcome> {
  const mail = await claim(db, clock());
  if (!mail) return 'none';
  const context = { mailId: mail.id, kind: mail.kind, attempt: mail.attempts };

  // An appointment that has begun needs no confirmation any more.
  const now = clock();
  if (mail.expires_at && mail.expires_at <= now) {
    await db
      .updateTable('outgoing_mail')
      .set({ status: 'expired', locked_until: null, updated_at: now })
      .where('id', '=', mail.id)
      .where('status', '=', 'sending')
      .execute();
    log.info(context, 'mail expired');
    return 'expired';
  }

  let result: SendResult;
  if (mail.attempts > MAX_ATTEMPTS) {
    // A worker stopped mid-way too often; better the office looks at it than a loop.
    result = { ok: false, retry: false, error: 'Versand mehrfach abgebrochen' };
  } else {
    try {
      result = await transport.send({
        to: mail.recipient,
        subject: mail.subject,
        body: mail.body,
        attachments: await fitIntoOneMail(
          db,
          mail,
          await attachments(db, mail, now, options),
          now,
          options.maxAttachmentBytes ?? MAX_ATTACHMENT_BYTES,
        ),
      });
    } catch (error) {
      log.error({ ...context, error: (error as Error).name }, 'mail could not be prepared');
      result = { ok: false, retry: true, error: 'Interner Fehler beim Erstellen der E-Mail' };
    }
  }

  const outcome = await finish(db, mail, result, clock());
  if (outcome === 'sent') log.info(context, 'mail sent');
  else
    log.warn({ ...context, outcome, error: result.ok ? undefined : result.error }, 'mail not sent');
  return outcome;
}

/** Sends due mails until none is left or the batch is full. */
export async function sendDueMails(
  db: Kysely<Database>,
  transport: MailTransport,
  log: WorkerLog,
  clock: () => Date = () => new Date(),
  options: WorkerOptions & { batch?: number } = {},
): Promise<number> {
  const batch = options.batch ?? 50;
  let handled = 0;
  while (handled < batch && (await sendNextMail(db, transport, log, clock, options)) !== 'none') {
    handled += 1;
  }
  return handled;
}
