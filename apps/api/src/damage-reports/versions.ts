import type { components } from '@kanalcrm/contracts';
import type { Kysely, Transaction } from 'kysely';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { formatDate } from '../format.js';
import { insuranceText } from '../invoices/pdf.js';
import { queueMail } from '../mail/outbox.js';
import { compose, greeting } from '../mail/templates.js';
import { templateFor } from '../mail/template-routes.js';
import { viennaDate } from '../time.js';
import { damageReportContent, type DamageReportContent } from './content.js';

type Db = Kysely<Database> | Transaction<Database>;
type DamageReport = components['schemas']['DamageReport'];
type Mail = components['schemas']['Mail'];

/** Same JSON whatever the order of keys; jsonb does not keep it. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export interface DamageReportRow {
  id: string;
  visit_id: string;
  version: number;
  reason: string;
  content: unknown;
  created_at: Date;
}

export async function latestDamageReport(
  db: Db,
  visitId: string,
): Promise<DamageReportRow | undefined> {
  return db
    .selectFrom('damage_report')
    .select(['id', 'visit_id', 'version', 'reason', 'content', 'created_at'])
    .where('visit_id', '=', visitId)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
}

export const toDamageReport = (row: DamageReportRow): DamageReport => ({
  id: row.id,
  visitId: row.visit_id,
  version: row.version,
  reason: row.reason as DamageReport['reason'],
  createdAt: row.created_at.toISOString(),
  photoCount: (row.content as DamageReportContent).photos.length,
  ...((row.content as DamageReportContent).videos?.length
    ? { videoCount: (row.content as DamageReportContent).videos?.length }
    : {}),
});

/**
 * Keeps the damage report of a visit up to date. With the invoice (`invoice`) the first version
 * comes; afterwards (`changed`) a new version only when one exists and report, photos or videos changed
 * (PO decision, 17.12.2026). Without a report there is none. Returns the latest version.
 */
export async function updateDamageReport(
  trx: Transaction<Database>,
  visitId: string,
  options: { reason: 'invoice' | 'changed'; actor: string; now: Date },
): Promise<DamageReportRow | undefined> {
  // One version at a time per visit.
  await trx.selectFrom('visit').select('id').where('id', '=', visitId).forUpdate().execute();
  const latest = await latestDamageReport(trx, visitId);
  if (options.reason === 'changed' && !latest) return undefined;
  const content = await damageReportContent(trx, visitId);
  if (!content) return latest;
  if (latest && canonical(latest.content) === canonical(content)) return latest;

  const version = (latest?.version ?? 0) + 1;
  const row = await trx
    .insertInto('damage_report')
    .values({
      visit_id: visitId,
      version,
      reason: options.reason,
      content: JSON.stringify(content),
      created_by: options.actor,
      created_at: options.now,
    })
    .returning(['id', 'visit_id', 'version', 'reason', 'content', 'created_at'])
    .executeTakeFirstOrThrow();
  const visit = await trx
    .selectFrom('visit')
    .select(['job_id', 'planned_start'])
    .where('id', '=', visitId)
    .executeTakeFirstOrThrow();
  await writeAudit(trx, {
    actorSubject: options.actor,
    action: 'visit.damage_report_created',
    entityType: 'visit',
    entityId: visitId,
    changes: {
      jobId: visit.job_id,
      plannedStart: visit.planned_start.toISOString(),
      damageReportId: row.id,
      version,
      reason: options.reason,
    },
  });
  return row;
}

/** After a change of the job's insurance claim: a new version for each visit that has one. */
export async function updateDamageReportsOfJob(
  trx: Transaction<Database>,
  jobId: string,
  options: { actor: string; now: Date },
): Promise<void> {
  const visits = await trx
    .selectFrom('damage_report as d')
    .innerJoin('visit as v', 'v.id', 'd.visit_id')
    .select('v.id')
    .distinct()
    .where('v.job_id', '=', jobId)
    .execute();
  for (const visit of visits) {
    await updateDamageReport(trx, visit.id, { ...options, reason: 'changed' });
  }
}

