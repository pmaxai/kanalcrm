import { loadMyLegalTexts, requiredDocuments } from '../legal-texts/routes.js';
import { invoicedAt } from '../invoices/settle.js';
import { loadMedia } from '../media/routes.js';
import { defaultValidity } from '../video-shares/routes.js';
import { loadCatalog, loadReports } from '../reports/routes.js';
import { loadRoutes } from '../distances/visits.js';
import type { FastifyInstance } from 'fastify';
import { sql, type Kysely } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { visitConditions } from '../billing/conditions.js';
import { billingOfVisit, LOCKED_JOB } from '../billing/routes.js';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { unitName } from '../properties/routes.js';
import { present } from '../records.js';
import { technicianRef } from '../technicians.js';
import { viennaDate } from '../time.js';
import { loadRules } from '../invoices/review.js';
import { parseOrReject } from '../validation.js';
import { vatOf, vatStatusOn } from '../vat/status.js';
import { loadProgress } from './progress-state.js';
import { scheduleQuery } from './routes.js';

type MyVisit = components['schemas']['MyVisit'];
type MyVisitList = components['schemas']['MyVisitList'];
type VisitPrices = components['schemas']['VisitPrices'];
type MyVisitBilling = components['schemas']['MyVisitBilling'];

const MINUTE = 60_000;

/**
 * Prices of a visit for the app: what billing would use, and VAT by the legal entity's status on
 * the planned day (PO decision, 15.12.2026: technicians quote prices without network).
 */
async function pricesOf(
  db: Kysely<Database>,
  row: {
    planned_start: Date;
    price_list_id: string | null;
    discount_percent: number | null;
    legal_entity_id: string;
    bill_to_id: string;
    job_created_at: Date;
  },
): Promise<VisitPrices | undefined> {
  const conditions = await visitConditions(db, {
    priceListId: row.price_list_id,
    discountPercent: row.discount_percent,
    billToId: row.bill_to_id,
    jobCreatedAt: row.job_created_at,
  });
  if (!conditions) return undefined;
  const vatStatus = await vatStatusOn(db, row.legal_entity_id, viennaDate(row.planned_start));
  return present({
    priceListName: conditions.priceList.name,
    period: conditions.period,
    discountPercent: conditions.discountPercent,
    vat: vatStatus ? vatOf(vatStatus) : undefined,
  }) as VisitPrices;
}

/** Recorded billing of a visit as the CRM calculates it, for the app; undefined until recorded. */
async function billingOf(
  db: Kysely<Database>,
  visitId: string,
  jobStatus: string,
): Promise<MyVisitBilling | undefined> {
  const billing = await billingOfVisit(db, visitId);
  if (!billing?.recorded) return undefined;
  return {
    workStartedAt: billing.workStartedAt as string,
    workEndedAt: billing.workEndedAt as string,
    outcome: billing.outcome as MyVisitBilling['outcome'],
    distanceKm: billing.distanceKm as number,
    customItems: billing.customItems,
    lineItems: billing.lineItems,
    netTotalCents: billing.netTotalCents,
    locked: Boolean(billing.invoice) || LOCKED_JOB.includes(jobStatus),
  };
}

