import type { Kysely, Selectable, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import { percentOf } from '../billing/calculate.js';
import type { MailSettings } from '../config.js';
import { billingForInvoice, invoiceOfVisit } from '../billing/routes.js';
import type { CustomerTable, Database, InvoiceTable, LegalEntityTable } from '../db/schema.js';
import { issueInvoiceNumber } from '../legal-entities/invoice-numbers.js';
import { checkSmallBusinessLimit } from '../vat/small-business-limit.js';
import { insuranceForInvoice } from '../insurers/routes.js';
import { queueInvoiceMail } from '../mail/invoice-mail.js';
import { activeHolds } from '../dunning/holds.js';
import { balance, paidByInvoice } from '../payments/balance.js';
import { unitName } from '../properties/routes.js';
import { present } from '../records.js';
import { addDays, validOn, viennaDate } from '../time.js';
import { loadRules, reviewReasons } from './review.js';
import { jobsOfInvoice, settleJob } from './settle.js';

type Invoice = components['schemas']['Invoice'];
type InvoiceParty = components['schemas']['InvoiceParty'];
type InvoiceSeller = components['schemas']['InvoiceSeller'];
type LineItem = components['schemas']['LineItem'];
type InvoiceSection = components['schemas']['InvoiceSection'];
type InvoiceVat = components['schemas']['InvoiceVat'];
type Db = Kysely<Database> | Transaction<Database>;

/** Austrian standard rate; reduced rates do not apply to drain cleaning. */
export const STANDARD_VAT_PERCENT = 20;
/** Wording of the WKO template for small businesses (Stand Mai 2025). */
export const SMALL_BUSINESS_NOTE =
  'Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG';

const SALUTATIONS: Record<string, string> = { ms: 'Frau', mr: 'Herr' };

/** Name as it stands in the address block: "Frau Mag. Erika Musterfrau" or the company. */
function partyName(customer: Selectable<CustomerTable>): string {
  if (customer.type !== 'private') return customer.company_name ?? '';
  return [
    customer.salutation ? SALUTATIONS[customer.salutation] : undefined,
    customer.title,
    customer.first_name,
    customer.last_name,
  ]
    .filter(Boolean)
    .join(' ');
}

export function party(customer: Selectable<CustomerTable>): InvoiceParty {
  return present({
    customerNumber: customer.number,
    name: partyName(customer),
    address: {
      street: customer.street,
      postalCode: customer.postal_code,
      city: customer.city,
      country: customer.country,
    },
    vatId: customer.vat_id,
  }) as InvoiceParty;
}

/** The legal entity as a document shows it; copied into every invoice and letter. */
export function sellerOf(entity: Selectable<LegalEntityTable>): InvoiceSeller {
  return present({
    name: entity.name,
    address: {
      street: entity.street,
      postalCode: entity.postal_code,
      city: entity.city,
      country: entity.country,
    },
    phone: entity.phone,
    email: entity.email,
    website: entity.website,
    vatId: entity.vat_id,
    companyRegisterNumber: entity.company_register_number,
    companyRegisterCourt: entity.company_register_court,
  }) as InvoiceSeller;
}

/** VAT as the invoice shows it, by the legal entity's status on the service date. */
export function vatOf(status: string): InvoiceVat {
  return (
    status === 'small_business'
      ? { status, ratePercent: 0, note: SMALL_BUSINESS_NOTE }
      : { status, ratePercent: STANDARD_VAT_PERCENT }
  ) as InvoiceVat;
}

/** VAT status of a legal entity on a day, if one is recorded. */
export async function vatStatusOn(db: Db, legalEntityId: string, day: string) {
  const periods = await db
    .selectFrom('vat_period')
    .select(['valid_from as validFrom', 'status'])
    .where('legal_entity_id', '=', legalEntityId)
    .execute();
  return validOn(periods, day)?.status;
}

/** Bank account of a legal entity on the issue date, as the invoice shows it. */
export async function bankAccountOn(db: Db, legalEntityId: string, day: string) {
  const accounts = await db
    .selectFrom('bank_account')
    .select(['valid_from as validFrom', 'iban', 'bic', 'bank_name'])
    .where('legal_entity_id', '=', legalEntityId)
    .execute();
  const account = validOn(accounts, day);
  return account && present({ iban: account.iban, bic: account.bic, bankName: account.bank_name });
}

export function toInvoice(row: Selectable<InvoiceTable>, lines: LineItem[]): Invoice {
  return present({
    id: row.id,
    kind: row.kind,
    status: row.status,
    number: row.number,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    paymentTermDays: row.payment_term_days,
    legalEntityId: row.legal_entity_id,
    seller: row.seller,
    bankAccount: row.bank_account,
    recipient: row.recipient,
    client: row.client,
    serviceLocation: row.service_location,
    jobId: row.job_id,
    jobNumber: row.job_number,
    purchaseOrderNumber: row.purchase_order_number,
    visitId: row.visit_id,
    serviceDate: row.service_date,
    billingMonth: row.billing_month,
    insurance: row.insurance,
    lineItems: lines,
    netTotalCents: row.net_total_cents,
    vatCents: row.vat_cents,
    grossTotalCents: row.gross_total_cents,
    vat: row.vat,
    createdAt: row.created_at.toISOString(),
    issuedAt: row.issued_at?.toISOString(),
    cancellationReason: row.cancellation_reason,
    reviewReasons: row.review_reasons ?? undefined,
  }) as Invoice;
}

type InvoiceRef = NonNullable<Invoice['cancels']>;

async function invoiceRef(db: Db, where: { id?: string; cancels?: string }) {
  let select = db.selectFrom('invoice').select(['id', 'kind', 'status', 'number', 'issue_date']);
  if (where.id) select = select.where('id', '=', where.id);
  if (where.cancels) select = select.where('cancels_invoice_id', '=', where.cancels);
  const row = await select.executeTakeFirst();
  return (
    row &&
    (present({
      id: row.id,
      kind: row.kind,
      status: row.status,
      number: row.number,
      issueDate: row.issue_date,
    }) as InvoiceRef)
  );
}

/** The invoice with its lines and, for one with a number, what is paid and open on `today`. */
export async function loadInvoice(
  db: Db,
  invoiceId: string,
  today: string,
): Promise<Invoice | undefined> {
  const row = await db
    .selectFrom('invoice')
    .selectAll()
    .where('id', '=', invoiceId)
    .executeTakeFirst();
  if (!row) return undefined;
  const lines = await db
    .selectFrom('invoice_line')
    .selectAll()
    .where('invoice_id', '=', invoiceId)
    .orderBy('position')
    .execute();
  const toLine = (line: (typeof lines)[number]): LineItem => ({
    kind: line.kind as LineItem['kind'],
    description: line.description,
    quantity: line.quantity,
    unitPriceCents: line.unit_price_cents,
    amountCents: line.amount_cents,
  });
  const sections: InvoiceSection[] | undefined = row.billing_month
    ? (
        await db
          .selectFrom('invoice_section')
          .selectAll()
          .where('invoice_id', '=', invoiceId)
          .orderBy('position')
          .execute()
      ).map(
        (section) =>
          present({
            visitId: section.visit_id,
            jobId: section.job_id,
            jobNumber: section.job_number,
            purchaseOrderNumber: section.purchase_order_number,
            serviceDate: section.service_date,
            unit: section.unit,
            client: section.client,
            lineItems: lines.filter((line) => line.section === section.position).map(toLine),
            netTotalCents: section.net_cents,
          }) as InvoiceSection,
      )
    : undefined;
  const cancels = row.cancels_invoice_id
    ? await invoiceRef(db, { id: row.cancels_invoice_id })
    : undefined;
  const cancelledBy =
    row.status === 'cancelled' ? await invoiceRef(db, { cancels: row.id }) : undefined;
  const invoice = toInvoice(row, lines.map(toLine));
  const paid = (await paidByInvoice(db, [row.id])).get(row.id) ?? 0;
  const hold = (await activeHolds(db, [row.id], today)).get(row.id);
  return {
    ...invoice,
    ...(sections ? { sections } : {}),
    ...(cancels ? { cancels } : {}),
    ...(cancelledBy ? { cancelledBy } : {}),
    ...balance(row, paid, today),
    ...(hold && row.status === 'issued' ? { dunningHold: hold } : {}),
  };
}

export type IssueResult = Invoice | 'not-found' | { conflict: string; detail: string };

/**
 * Issues an invoice from the recorded billing of a visit, all in the caller's transaction: copy
 * everything the invoice shows, then give it the next number (CLAUDE.md, rules 1, 2, 6).
 */
export async function issueInvoiceForVisit(
  trx: Transaction<Database>,
  visitId: string,
  actor: string,
  now: Date,
  mail: MailSettings,
  options: { single?: boolean } = {},
): Promise<IssueResult> {
  const found = await billingForInvoice(trx, visitId);
  if (!found) return 'not-found';
  const { visit, billing } = found;
  const conflict = (title: string, detail: string) => ({ conflict: title, detail });

  if (visit.status !== 'planned') {
    return conflict('Einsatz abgesagt', 'Ein abgesagter Einsatz wird nicht verrechnet.');
  }
  if (visit.job_status === 'cancelled') {
    return conflict('Auftrag storniert', 'Für einen stornierten Auftrag gibt es keine Rechnung.');
  }
  if (!billing.recorded) {
    return conflict('Abrechnung fehlt', 'Bitte zuerst die Abrechnung des Einsatzes erfassen.');
  }
  if (!billing.priceList || !billing.workStartedAt) {
    return conflict('Keine Preisliste', 'Für die Abrechnung gilt kein Preisstand.');
  }
  if (await invoiceOfVisit(trx, visitId)) {
    return conflict(
      'Rechnung vorhanden',
      'Für diesen Einsatz gibt es schon eine Rechnung. Eine neue gibt es erst nach einem Storno.',
    );
  }
  if (visit.collective_invoice && !options.single) {
    return conflict(
      'Sammelrechnung',
      'Der Rechnungsempfänger bekommt eine Sammelrechnung: Dieser Einsatz kommt in die ' +
        'Sammelrechnung seines Monats. Eine Einzelrechnung stellt nur die Buchhaltung als Ausnahme aus.',
    );
  }

  const job = await trx
    .selectFrom('job')
    .select([
      'id',
      'number',
      'legal_entity_id',
      'client_id',
      'bill_to_id',
      'property_id',
      'unit_id',
      'purchase_order_number',
    ])
    .where('id', '=', visit.job_id)
    .executeTakeFirstOrThrow();
  const entity = await trx
    .selectFrom('legal_entity')
    .selectAll()
    .where('id', '=', job.legal_entity_id)
    .executeTakeFirstOrThrow();
  const serviceDate = viennaDate(new Date(billing.workStartedAt));
  const issueDate = viennaDate(now);
  const vatStatus = await vatStatusOn(trx, entity.id, serviceDate);
  if (!vatStatus) {
    return conflict(
      'Umsatzsteuer-Status fehlt',
      'Für das Leistungsdatum ist am Rechtsträger kein Umsatzsteuer-Status hinterlegt.',
    );
  }
  const account = await bankAccountOn(trx, entity.id, issueDate);
  if (!account) {
    return conflict('Bankkonto fehlt', 'Am Rechtsträger ist für heute kein Bankkonto hinterlegt.');
  }

  const customers = await trx
    .selectFrom('customer')
    .selectAll()
    .where('id', 'in', [job.bill_to_id, job.client_id])
    .execute();
  const billTo = customers.find((customer) => customer.id === job.bill_to_id);
  const client = customers.find((customer) => customer.id === job.client_id);
  if (!billTo || !client) throw new Error('job without customers');
  const property = await trx
    .selectFrom('property')
    .select(['street', 'postal_code', 'city', 'country', 'manager_reference'])
    .where('id', '=', job.property_id)
    .executeTakeFirstOrThrow();
  const unit = job.unit_id
    ? await trx.selectFrom('unit').selectAll().where('id', '=', job.unit_id).executeTakeFirst()
    : undefined;

  const net = billing.netTotalCents;
  const small = vatStatus === 'small_business';
  const vatCents = small ? 0 : percentOf(net, STANDARD_VAT_PERCENT);
  const overLimit = await checkSmallBusinessLimit(trx, {
    legalEntityId: entity.id,
    vatStatus,
    amounts: [{ serviceDate, grossCents: net + vatCents }],
  });
  if (overLimit) return overLimit;
  const paymentTermDays = billTo.payment_term_days ?? entity.default_payment_term_days;

  const insurance = await insuranceForInvoice(trx, job.id);
  const draft = await trx
    .insertInto('invoice')
    .values({
      kind: 'invoice',
      status: 'draft',
      legal_entity_id: entity.id,
      number: null,
      issued_at: null,
      issue_date: null,
      due_date: null,
      payment_term_days: paymentTermDays,
      job_id: job.id,
      visit_id: visit.id,
      cancels_invoice_id: null,
      job_number: job.number,
      purchase_order_number: job.purchase_order_number,
      service_date: serviceDate,
      seller: JSON.stringify(sellerOf(entity)),
      bank_account: JSON.stringify(account),
      recipient: JSON.stringify(party(billTo)),
      client: client.id === billTo.id ? null : JSON.stringify(party(client)),
      service_location: JSON.stringify(
        present({
          address: {
            street: property.street,
            postalCode: property.postal_code,
            city: property.city,
            country: property.country,
          },
          unit: unit ? unitName(unit) || undefined : undefined,
          managerReference: property.manager_reference,
        }),
      ),
      vat: JSON.stringify(vatOf(vatStatus)),
      insurance: insurance ? JSON.stringify(insurance) : null,
      net_total_cents: net,
      vat_cents: vatCents,
      gross_total_cents: net + vatCents,
      created_by: actor,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('invoice_line')
    .values(
      billing.lineItems.map((item, position) => ({
        invoice_id: draft.id,
        position,
        kind: item.kind,
        description: item.description,
        quantity: item.quantity,
        unit_price_cents: item.unitPriceCents,
        amount_cents: item.amountCents,
      })),
    )
    .execute();

  // Prüfregeln: held back without a number until the office releases it.
  const reasons = reviewReasons(await loadRules(trx), {
    grossTotalCents: net + vatCents,
    lineKinds: billing.lineItems.map((item) => item.kind),
    purchaseOrderRequired: billTo.purchase_order_required,
    purchaseOrderNumber: job.purchase_order_number,
  });
  // In the audit log: a single invoice although the customer gets collective invoices.
  const exception = options.single && billTo.collective_invoice;
  if (reasons.length > 0) {
    await trx
      .updateTable('invoice')
      .set({ status: 'in_review', review_reasons: JSON.stringify(reasons), updated_at: now })
      .where('id', '=', draft.id)
      .execute();
    await writeAudit(trx, {
      actorSubject: actor,
      action: 'invoice.held',
      entityType: 'invoice',
      entityId: draft.id,
      changes: present({
        jobId: job.id,
        visitId: visit.id,
        reasons: reasons.map((reason) => reason.text),
        singleInsteadOfCollective: exception || undefined,
      }),
    });
    return (await loadInvoice(trx, draft.id, viennaDate(now))) as Invoice;
  }
  return issueDraft(trx, draft.id, actor, now, mail, {
    singleInsteadOfCollective: exception || undefined,
  });
}

/**
 * Gives a draft its number and makes it immutable (CLAUDE.md, rules 1 and 2): number, invoice date
 * and due date of the day it is issued. Then it goes to the bill-to customer by mail, if possible.
 */
export async function issueDraft(
  trx: Transaction<Database>,
  invoiceId: string,
  actor: string,
  now: Date,
  mail: MailSettings,
  note: Record<string, unknown> = {},
): Promise<Invoice> {
  const draft = await trx
    .selectFrom('invoice')
    .select([
      'id',
      'legal_entity_id',
      'payment_term_days',
      'job_id',
      'visit_id',
      'gross_total_cents',
    ])
    .where('id', '=', invoiceId)
    .executeTakeFirstOrThrow();
  const issueDate = viennaDate(now);
  const jobIds = await jobsOfInvoice(trx, { id: draft.id, job_id: draft.job_id });
  const number = await issueInvoiceNumber(trx, draft.legal_entity_id, now);
  await trx
    .updateTable('invoice')
    .set({
      status: 'issued',
      number,
      issued_at: now,
      issue_date: issueDate,
      due_date: addDays(issueDate, draft.payment_term_days ?? 0),
      updated_at: now,
    })
    .where('id', '=', draft.id)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'invoice.issued',
    entityType: 'invoice',
    entityId: draft.id,
    changes: present({
      jobId: draft.job_id,
      jobIds: draft.job_id ? undefined : jobIds,
      visitId: draft.visit_id,
      number,
      grossTotalCents: draft.gross_total_cents,
      ...note,
    }),
  });
  for (const jobId of jobIds) await settleJob(trx, jobId, actor);
  // Without an address or mail sending the invoice card says so; the PDF goes by post.
  await queueInvoiceMail(trx, draft.id, { actor, now, mail });
  return (await loadInvoice(trx, draft.id, viennaDate(now))) as Invoice;
}

export type ReviewResult = Invoice | 'not-found' | { conflict: string; detail: string };

async function heldInvoice(trx: Transaction<Database>, invoiceId: string) {
  const row = await trx
    .selectFrom('invoice')
    .select(['id', 'status', 'job_id'])
    .where('id', '=', invoiceId)
    .forUpdate()
    .executeTakeFirst();
  if (!row) return 'not-found' as const;
  if (row.status !== 'in_review') {
    return {
      conflict: 'Nicht im Prüfkorb',
      detail: 'Freigeben oder verwerfen lassen sich nur Rechnungen im Prüfkorb.',
    };
  }
  return row;
}

/** Release from the review queue: the draft gets its number now. */
export async function releaseInvoice(
  trx: Transaction<Database>,
  invoiceId: string,
  actor: string,
  now: Date,
  mail: MailSettings,
): Promise<ReviewResult> {
  const row = await heldInvoice(trx, invoiceId);
  if (row === 'not-found' || 'conflict' in row) return row;
  const draft = await trx
    .selectFrom('invoice')
    .select(['legal_entity_id', 'service_date', 'gross_total_cents', 'vat'])
    .where('id', '=', row.id)
    .executeTakeFirstOrThrow();
  const overLimit = await checkSmallBusinessLimit(trx, {
    legalEntityId: draft.legal_entity_id,
    vatStatus: (draft.vat as { status: string }).status,
    amounts: [{ serviceDate: draft.service_date, grossCents: draft.gross_total_cents }],
    held: true,
  });
  if (overLimit) return overLimit;
  return issueDraft(trx, row.id, actor, now, mail);
}

/** Discard a held draft; it keeps no number, and the billing of the visit is free again. */
export async function discardInvoice(
  trx: Transaction<Database>,
  invoiceId: string,
  actor: string,
  now: Date,
): Promise<ReviewResult> {
  const row = await heldInvoice(trx, invoiceId);
  if (row === 'not-found' || 'conflict' in row) return row;
  await trx
    .updateTable('invoice')
    .set({ status: 'discarded', updated_at: now })
    .where('id', '=', row.id)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'invoice.discarded',
    entityType: 'invoice',
    entityId: row.id,
    changes: { jobId: row.job_id },
  });
  return (await loadInvoice(trx, row.id, viennaDate(now))) as Invoice;
}
