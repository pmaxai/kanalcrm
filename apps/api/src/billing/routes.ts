import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { defaultPricesOn, pricesOn } from '../price-lists/routes.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, present } from '../records.js';
import { viennaDate } from '../time.js';
import { parseOrReject } from '../validation.js';
import { calculate } from './calculate.js';

type VisitBilling = components['schemas']['VisitBilling'];
type CustomLineItem = components['schemas']['CustomLineItem'];
type Db = Kysely<Database> | Transaction<Database>;
interface User {
  id: string;
  subject: string;
  roles: string[];
}

const DAY = 24 * 60 * 60_000;
/** Billing can no longer change once the job is invoiced or cancelled. */
const LOCKED_JOB = ['invoiced', 'cancelled'];

const instant = z.iso
  .datetime({ offset: true, error: 'Bitte einen Zeitpunkt angeben.' })
  .transform((value) => new Date(value));
const billingInput = z
  .object({
    workStartedAt: instant,
    workEndedAt: instant,
    outcome: z.enum(['success', 'no_success'], 'Bitte Erfolg oder Kein Erfolg wählen.'),
    distanceKm: z
      .number('Bitte die Kilometer angeben.')
      .int('Bitte ganze Kilometer angeben.')
      .min(0, 'Mindestens 0 km.')
      .max(1000, 'Höchstens 1000 km.'),
    customItems: z
      .array(
        z
          .object({
            description: requiredText(200),
            quantity: z.number().int('Bitte eine ganze Zahl.').min(1, 'Mindestens 1.').max(9999),
            unitPriceCents: z
              .number()
              .int('Bitte in ganzen Cent.')
              .min(0, 'Der Preis darf nicht negativ sein.')
              .max(10_000_000, 'Höchstens 100.000,00 €.'),
          })
          .strict(),
      )
      .max(50),
    version: z.number().int().min(1),
  })
  .strict()
  .refine((value) => value.workEndedAt >= value.workStartedAt, {
    path: ['workEndedAt'],
    message: 'Das Arbeitsende muss nach dem Arbeitsbeginn liegen.',
  })
  .refine((value) => value.workEndedAt.getTime() - value.workStartedAt.getTime() <= DAY, {
    path: ['workEndedAt'],
    message: 'Höchstens 24 Stunden vor Ort; längere Arbeiten bitte als weiteren Einsatz erfassen.',
  });

const visitParams = z.object({ visitId: z.uuid() });

/** The visit with what billing needs of its job. */
async function selectVisit(db: Db, visitId: string, lock = false) {
  let select = db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('customer as c', 'c.id', 'j.bill_to_id')
    .select([
      'v.id',
      'v.job_id',
      'v.status',
      'v.planned_start',
      'v.work_started_at',
      'v.work_ended_at',
      'v.outcome',
      'v.distance_km',
      'v.price_list_id',
      'v.discount_percent',
      'v.version',
      'j.status as job_status',
      'j.bill_to_id',
      'j.created_at as job_created_at',
      'c.collective_invoice',
    ])
    .where('v.id', '=', visitId);
  if (lock) select = select.forUpdate('v').forUpdate('j');
  return select.executeTakeFirst();
}

/** The visit with its job, if the user may see it: technicians only their own crew's visits. */
async function visitFor(db: Db, visitId: string, user: User, lock = false) {
  const visit = await selectVisit(db, visitId, lock);
  if (!visit) return 'not-found' as const;
  const office = user.roles.some((role) =>
    ['dispatcher', 'accounting', 'management'].includes(role),
  );
  if (!office) {
    const member = await db
      .selectFrom('visit_crew')
      .select('user_id')
      .where('visit_id', '=', visitId)
      .where('user_id', '=', user.id)
      .executeTakeFirst();
    if (!member) return 'forbidden' as const;
  }
  return visit;
}

type VisitRow = NonNullable<Awaited<ReturnType<typeof selectVisit>>>;

/** Statuses of an invoice that still counts for its visits. */
export const VALID_INVOICE = ['draft', 'in_review', 'issued'] as const;

/**
 * The valid invoice of a visit, if there is one: its own or the collective invoice it is a
 * section of. It freezes the billing.
 */
