import { latestDamageReport, visitsOfInvoice } from '../damage-reports/versions.js';
import { latestSignedDocuments } from '../signed-documents/routes.js';
import { sql, type Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { formatDate, formatEuro, formatMonth } from '../format.js';
import { insuranceText } from '../invoices/pdf.js';
import { queueMail } from './outbox.js';
import { templateFor } from './template-routes.js';
import { compose, greeting, type MailKind } from './templates.js';

type Mail = components['schemas']['Mail'];
type Seller = components['schemas']['InvoiceSeller'];
type ServiceLocation = components['schemas']['InvoiceServiceLocation'];
type Insurance = components['schemas']['InvoiceInsurance'];

export type InvoiceMailResult = Mail | 'not-found' | 'not-issued' | 'disabled' | 'no-address';

/** "Testgasse 12, Stiege 2, Top 5, 2485 Testdorf" */
export function placeText(location: ServiceLocation): string {
  const { street, postalCode, city } = location.address;
  return [street, location.unit, `${postalCode} ${city}`].filter(Boolean).join(', ');
}

/**
 * Queues the invoice as PDF for the bill-to customer, or for `to` if given. Called when an invoice
 * or a cancellation invoice is issued, and when the office sends one again.
 */
export async function queueInvoiceMail(
  trx: Transaction<Database>,
  invoiceId: string,
  options: { actor: string; now: Date; mail: MailSettings; to?: string },
): Promise<InvoiceMailResult> {
  const invoice = await trx
    .selectFrom('invoice as i')
    // A collective invoice has no job of its own; its first section names the bill-to customer.
    .leftJoin('invoice_section as s0', (join) =>
      join.onRef('s0.invoice_id', '=', 'i.id').on('s0.position', '=', 0),
    )
    .innerJoin('job as j', (join) => join.on(sql<boolean>`j.id = coalesce(i.job_id, s0.job_id)`))
    .innerJoin('customer as c', 'c.id', 'j.bill_to_id')
    .leftJoin('invoice as o', 'o.id', 'i.cancels_invoice_id')
    .select([
      'i.id',
      'i.kind',
      'i.number',
      'i.issue_date',
      'i.due_date',
      'i.service_date',
      'i.gross_total_cents',
      'i.job_id',
      'i.job_number',
      'i.billing_month',
      'i.insurance',
      'i.seller',
      'i.service_location',
      'o.number as cancels_number',
      'c.email',
      'c.type',
      'c.salutation',
      'c.title',
      'c.first_name',
      'c.last_name',
    ])
    .where('i.id', '=', invoiceId)
    .executeTakeFirst();
  if (!invoice) return 'not-found';
  if (!invoice.number || !invoice.issue_date) return 'not-issued';
  if (!options.mail.sender) return 'disabled';
  const recipient = options.to ?? invoice.email;
  if (!recipient) return 'no-address';

  const sections = await trx
    .selectFrom('invoice_section')
    .select(['job_number'])
    .where('invoice_id', '=', invoice.id)
    .orderBy('position')
    .execute();
  const jobNumbers = [...new Set(sections.map((section) => section.job_number))].join(', ');
  const kind: MailKind =
    invoice.kind === 'cancellation'
      ? 'cancellation_invoice'
      : invoice.billing_month
        ? 'collective_invoice'
        : 'invoice';
  const values: Record<string, string> = {
    anrede: greeting(invoice),
    rechnungsnummer: invoice.number,
    rechnungsdatum: formatDate(invoice.issue_date),
    betrag: formatEuro(invoice.gross_total_cents),
    faellig: invoice.due_date ? formatDate(invoice.due_date) : '',
    leistungsdatum: formatDate(invoice.service_date),
    leistungsort: placeText(invoice.service_location as ServiceLocation),
    auftragsnummer: invoice.job_number ?? jobNumbers,
    stornierte_rechnung: invoice.cancels_number ?? '',
    versicherung: invoice.insurance
      ? `\n\nZum Einreichen bei Ihrer Versicherung: ${insuranceText(invoice.insurance as Insurance)}.`
      : '',
    ...(invoice.billing_month
      ? {
          abrechnungsmonat: formatMonth(invoice.billing_month),
          einsaetze: String(sections.length),
          auftragsnummern: jobNumbers,
        }
      : {}),
  };
  const template = await templateFor(trx, kind);
  const { subject, body } = compose(template, values, invoice.seller as Seller);
  // With an invoice go the latest damage reports of its visits, one PDF per visit.
  const damageReportIds: string[] = [];
  let documentIds: string[] = [];
  if (kind !== 'cancellation_invoice') {
    const visitIds = await visitsOfInvoice(trx, invoice.id);
    for (const visitId of visitIds) {
      const report = await latestDamageReport(trx, visitId);
      if (report) damageReportIds.push(report.id);
    }
    // And the signed documents of each visit: order, assignment, work report (PO, 17.12.2026).
    documentIds = await latestSignedDocuments(trx, visitIds);
  }
  return queueMail(
    trx,
    {
      kind,
      recipient,
      subject,
      body,
      jobId: invoice.job_id,
      invoiceId: invoice.id,
      damageReportIds,
      documentIds,
    },
    { entityType: 'invoice', entityId: invoice.id, invoiceNumber: invoice.number },
    options.actor,
    options.now,
  );
}