/** Kilometres of the latest recorded visit at the same property, as a suggestion for billing. */
async function suggestedDistance(
  db: Kysely<Database>,
  visitId: string,
  propertyId: string,
): Promise<number | undefined> {
  const latest = await db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .select('v.distance_km')
    .where('j.property_id', '=', propertyId)
    .where('v.id', '<>', visitId)
    .where('v.status', '=', 'planned')
    .where('v.distance_km', 'is not', null)
    .where('v.outcome', 'is not', null)
    .where('v.work_started_at', 'is not', null)
    .where('v.work_ended_at', 'is not', null)
    .orderBy('v.work_started_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return latest?.distance_km ?? undefined;
}

/**
 * Planned visits of one technician that fall into or reach into the range, with what is needed on
 * site, prices included. Leaves out cancelled visits, visits of cancelled jobs, customer and invoice
 * data.
 */
export async function loadMyVisits(
  db: Kysely<Database>,
  userId: string,
  filter: { range: { from: Date; to: Date } } | { visitId: string },
): Promise<MyVisit[]> {
  let select = db
    .selectFrom('visit as v')
    .innerJoin('visit_crew as mine', (join) =>
      join.onRef('mine.visit_id', '=', 'v.id').on('mine.user_id', '=', userId),
    )
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('property as p', 'p.id', 'j.property_id')
    .leftJoin('unit as u', 'u.id', 'j.unit_id')
    .select([
      'v.id',
      'v.planned_start',
      'v.duration_minutes',
      'v.notes',
      'v.version',
      'v.price_list_id',
      'v.discount_percent',
      'j.id as job_id',
      'j.legal_entity_id',
      'j.bill_to_id',
      'j.created_at as job_created_at',
      'j.number',
      'j.status as job_status',
      'j.problem_area',
      'j.description',
      'j.urgency',
      'j.site_contact_name',
      'j.site_contact_phone',
      'p.id as property_id',
      'p.display_name as property_name',
      'p.street',
      'p.postal_code',
      'p.city',
      'p.country',
      'p.access_notes',
      'u.id as unit_id',
      'u.staircase',
      'u.door',
      'u.label as unit_label',
    ])
    .where('v.status', '=', 'planned')
    .where('j.status', '<>', 'cancelled');
  if ('visitId' in filter) {
    select = select.where('v.id', '=', filter.visitId);
  } else {
    const { from, to } = filter.range;
    select = select
      .where('v.planned_start', '<', to)
      .where(sql<Date>`v.planned_start + v.duration_minutes * interval '1 minute'`, '>', from);
  }
  const rows = await select.orderBy('v.planned_start').orderBy('v.created_at').execute();
  if (rows.length === 0) return [];
  const progress = await loadProgress(
    db,
    rows.map((row) => row.id),
  );
  const prices = new Map<string, VisitPrices | undefined>();
  const billing = new Map<string, MyVisitBilling | undefined>();
  const distances = new Map<string, number | undefined>();
  for (const row of rows) {
    prices.set(row.id, await pricesOf(db, row));
    billing.set(row.id, await billingOf(db, row.id, row.job_status));
    distances.set(row.id, await suggestedDistance(db, row.id, row.property_id));
  }
  const routes = await loadRoutes(
    db,
    rows.map((row) => row.id),
  );
  const reports = await loadReports(
    db,
    rows.map((row) => row.id),
  );
  const media = await loadMedia(
    db,
    rows.map((row) => row.id),
  );
  // Videos until the invoice (PO, 17.12.2026).
  const invoiced = await invoicedAt(
    db,
    rows.map((row) => row.id),
  );
  // For the head of the work report the app makes on the iPhone.
  const entities = await db
    .selectFrom('legal_entity')
    .select(['id', 'name', 'street', 'postal_code', 'city', 'country', 'phone', 'email'])
    .where('id', 'in', [...new Set(rows.map((row) => row.legal_entity_id))])
    .execute();
  // What the customer signs at each visit (PO decisions, 17.12.2026).
  const required = await requiredDocuments(
    db,
    rows.map((row) => row.id),
    new Date(),
  );
  const customItemsReviewed = (await loadRules(db)).some(
    (rule) => rule.key === 'custom_items' && rule.enabled,
  );

  const crew = await db
    .selectFrom('visit_crew as c')
    .innerJoin('app_user as u', 'u.id', 'c.user_id')
    .select(['c.visit_id', 'c.is_lead_technician', 'u.id', 'u.name', 'u.username'])
    .where(
      'c.visit_id',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('c.is_lead_technician', 'desc')
    .orderBy(sql`coalesce(u.name, u.username)`)
    .execute();

  return rows.map((row) => {
    const own = crew.filter((member) => member.visit_id === row.id);
    const lead = own.find((member) => member.is_lead_technician) ?? own[0];
    return present({
      id: row.id,
      plannedStart: row.planned_start.toISOString(),
      plannedEnd: new Date(
        row.planned_start.getTime() + row.duration_minutes * MINUTE,
      ).toISOString(),
      durationMinutes: row.duration_minutes,
      crew: own.map(technicianRef),
      leadTechnician: lead ? technicianRef(lead) : undefined,
      notes: row.notes,
      progress: progress.get(row.id) ?? { state: 'not_started' },
      prices: prices.get(row.id),
      billing: billing.get(row.id),
      suggestedDistanceKm: distances.get(row.id),
      route: routes.get(row.id),
      report: reports.get(row.id),
      // Older apps know only photos (ADR 0018); videos come in a field of their own.
      media: nonEmpty(media.get(row.id)?.filter((item) => item.kind === 'photo')),
      videos: nonEmpty(media.get(row.id)?.filter((item) => item.kind === 'video')),
      invoicedAt: invoiced.get(row.id)?.toISOString(),
      requiredDocuments: required.get(row.id),
      customItemsReviewed,
      version: row.version,
      job: present({
        id: row.job_id,
        number: row.number,
        status: row.job_status,
        problemArea: row.problem_area,
        description: row.description,
        urgency: row.urgency,
        property: present({
          id: row.property_id,
          displayName: row.property_name,
          address: {
            street: row.street,
            postalCode: row.postal_code,
            city: row.city,
            country: row.country,
          },
          accessNotes: row.access_notes,
        }),
        unit: row.unit_id
          ? {
              id: row.unit_id,
              displayName: unitName({
                staircase: row.staircase,
                door: row.door,
                label: row.unit_label,
              }),
            }
          : undefined,
        siteContact: row.site_contact_name
          ? present({ name: row.site_contact_name, phone: row.site_contact_phone })
          : undefined,
        legalEntity: legalEntityOf(entities.find((entity) => entity.id === row.legal_entity_id)),
      }),
    }) as MyVisit;
  });
}

function legalEntityOf(
  entity:
    | {
        name: string;
        street: string;
        postal_code: string;
        city: string;
        country: string;
        phone: string | null;
        email: string | null;
      }
    | undefined,
): MyVisit['job']['legalEntity'] {
  if (!entity) return undefined;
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
  }) as MyVisit['job']['legalEntity'];
}

export function registerMyVisitRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; shareLinks?: boolean },
): void {
  const { db } = deps;

  app.get<{ Reply: MyVisitList | Problem }>(
    '/my-visits',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const query = parseOrReject(scheduleQuery, request.query, reply);
      if (!query) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      return {
        items: await loadMyVisits(db, user.id, { range: query }),
        // The app reports without network too, so it keeps the choices with the visits.
        reportCatalog: await loadCatalog(db),
        // And the released texts to sign.
        legalTexts: await loadMyLegalTexts(db),
        // Share links for videos, if the object storage is set up (ADR 0026).
        videoShareDefault: deps.shareLinks ? await defaultValidity(db) : undefined,
      };
    },
  );
}

const nonEmpty = <T>(items: T[] | undefined) => (items && items.length > 0 ? items : undefined);