export async function invoiceOfVisit(db: Db, visitId: string) {
  const row = await db
    .selectFrom('invoice')
    .select(['id', 'kind', 'status', 'number', 'issue_date'])
    .where((eb) =>
      eb.or([
        eb('visit_id', '=', visitId),
        eb.exists(
          eb
            .selectFrom('invoice_section as s')
            .select('s.invoice_id')
            .whereRef('s.invoice_id', '=', 'invoice.id')
            .where('s.visit_id', '=', visitId),
        ),
      ]),
    )
    .where('kind', '=', 'invoice')
    .where('status', 'in', [...VALID_INVOICE])
    .executeTakeFirst();
  return (
    row &&
    (present({
      id: row.id,
      kind: row.kind,
      status: row.status,
      number: row.number,
      issueDate: row.issue_date,
    }) as NonNullable<VisitBilling['invoice']>)
  );
}

/** Billing of a visit for issuing an invoice, without the access rules of the endpoints. */
export async function billingForInvoice(db: Db, visitId: string) {
  const visit = await selectVisit(db, visitId, true);
  return visit && { visit, billing: await loadBilling(db, visit) };
}

async function loadBilling(db: Db, visit: VisitRow): Promise<VisitBilling> {
  const customItems: CustomLineItem[] = (
    await db
      .selectFrom('visit_custom_item')
      .select(['description', 'quantity', 'unit_price_cents'])
      .where('visit_id', '=', visit.id)
      .orderBy('position')
      .execute()
  ).map((item) => ({
    description: item.description,
    quantity: item.quantity,
    unitPriceCents: item.unit_price_cents,
  }));
  const recorded =
    visit.work_started_at !== null &&
    visit.work_ended_at !== null &&
    visit.outcome !== null &&
    visit.distance_km !== null;
  const invoice = await invoiceOfVisit(db, visit.id);
  const base = {
    visitId: visit.id,
    recorded,
    ...(visit.collective_invoice ? { collectiveInvoice: true } : {}),
    customItems,
    version: visit.version,
    ...(invoice ? { invoice } : {}),
  };
  if (!recorded) return { ...base, lineItems: [], netTotalCents: 0 };

  const facts = {
    workStartedAt: visit.work_started_at as Date,
    workEndedAt: visit.work_ended_at as Date,
    outcome: visit.outcome as 'success' | 'no_success',
    distanceKm: visit.distance_km as number,
    customItems,
  };
  const recordedFacts = {
    workStartedAt: facts.workStartedAt.toISOString(),
    workEndedAt: facts.workEndedAt.toISOString(),
    outcome: facts.outcome,
    distanceKm: facts.distanceKm,
  };
  const prices = visit.price_list_id
    ? await pricesOn(db, visit.price_list_id, viennaDate(visit.job_created_at))
    : undefined;
  if (!prices) {
    return { ...base, ...recordedFacts, lineItems: [], netTotalCents: 0 };
  }
  const result = calculate(prices.period, facts, visit.discount_percent ?? undefined);
  return present({
    ...base,
    ...recordedFacts,
    workMinutes: result.workMinutes,
    priceList: { ...prices.priceList, validFrom: prices.period.validFrom },
    discountPercent: visit.discount_percent,
    surcharge: result.surcharge,
    lineItems: result.lineItems,
    netTotalCents: result.netTotalCents,
  }) as VisitBilling;
}

/**
 * Price list and discount of a visit. Fixed when billing is first recorded: the bill-to customer's
 * own price list (unless archived) or else the default, and the customer's discount. The period
 * always follows the day the job was created.
 */
async function conditionsFor(db: Db, visit: VisitRow) {
  const day = viennaDate(visit.job_created_at);
  if (visit.price_list_id) {
    const prices = await pricesOn(db, visit.price_list_id, day);
    return prices && { priceListId: visit.price_list_id, discountPercent: visit.discount_percent };
  }
  const customer = await db
    .selectFrom('customer as c')
    .leftJoin('price_list as p', (join) =>
      join.onRef('p.id', '=', 'c.price_list_id').on('p.archived_at', 'is', null),
    )
    .select(['p.id as price_list_id', 'c.discount_percent'])
    .where('c.id', '=', visit.bill_to_id)
    .executeTakeFirst();
  const prices = customer?.price_list_id
    ? await pricesOn(db, customer.price_list_id, day)
    : await defaultPricesOn(db, day);
  return (
    prices && {
      priceListId: prices.priceList.id,
      discountPercent: customer?.discount_percent ?? null,
    }
  );
}

