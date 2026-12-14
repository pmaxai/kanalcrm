import type { Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { issueInvoiceNumber } from '../legal-entities/invoice-numbers.js';
import { queueInvoiceMail } from '../mail/invoice-mail.js';
import { present } from '../records.js';
import { viennaDate } from '../time.js';
import { loadInvoice } from './issue.js';
import { jobsOfInvoice, unsettleJob } from './settle.js';

type Invoice = components['schemas']['Invoice'];

export type CancelResult = Invoice | 'not-found' | { conflict: string; detail: string };

/**
 * Cancels an issued invoice with a cancellation invoice of its own number (PO decision,
 * 14.12.2026): same data, negative amounts, reference to the original. The original only changes
 * its status, which the immutability trigger allows (CLAUDE.md, rule 1).
 */
export async function cancelInvoice(
  trx: Transaction<Database>,
  invoiceId: string,
  reason: string,
  actor: string,
  now: Date,
  mail: MailSettings,
): Promise<CancelResult> {
  const original = await trx
    .selectFrom('invoice')
    .selectAll()
    .where('id', '=', invoiceId)
    .forUpdate()
    .executeTakeFirst();
  if (!original) return 'not-found';
  if (original.kind !== 'invoice' || original.status !== 'issued' || !original.number) {
    return {
      conflict: 'Nicht stornierbar',
      detail: 'Stornieren lassen sich nur ausgestellte Rechnungen, keine Stornorechnungen.',
    };
  }
  const lines = await trx
    .selectFrom('invoice_line')
    .selectAll()
    .where('invoice_id', '=', original.id)
    .orderBy('position')
    .execute();

  const json = (value: unknown) => (value === null ? null : JSON.stringify(value));
  const draft = await trx
    .insertInto('invoice')
    .values({
      kind: 'cancellation',
      status: 'draft',
      legal_entity_id: original.legal_entity_id,
      number: null,
      issued_at: null,
      issue_date: null,
      due_date: null,
      payment_term_days: null,
      job_id: original.job_id,
      visit_id: original.visit_id,
      cancels_invoice_id: original.id,
      cancellation_reason: reason,
      job_number: original.job_number,
      purchase_order_number: original.purchase_order_number,
      service_date: original.service_date,
      billing_month: original.billing_month,
      seller: json(original.seller),
      bank_account: json(original.bank_account),
      recipient: json(original.recipient),
      client: json(original.client),
      service_location: json(original.service_location),
      vat: json(original.vat),
      insurance: json(original.insurance),
      net_total_cents: -original.net_total_cents,
      vat_cents: -original.vat_cents,
      gross_total_cents: -original.gross_total_cents,
      created_by: actor,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('invoice_line')
    .values(
      lines.map((line) => ({
        invoice_id: draft.id,
        position: line.position,
        section: line.section,
        kind: line.kind,
        description: line.description,
        quantity: line.quantity,
        unit_price_cents: -line.unit_price_cents,
        amount_cents: -line.amount_cents,
      })),
    )
    .execute();

  // A collective invoice: the same sections with negative subtotals.
  const sections = await trx
    .selectFrom('invoice_section')
    .selectAll()
    .where('invoice_id', '=', original.id)
    .execute();
  if (sections.length > 0) {
    await trx
      .insertInto('invoice_section')
      .values(
        sections.map((section) => ({
          ...section,
          invoice_id: draft.id,
          client: json(section.client),
          net_cents: -section.net_cents,
        })),
      )
      .execute();
  }
  const jobIds = await jobsOfInvoice(trx, original);

  const number = await issueInvoiceNumber(trx, original.legal_entity_id, now);
  await trx
    .updateTable('invoice')
    .set({ status: 'issued', number, issued_at: now, issue_date: viennaDate(now), updated_at: now })
    .where('id', '=', draft.id)
    .execute();
  await trx
    .updateTable('invoice')
    .set({ status: 'cancelled', updated_at: now })
    .where('id', '=', original.id)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'invoice.cancelled',
    entityType: 'invoice',
    entityId: original.id,
    changes: present({
      jobId: original.job_id,
      jobIds: original.job_id ? undefined : jobIds,
      number: original.number,
      cancellationId: draft.id,
      cancellationNumber: number,
      reason,
    }),
  });
  for (const jobId of jobIds) await unsettleJob(trx, jobId, actor);
  await queueInvoiceMail(trx, draft.id, { actor, now, mail });
  return (await loadInvoice(trx, draft.id, viennaDate(now))) as Invoice;
}
