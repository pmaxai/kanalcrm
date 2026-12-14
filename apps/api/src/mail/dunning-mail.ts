import type { Selectable, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { MailSettings } from '../config.js';
import type { CustomerTable, Database, DunningNoticeTable } from '../db/schema.js';
import { formatDate, formatEuro } from '../format.js';
import { queueMail } from './outbox.js';
import { templateFor } from './template-routes.js';
import { compose, greeting, type MailKind } from './templates.js';

type Seller = components['schemas']['InvoiceSeller'];

/**
 * Sends a reminder or dunning letter to the bill-to customer, with the letter and the invoice as
 * PDF. Without an address or mail sending it goes by post; the caller gets undefined.
 */
export async function queueDunningMail(
  trx: Transaction<Database>,
  notice: Selectable<DunningNoticeTable>,
  customer: Selectable<CustomerTable>,
  options: { actor: string; now: Date; mail: MailSettings },
): Promise<string | undefined> {
  if (!options.mail.sender || !customer.email) return undefined;
  const kind = notice.level as MailKind;
  const values: Record<string, string> = {
    anrede: greeting(customer),
    rechnungsnummer: notice.invoice_number,
    rechnungsdatum: formatDate(notice.invoice_date),
    faellig: formatDate(notice.invoice_due_date),
    offen: formatEuro(notice.open_cents),
    zinsen: formatEuro(notice.interest_cents),
    pauschale: formatEuro(notice.fee_cents),
    gesamt: formatEuro(notice.total_cents),
    frist: formatDate(notice.deadline),
    auftragsnummer: notice.job_number ?? '',
  };
  const { subject, body } = compose(await templateFor(trx, kind), values, notice.seller as Seller);
  const mail = await queueMail(
    trx,
    {
      kind,
      recipient: customer.email,
      subject,
      body,
      jobId: notice.job_id,
      invoiceId: notice.invoice_id,
      dunningNoticeId: notice.id,
    },
    { entityType: 'invoice', entityId: notice.invoice_id, invoiceNumber: notice.invoice_number },
    options.actor,
    options.now,
  );
  return mail.recipient;
}