function rejectAccess(reply: FastifyReply, result: 'not-found' | 'forbidden') {
  return result === 'not-found'
    ? sendProblem(reply, 404, 'Einsatz nicht gefunden')
    : sendProblem(
        reply,
        403,
        'Keine Berechtigung',
        'Techniker erfassen nur Einsätze, zu deren Besetzung sie gehören.',
      );
}

/** What the audit log keeps: the recorded facts, not the derived prices. */
function auditView(billing: VisitBilling) {
  return {
    workStartedAt: billing.workStartedAt,
    workEndedAt: billing.workEndedAt,
    outcome: billing.outcome,
    distanceKm: billing.distanceKm,
    customItems: billing.customItems,
  };
}

export function registerBillingRoutes(app: FastifyInstance, deps: { db: Kysely<Database> }): void {
  const { db } = deps;

  app.get<{ Reply: VisitBilling | Problem }>(
    '/visits/:visitId/billing',
    { config: { roles: ['dispatcher', 'accounting', 'management', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const visit = await visitFor(db, params.visitId, user);
      if (visit === 'not-found' || visit === 'forbidden') return rejectAccess(reply, visit);
      return reply.send(await loadBilling(db, visit));
    },
  );

  app.put<{ Reply: VisitBilling | Problem }>(
    '/visits/:visitId/billing',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(billingInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // Accounting and management read, but only dispatchers and the crew record.
      const writer = user.roles.includes('dispatcher') ? user : { ...user, roles: [] };

      const result = await db.transaction().execute(async (trx) => {
        const visit = await visitFor(trx, params.visitId, writer, true);
        if (visit === 'not-found' || visit === 'forbidden') return visit;
        if (visit.version !== input.version) return 'stale' as const;
        if (visit.status !== 'planned') return 'cancelled' as const;
        if (await invoiceOfVisit(trx, visit.id)) return 'invoiced' as const;
        if (LOCKED_JOB.includes(visit.job_status)) return 'locked' as const;
        const conditions = await conditionsFor(trx, visit);
        if (!conditions) return 'no-prices' as const;

        const before = await loadBilling(trx, visit);
        await trx
          .updateTable('visit')
          .set({
            work_started_at: input.workStartedAt,
            work_ended_at: input.workEndedAt,
            outcome: input.outcome,
            distance_km: input.distanceKm,
            price_list_id: conditions.priceListId,
            discount_percent: conditions.discountPercent,
            version: visit.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', visit.id)
          .execute();
        await trx.deleteFrom('visit_custom_item').where('visit_id', '=', visit.id).execute();
        if (input.customItems.length > 0) {
          await trx
            .insertInto('visit_custom_item')
            .values(
              input.customItems.map((item, position) => ({
                visit_id: visit.id,
                position,
                description: item.description,
                quantity: item.quantity,
                unit_price_cents: item.unitPriceCents,
              })),
            )
            .execute();
        }
        const updated = await visitFor(trx, visit.id, user);
        if (updated === 'not-found' || updated === 'forbidden') throw new Error('visit vanished');
        const after = await loadBilling(trx, updated);
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'visit.billing_recorded',
          entityType: 'visit',
          entityId: visit.id,
          changes: {
            ...differences(auditView(before), auditView(after)),
            jobId: visit.job_id,
            plannedStart: visit.planned_start.toISOString(),
            netTotalCents: after.netTotalCents,
          },
        });
        return after;
      });

      if (result === 'not-found' || result === 'forbidden') return rejectAccess(reply, result);
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Der Einsatz wurde inzwischen geändert. Bitte neu laden und die Abrechnung wiederholen.',
        );
      }
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgesagt',
          'Ein abgesagter Einsatz wird nicht abgerechnet.',
        );
      }
      if (result === 'invoiced') {
        return sendProblem(
          reply,
          409,
          'Rechnung vorhanden',
          'Für diesen Einsatz gibt es schon eine Rechnung. Änderungen gehen nur über ein Storno.',
        );
      }
      if (result === 'locked') {
        return sendProblem(
          reply,
          409,
          'Auftrag abgeschlossen',
          'Der Auftrag ist verrechnet oder storniert; die Abrechnung lässt sich nicht mehr ändern.',
        );
      }
      if (result === 'no-prices') {
        return sendProblem(
          reply,
          409,
          'Keine Preisliste',
          'Für den Tag, an dem der Auftrag angelegt wurde, gilt kein Preisstand. Bitte im Admin-Portal einen Preisstand anlegen.',
        );
      }
      return reply.send(result);
    },
  );
}
