import { sql, type Kysely, type Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { percentOf } from '../billing/calculate.js';
import { billingForInvoice, VALID_INVOICE } from '../billing/routes.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { monthRange } from '../export/accounting.js';
import { unitName } from '../properties/routes.js';
import { present } from '../records.js';
import { viennaDate } from '../time.js';
import { checkSmallBusinessLimit } from '../vat/small-business-limit.js';
import { bankAccountOn, issueDraft, party, sellerOf, type IssueResult } from './issue.js';
import { STANDARD_VAT_PERCENT, vatOf, vatStatusOn } from '../vat/status.js';

type CollectiveInvoiceGroup = components['schemas']['CollectiveInvoiceGroup'];
type CollectiveInvoiceVisit = components['schemas']['CollectiveInvoiceVisit'];
type LineItem = components['schemas']['LineItem'];
type VatStatus = components['schemas']['VatStatus'];
type Db = Kysely<Database> | Transaction<Database>;

/** Which collective invoice a visit belongs to: one per legal entity, customer, property and VAT. */
export interface GroupKey {
  legalEntityId: string;
  billToId: string;
  propertyId: string;
  vatStatus: VatStatus;
}

interface Candidate {
  visitId: string;
  jobId: string;
  jobNumber: string;
  legalEntityId: string;
  billToId: string;
  clientId: string;
  propertyId: string;
  unitId: string | null;
  purchaseOrderNumber: string | null;
  purchaseOrderRequired: boolean;
  serviceDate: string;
  vatStatus: VatStatus;
  lineItems: LineItem[];
  netTotalCents: number;
}

/**
 * Visits waiting for a collective invoice: the bill-to customer gets collective invoices, the
 * billing is recorded and priced, the visit took place up to `last` and no valid invoice holds it
 * yet, neither one of its own nor a collective one.
 */
async function candidates(
  db: Db,
  last: string,
  only?: Omit<GroupKey, 'vatStatus'>,
): Promise<Candidate[]> {
  let select = db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('customer as c', 'c.id', 'j.bill_to_id')
    .select([
      'v.id',
      'j.id as job_id',
      'j.number',
      'j.legal_entity_id',
      'j.bill_to_id',
      'j.client_id',
      'j.property_id',
      'j.unit_id',
      'j.purchase_order_number',
      'c.purchase_order_required',
      sql<string>`to_char((v.work_started_at at time zone 'Europe/Vienna')::date, 'YYYY-MM-DD')`.as(
        'service_date',
      ),
    ])
    .where('c.collective_invoice', '=', true)
    .where('v.status', '=', 'planned')
    .where('j.status', '<>', 'cancelled')
    .where('v.work_started_at', 'is not', null)
    .where('v.work_ended_at', 'is not', null)
    .where('v.outcome', 'is not', null)
    .where('v.distance_km', 'is not', null)
    .where(sql<boolean>`(v.work_started_at at time zone 'Europe/Vienna')::date <= ${last}::date`)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('invoice as i')
            .select('i.id')
            .whereRef('i.visit_id', '=', 'v.id')
            .where('i.kind', '=', 'invoice')
            .where('i.status', 'in', [...VALID_INVOICE]),
        ),
      ),
    )
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('invoice_section as s')
            .innerJoin('invoice as i', 'i.id', 's.invoice_id')
            .select('i.id')
            .whereRef('s.visit_id', '=', 'v.id')
            .where('i.kind', '=', 'invoice')
            .where('i.status', 'in', [...VALID_INVOICE]),
        ),
      ),
    );
  if (only) {
    select = select
      .where('j.legal_entity_id', '=', only.legalEntityId)
      .where('j.bill_to_id', '=', only.billToId)
      .where('j.property_id', '=', only.propertyId);
  }
  const rows = await select.orderBy('v.id').execute();

  const result: Candidate[] = [];
  for (const row of rows) {
    const found = await billingForInvoice(db, row.id);
    // Without prices there is nothing to invoice; the billing card says so.
    if (!found?.billing.priceList) continue;
    const vatStatus = await vatStatusOn(db, row.legal_entity_id, row.service_date);
    if (!vatStatus) continue;
    result.push({
      visitId: row.id,
      jobId: row.job_id,
      jobNumber: row.number,
      legalEntityId: row.legal_entity_id,
      billToId: row.bill_to_id,
      clientId: row.client_id,
      propertyId: row.property_id,
      unitId: row.unit_id,
      purchaseOrderNumber: row.purchase_order_number,
      purchaseOrderRequired: row.purchase_order_required,
      serviceDate: row.service_date,
      vatStatus: vatStatus as VatStatus,
      lineItems: found.billing.lineItems,
      netTotalCents: found.billing.netTotalCents,
    });
  }
  return result;
}