/** Visits an invoice bills: its own visit or the visits of its sections. */
export async function visitsOfInvoice(db: Db, invoiceId: string): Promise<string[]> {
  const invoice = await db
    .selectFrom('invoice')
    .select(['visit_id'])
    .where('id', '=', invoiceId)
    .executeTakeFirstOrThrow();
  if (invoice.visit_id) return [invoice.visit_id];
  const sections = await db
    .selectFrom('invoice_section')
    .select('visit_id')
    .where('invoice_id', '=', invoiceId)
    .orderBy('position')
    .execute();
  return sections.map((section) => section.visit_id);
}

export type DamageReportMailResult =
  Mail | 'not-found' | 'disabled' | 'no-address' | 'no-insurance' | 'already-sent';

/**
 * Queues one version as PDF: to the bill-to customer or to the insurer's claims mailbox. To the
 * insurer only the report goes; the customer hands in the invoice (PO decision, 17.12.2026).
 */
export async function queueDamageReportMail(
  trx: Transaction<Database>,
  damageReportId: string,
  recipient: 'customer' | 'insurer',
  options: {
    actor: string;
    now: Date;
    /** Undefined in the worker, which runs only with mail sending set up */
    mail?: MailSettings;
    /** Address of a mail too large for all its reports; the rest follow there (ADR 0022) */
    address?: string;
    /** Only if no damage report of this visit went to that address yet: the automatic first mail */
    once?: boolean;
  },
): Promise<DamageReportMailResult> {
  const report = await trx
    .selectFrom('damage_report as d')
    .innerJoin('visit as v', 'v.id', 'd.visit_id')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('customer as c', 'c.id', 'j.bill_to_id')
    .select([
      'd.id',
      'd.visit_id',
      'd.version',
      'd.content',
      'v.planned_start',
      'j.id as job_id',
      'c.email',
      'c.type',
      'c.salutation',
      'c.title',
      'c.first_name',
      'c.last_name',
    ])
    .where('d.id', '=', damageReportId)
    .executeTakeFirst();
  if (!report) return 'not-found';
  if (options.mail && !options.mail.sender) return 'disabled';
  const content = report.content as DamageReportContent;

  let address: string | null | undefined;
  let salutation: string;
  if (recipient === 'insurer') {
    const claim = await trx
      .selectFrom('insurance_claim as k')
      .innerJoin('insurer as i', 'i.id', 'k.insurer_id')
      .select(['i.claims_email'])
      .where('k.job_id', '=', report.job_id)
      .executeTakeFirst();
    if (!claim) return 'no-insurance';
    address = claim.claims_email;
    salutation = 'Sehr geehrte Damen und Herren';
  } else {
    address = options.address ?? report.email;
    salutation = greeting(report);
  }
  if (!address) return 'no-address';
  if (options.once) {
    const earlier = await trx
      .selectFrom('outgoing_mail')
      .select('id')
      .where('kind', '=', 'damage_report')
      .where('visit_id', '=', report.visit_id)
      .where('recipient', '=', address)
      .executeTakeFirst();
    if (earlier) return 'already-sent';
  }

  const day = content.arrivedAt ?? report.planned_start.toISOString();
  const place = `${content.property.address.street}, ${content.property.address.postalCode} ${content.property.address.city}`;
  const values: Record<string, string> = {
    anrede: salutation,
    auftragsnummer: content.jobNumber,
    leistungsdatum: formatDate(viennaDate(new Date(day))),
    leistungsort: place,
    schaden: content.insurance?.claimNumber
      ? ` – Schadennummer ${content.insurance.claimNumber}`
      : '',
    versicherung: content.insurance ? `\n\n${insuranceText(content.insurance)}.` : '',
    fassung: String(report.version),
  };
  const template = await templateFor(trx, 'damage_report');
  const { subject, body } = compose(template, values, content.seller);
  return queueMail(
    trx,
    {
      kind: 'damage_report',
      recipient: address,
      subject,
      body,
      jobId: report.job_id,
      visitId: report.visit_id,
      damageReportIds: [report.id],
    },
    { entityType: 'visit', entityId: report.visit_id },
    options.actor,
    options.now,
  );
}