const keyOf = (candidate: GroupKey) =>
  [candidate.legalEntityId, candidate.billToId, candidate.propertyId, candidate.vatStatus].join(
    '|',
  );

/** By date, then job number: the order of the sections. */
const byDate = (a: Candidate, b: Candidate) =>
  a.serviceDate.localeCompare(b.serviceDate) ||
  a.jobNumber.localeCompare(b.jobNumber) ||
  a.visitId.localeCompare(b.visitId);

async function unitNames(db: Db, unitIds: (string | null)[]): Promise<Map<string, string>> {
  const ids = [...new Set(unitIds.filter((id): id is string => id !== null))];
  if (ids.length === 0) return new Map();
  const units = await db.selectFrom('unit').selectAll().where('id', 'in', ids).execute();
  return new Map(units.map((unit) => [unit.id, unitName(unit)]));
}

async function locationOf(db: Db, propertyId: string) {
  const property = await db
    .selectFrom('property')
    .select(['street', 'postal_code', 'city', 'country', 'manager_reference'])
    .where('id', '=', propertyId)
    .executeTakeFirstOrThrow();
  return present({
    address: {
      street: property.street,
      postalCode: property.postal_code,
      city: property.city,
      country: property.country,
    },
    managerReference: property.manager_reference,
  }) as CollectiveInvoiceGroup['serviceLocation'];
}

/** Groups waiting for their collective invoice up to the end of `month`, by customer and place. */
export async function pendingGroups(db: Db, month: string): Promise<CollectiveInvoiceGroup[]> {
  const { first, last } = monthRange(month);
  const all = await candidates(db, last);
  const groups = new Map<string, Candidate[]>();
  for (const candidate of all) {
    const key = keyOf(candidate);
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  }
  const units = await unitNames(
    db,
    all.map((candidate) => candidate.unitId),
  );
  const result: CollectiveInvoiceGroup[] = [];
  for (const visits of groups.values()) {
    const head = visits[0] as Candidate;
    const billTo = await db
      .selectFrom('customer')
      .selectAll()
      .where('id', '=', head.billToId)
      .executeTakeFirstOrThrow();
    const recipient = party(billTo);
    result.push(
      present({
        legalEntityId: head.legalEntityId,
        billToId: head.billToId,
        billToName: recipient.name,
        billToNumber: recipient.customerNumber,
        propertyId: head.propertyId,
        serviceLocation: await locationOf(db, head.propertyId),
        vatStatus: head.vatStatus,
        visits: visits.sort(byDate).map(
          (visit) =>
            present({
              visitId: visit.visitId,
              jobId: visit.jobId,
              jobNumber: visit.jobNumber,
              serviceDate: visit.serviceDate,
              unit: visit.unitId ? units.get(visit.unitId) || undefined : undefined,
              purchaseOrderNumber: visit.purchaseOrderNumber,
              purchaseOrderMissing: visit.purchaseOrderRequired && !visit.purchaseOrderNumber,
              netTotalCents: visit.netTotalCents,
              late: visit.serviceDate < first,
            }) as CollectiveInvoiceVisit,
        ),
        netTotalCents: visits.reduce((sum, visit) => sum + visit.netTotalCents, 0),
      }) as CollectiveInvoiceGroup,
    );
  }
  return result.sort(
    (a, b) =>
      a.billToName.localeCompare(b.billToName, 'de') ||
      a.serviceLocation.address.street.localeCompare(b.serviceLocation.address.street, 'de'),
  );
}

/**
 * Issues the collective invoice of one group: all its visits up to the end of `month`, each as a
 * section with its lines, then a number like any invoice (CLAUDE.md, rules 1, 2, 6). The visits
 * are locked first, so two clicks cannot put a visit into two invoices.
 */
export async function createCollectiveInvoice(
  trx: Transaction<Database>,
  input: GroupKey & { month: string },
  actor: string,
  now: Date,
  mail: MailSettings,
): Promise<IssueResult> {
  const conflict = (title: string, detail: string) => ({ conflict: title, detail });
  const { last } = monthRange(input.month);
  const waiting = await candidates(trx, last, input);
  if (waiting.length > 0) {
    await trx
      .selectFrom('visit')
      .select('id')
      .where(
        'id',
        'in',
        waiting.map((candidate) => candidate.visitId),
      )
      .orderBy('id')
      .forUpdate()
      .execute();
  }
  // Again after the lock: another invoice may have taken some meanwhile.
  const visits = (await candidates(trx, last, input))
    .filter((candidate) => candidate.vatStatus === input.vatStatus)
    .sort(byDate);
  if (visits.length === 0) {
    return conflict(
      'Nichts zu verrechnen',
      'Für diesen Kunden und dieses Objekt wartet bis zum Monatsende kein Einsatz auf eine Sammelrechnung.',
    );
  }

  const entity = await trx
    .selectFrom('legal_entity')
    .selectAll()
    .where('id', '=', input.legalEntityId)
    .executeTakeFirstOrThrow();
  const issueDate = viennaDate(now);
  const account = await bankAccountOn(trx, entity.id, issueDate);
  if (!account) {
    return conflict('Bankkonto fehlt', 'Am Rechtsträger ist für heute kein Bankkonto hinterlegt.');
  }
  const customers = await trx
    .selectFrom('customer')
    .selectAll()
    .where('id', 'in', [input.billToId, ...visits.map((visit) => visit.clientId)])
    .execute();
  const billTo = customers.find((customer) => customer.id === input.billToId);
  if (!billTo) throw new Error('bill-to customer missing');
  const units = await unitNames(
    trx,
    visits.map((visit) => visit.unitId),
  );

  const small = input.vatStatus === 'small_business';
  const net = visits.reduce((sum, visit) => sum + visit.netTotalCents, 0);
  const vatCents = small ? 0 : percentOf(net, STANDARD_VAT_PERCENT);
  const overLimit = await checkSmallBusinessLimit(trx, {
    legalEntityId: entity.id,
    vatStatus: input.vatStatus,
    amounts: visits.map((visit) => ({
      serviceDate: visit.serviceDate,
      grossCents: visit.netTotalCents,
    })),
  });
  if (overLimit) return overLimit;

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
      payment_term_days: billTo.payment_term_days ?? entity.default_payment_term_days,
      job_id: null,
      visit_id: null,
      cancels_invoice_id: null,
      job_number: null,
      purchase_order_number: null,
      service_date: visits.at(-1)?.serviceDate ?? issueDate,
      billing_month: input.month,
      seller: JSON.stringify(sellerOf(entity)),
      bank_account: JSON.stringify(account),
      recipient: JSON.stringify(party(billTo)),
      client: null,
      service_location: JSON.stringify(await locationOf(trx, input.propertyId)),
      vat: JSON.stringify(vatOf(input.vatStatus)),
      net_total_cents: net,
      vat_cents: vatCents,
      gross_total_cents: net + vatCents,
      created_by: actor,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('invoice_section')
    .values(
      visits.map((visit, position) => {
        const client =
          visit.clientId === visit.billToId
            ? undefined
            : customers.find((customer) => customer.id === visit.clientId);
        return {
          invoice_id: draft.id,
          position,
          visit_id: visit.visitId,
          job_id: visit.jobId,
          job_number: visit.jobNumber,
          purchase_order_number: visit.purchaseOrderNumber,
          service_date: visit.serviceDate,
          unit: (visit.unitId && units.get(visit.unitId)) || null,
          client: client ? JSON.stringify(party(client)) : null,
          net_cents: visit.netTotalCents,
        };
      }),
    )
    .execute();
  let position = 0;
  await trx
    .insertInto('invoice_line')
    .values(
      visits.flatMap((visit, section) =>
        visit.lineItems.map((item) => ({
          invoice_id: draft.id,
          position: position++,
          section,
          kind: item.kind,
          description: item.description,
          quantity: item.quantity,
          unit_price_cents: item.unitPriceCents,
          amount_cents: item.amountCents,
        })),
      ),
    )
    .execute();
  return issueDraft(trx, draft.id, actor, now, mail);
}
