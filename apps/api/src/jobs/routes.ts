import type { FastifyInstance } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { SYSTEM_ACTOR, writeAudit } from '../audit.js';
import { hasValidInvoices, settleJob } from '../invoices/settle.js';
import { loadInsuranceClaim } from '../insurers/routes.js';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { unitName } from '../properties/routes.js';
import { differences, likePattern, present, searchTerms, snapshot } from '../records.js';
import { viennaYear } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import {
  EDITABLE,
  JOB_STATUSES,
  TRANSITIONS,
  jobInput,
  jobUpdate,
  statusChange,
  type JobInput,
  type JobStatus,
} from './input.js';

type Job = components['schemas']['Job'];
type JobList = components['schemas']['JobList'];
type JobSummary = components['schemas']['JobSummary'];
type JobHistory = components['schemas']['JobHistory'];
type JobHistoryEntry = components['schemas']['JobHistoryEntry'];
type Db = Kysely<Database> | Transaction<Database>;

const READ = ['dispatcher', 'accounting', 'management'] as const;
const WRITE = ['dispatcher'] as const;

const STATUS_LABELS: Record<JobStatus, string> = {
  open: 'Offen',
  scheduled: 'Geplant',
  in_progress: 'In Arbeit',
  done: 'Erledigt',
  invoiced: 'Verrechnet',
  cancelled: 'Storniert',
};

const idParams = z.object({ jobId: z.uuid() });
const asList = (value: unknown) =>
  value === undefined ? undefined : Array.isArray(value) ? value : [value];
const listQuery = z.object({
  q: z.string().max(100).optional(),
  status: z.preprocess(asList, z.array(z.enum(JOB_STATUSES)).optional()),
  urgency: z.enum(['emergency', 'today', 'normal']).optional(),
  customerId: z.uuid().optional(),
  propertyId: z.uuid().optional(),
  unplanned: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** "A-2026-0001": per year in Vienna, counted inside the caller's transaction. */
async function issueJobNumber(trx: Transaction<Database>, now: Date): Promise<string> {
  const year = viennaYear(now);
  await trx
    .insertInto('job_number_counter')
    .values({ year, next_number: 1 })
    .onConflict((conflict) => conflict.column('year').doNothing())
    .execute();
  const { next_number } = await trx
    .updateTable('job_number_counter')
    .set((eb) => ({ next_number: eb('next_number', '+', 1) }))
    .where('year', '=', year)
    .returning('next_number')
    .executeTakeFirstOrThrow();
  return `A-${year}-${String(next_number - 1).padStart(4, '0')}`;
}

function selectJobs(db: Db) {
  return db
    .selectFrom('job as j')
    .innerJoin('legal_entity as le', 'le.id', 'j.legal_entity_id')
    .innerJoin('customer as c', 'c.id', 'j.client_id')
    .innerJoin('customer as b', 'b.id', 'j.bill_to_id')
    .innerJoin('property as p', 'p.id', 'j.property_id')
    .leftJoin('unit as u', 'u.id', 'j.unit_id')
    .selectAll('j')
    .select([
      'le.name as legal_entity_name',
      'c.number as client_number',
      'c.display_name as client_name',
      'b.number as bill_to_number',
      'b.display_name as bill_to_name',
      'p.display_name as property_name',
      'p.street',
      'p.postal_code',
      'p.city',
      'p.country',
      'u.staircase',
      'u.door',
      'u.label as unit_label',
    ]);
}

type JobRow = Awaited<ReturnType<ReturnType<typeof selectJobs>['executeTakeFirstOrThrow']>>;

function propertyRef(row: JobRow) {
  return {
    id: row.property_id,
    displayName: row.property_name,
    address: {
      street: row.street,
      postalCode: row.postal_code,
      city: row.city,
      country: row.country,
    },
  };
}

function unitRef(row: JobRow) {
  if (!row.unit_id) return undefined;
  return {
    id: row.unit_id,
    displayName: unitName({ staircase: row.staircase, door: row.door, label: row.unit_label }),
  };
}

function toJob(row: JobRow): Job {
  return present({
    id: row.id,
    number: row.number,
    status: row.status,
    cancellationReason: row.cancellation_reason,
    legalEntity: { id: row.legal_entity_id, name: row.legal_entity_name },
    client: { id: row.client_id, number: row.client_number, displayName: row.client_name },
    billTo: { id: row.bill_to_id, number: row.bill_to_number, displayName: row.bill_to_name },
    property: propertyRef(row),
    unit: unitRef(row),
    siteContact: row.site_contact_name
      ? present({
          name: row.site_contact_name,
          phone: row.site_contact_phone,
          email: row.site_contact_email,
        })
      : undefined,
    problemArea: row.problem_area,
    description: row.description,
    urgency: row.urgency,
    channel: row.channel,
    purchaseOrderNumber: row.purchase_order_number,
    notes: row.notes,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }) as Job;
}

async function loadJob(db: Db, id: string): Promise<Job | undefined> {
  const row = await selectJobs(db).where('j.id', '=', id).executeTakeFirst();
  if (!row) return undefined;
  const insuranceClaim = await loadInsuranceClaim(db, id);
  return { ...toJob(row), ...(insuranceClaim ? { insuranceClaim } : {}) };
}

/**
 * Checks everything the job points to. Without a legal entity the default applies.
 * Returns field errors, or the legal entity to use.
 */
async function checkReferences(
  db: Db,
  input: JobInput,
): Promise<{ errors: { pointer: string; detail: string }[]; legalEntityId?: string }> {
  const errors: { pointer: string; detail: string }[] = [];

  const legalEntity = await (
    input.legalEntityId
      ? db.selectFrom('legal_entity').select('id').where('id', '=', input.legalEntityId)
      : db.selectFrom('legal_entity').select('id').where('is_default', '=', true)
  )
    .where('archived_at', 'is', null)
    .executeTakeFirst();
  if (!legalEntity) {
    errors.push({
      pointer: '/legalEntityId',
      detail: input.legalEntityId
        ? 'Diesen Rechtsträger gibt es nicht oder er ist archiviert.'
        : 'Bitte einen Rechtsträger wählen; im Admin-Portal ist keiner als Standard eingetragen.',
    });
  }

  const customers = await db
    .selectFrom('customer')
    .select(['id', 'purchase_order_required'])
    .where('id', 'in', [input.clientId, input.billToId])
    .execute();
  const customer = (id: string) => customers.find((row) => row.id === id);
  if (!customer(input.clientId)) {
    errors.push({ pointer: '/clientId', detail: 'Diesen Kunden gibt es nicht.' });
  }
  const billTo = customer(input.billToId);
  if (!billTo) {
    errors.push({ pointer: '/billToId', detail: 'Diesen Kunden gibt es nicht.' });
  } else if (billTo.purchase_order_required && !input.purchaseOrderNumber) {
    errors.push({
      pointer: '/purchaseOrderNumber',
      detail: 'Dieser Rechnungsempfänger verlangt eine Bestellnummer.',
    });
  }

  const property = await db
    .selectFrom('property')
    .select('id')
    .where('id', '=', input.propertyId)
    .executeTakeFirst();
  if (!property) {
    errors.push({ pointer: '/propertyId', detail: 'Dieses Objekt gibt es nicht.' });
  } else if (input.unitId) {
    const unit = await db
      .selectFrom('unit')
      .select('id')
      .where('id', '=', input.unitId)
      .where('property_id', '=', input.propertyId)
      .executeTakeFirst();
    if (!unit) {
      errors.push({ pointer: '/unitId', detail: 'Diese Einheit gehört nicht zum Objekt.' });
    }
  }

  return legalEntity ? { errors, legalEntityId: legalEntity.id } : { errors };
}

function columns(input: JobInput, legalEntityId: string) {
  return {
    legal_entity_id: legalEntityId,
    client_id: input.clientId,
    bill_to_id: input.billToId,
    property_id: input.propertyId,
    unit_id: input.unitId ?? null,
    site_contact_name: input.siteContact?.name ?? null,
    site_contact_phone: input.siteContact?.phone ?? null,
    site_contact_email: input.siteContact?.email ?? null,
    problem_area: input.problemArea,
    description: input.description,
    urgency: input.urgency,
    channel: input.channel,
    purchase_order_number: input.purchaseOrderNumber ?? null,
    notes: input.notes ?? null,
  };
}

/** Status and its reason are changed only through the status endpoint, so they stay out of "updated". */
function contentView(job: Job) {
  const { status: _status, cancellationReason: _reason, ...content } = job;
  return content;
}

function jobSummary(row: JobRow): JobSummary {
  return present({
    id: row.id,
    number: row.number,
    status: row.status,
    urgency: row.urgency,
    problemArea: row.problem_area,
    client: { id: row.client_id, number: row.client_number, displayName: row.client_name },
    property: propertyRef(row),
    unit: unitRef(row),
    createdAt: row.created_at.toISOString(),
  }) as JobSummary;
}

/** Job summaries by id, e.g. for the dispatch board. */
export async function loadJobSummaries(db: Db, ids: string[]): Promise<Map<string, JobSummary>> {
  if (ids.length === 0) return new Map();
  const rows = await selectJobs(db)
    .where('j.id', 'in', [...new Set(ids)])
    .execute();
  return new Map(rows.map((row) => [row.id, jobSummary(row)]));
}

export function registerJobRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: JobList | Problem }>(
    '/jobs',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;

      let select = selectJobs(db);
      if (query.status && query.status.length > 0)
        select = select.where('j.status', 'in', query.status);
      if (query.urgency) select = select.where('j.urgency', '=', query.urgency);
      if (query.propertyId) select = select.where('j.property_id', '=', query.propertyId);
      if (query.customerId) {
        const customerId = query.customerId;
        select = select.where((eb) =>
          eb.or([eb('j.client_id', '=', customerId), eb('j.bill_to_id', '=', customerId)]),
        );
      }
      for (const term of searchTerms(query.q)) {
        const pattern = likePattern(term);
        select = select.where((eb) =>
          eb.or([
            eb(eb.fn('lower', ['j.number']), 'like', pattern),
            eb(eb.fn('lower', ['c.display_name']), 'like', pattern),
            eb(eb.fn('lower', ['b.display_name']), 'like', pattern),
            eb('p.search_text', 'like', pattern),
          ]),
        );
      }
      if (query.unplanned) {
        select = select.where(({ not, exists, selectFrom }) =>
          not(
            exists(
              selectFrom('visit as v')
                .select('v.id')
                .whereRef('v.job_id', '=', 'j.id')
                .where('v.status', '=', 'planned'),
            ),
          ),
        );
      }
      const rows = await select.orderBy('j.created_at', 'desc').limit(query.limit).execute();

      return { items: rows.map(jobSummary) } as JobList;
    },
  );

  app.post<{ Reply: Job | Problem }>(
    '/jobs',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const input = parseOrReject(jobInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const { errors, legalEntityId } = await checkReferences(trx, input);
        if (errors.length > 0 || !legalEntityId) return { invalid: errors };
        const number = await issueJobNumber(trx, clock());
        const { id } = await trx
          .insertInto('job')
          .values({ ...columns(input, legalEntityId), number, status: 'open', created_by: actor })
          .returning('id')
          .executeTakeFirstOrThrow();
        const job = (await loadJob(trx, id)) as Job;
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'job.created',
          entityType: 'job',
          entityId: id,
          changes: { after: snapshot(job) },
        });
        return job;
      });

      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.code(201).send(result);
    },
  );

  app.get<{ Reply: Job | Problem }>(
    '/jobs/:jobId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const job = await loadJob(db, params.jobId);
      if (!job) return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      return reply.send(job);
    },
  );

  app.put<{ Reply: Job | Problem }>(
    '/jobs/:jobId',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(jobUpdate, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('job')
          .select(['id', 'version', 'status'])
          .where('id', '=', params.jobId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;
        if (!EDITABLE.includes(row.status as JobStatus)) return 'locked' as const;
        const { errors, legalEntityId } = await checkReferences(trx, input);
        if (errors.length > 0 || !legalEntityId) return { invalid: errors };

        const before = (await loadJob(trx, row.id)) as Job;
        await trx
          .updateTable('job')
          .set({
            ...columns(input, legalEntityId),
            version: row.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', row.id)
          .execute();
        const after = (await loadJob(trx, row.id)) as Job;
        const changes = differences(contentView(before), contentView(after));
        if (Object.keys(changes).length > 0) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'job.updated',
            entityType: 'job',
            entityId: row.id,
            changes,
          });
        }
        return after;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Der Auftrag wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      if (result === 'locked') {
        return sendProblem(
          reply,
          409,
          'Nicht änderbar',
          'Verrechnete oder stornierte Aufträge lassen sich nicht ändern.',
        );
      }
      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.send(result);
    },
  );

  app.post<{ Reply: Job | Problem }>(
    '/jobs/:jobId/status',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(statusChange, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('job')
          .select(['id', 'version', 'status'])
          .where('id', '=', params.jobId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        const from = row.status as JobStatus;
        if (from === input.status) return (await loadJob(trx, row.id)) as Job;
        if (!TRANSITIONS[from].includes(input.status)) return { from, to: input.status };
        if (input.status === 'cancelled' && (await hasValidInvoices(trx, row.id))) {
          return 'has-invoices' as const;
        }

        await trx
          .updateTable('job')
          .set({
            status: input.status,
            cancellation_reason: input.status === 'cancelled' ? (input.reason ?? null) : null,
            version: row.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', row.id)
          .execute();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'job.status_changed',
          entityType: 'job',
          entityId: row.id,
          changes: {
            status: { before: from, after: input.status },
            ...(input.reason ? { reason: input.reason } : {}),
          },
        });
        // Done with every billed visit invoiced: straight on to "invoiced".
        if (input.status === 'done') await settleJob(trx, row.id, actor);
        return (await loadJob(trx, row.id)) as Job;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      if (result === 'has-invoices') {
        return sendProblem(
          reply,
          409,
          'Rechnungen vorhanden',
          'Der Auftrag hat ausgestellte Rechnungen. Bitte zuerst stornieren.',
        );
      }
      if ('from' in result) {
        return sendProblem(
          reply,
          409,
          'Statuswechsel nicht möglich',
          `Von „${STATUS_LABELS[result.from]}“ nach „${STATUS_LABELS[result.to]}“ ist kein Wechsel möglich.`,
        );
      }
      return reply.send(result);
    },
  );

  app.get<{ Reply: JobHistory | Problem }>(
    '/jobs/:jobId/history',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const exists = await db
        .selectFrom('job')
        .select('id')
        .where('id', '=', params.jobId)
        .executeTakeFirst();
      if (!exists) return sendProblem(reply, 404, 'Auftrag nicht gefunden');

      const rows = await db
        .selectFrom('audit_log as a')
        .leftJoin('app_user as u', 'u.subject', 'a.actor_subject')
        .select([
          'a.occurred_at',
          'a.actor_subject',
          'a.action',
          'a.changes',
          'u.name',
          'u.username',
        ])
        .where((eb) =>
          eb.or([
            eb.and([eb('a.entity_type', '=', 'job'), eb('a.entity_id', '=', params.jobId)]),
            eb.and([
              eb('a.entity_type', 'in', ['visit', 'invoice']),
              eb(sql<string>`a.changes->>'jobId'`, '=', params.jobId),
            ]),
            // A collective invoice names all its jobs.
            eb.and([
              eb('a.entity_type', '=', 'invoice'),
              eb(
                sql<boolean>`a.changes->'jobIds' @> jsonb_build_array(${params.jobId}::text)`,
                '=',
                true,
              ),
            ]),
          ]),
        )
        .orderBy('a.id')
        .execute();

      const items = rows.flatMap((row): JobHistoryEntry | [] => {
        const changes = (row.changes ?? {}) as Record<string, unknown>;
        const actor =
          row.actor_subject === SYSTEM_ACTOR ? 'System' : (row.name ?? row.username ?? 'Unbekannt');
        const base = { occurredAt: row.occurred_at.toISOString(), actor };
        if (row.action === 'job.status_changed') {
          const status = changes.status as { before: JobStatus; after: JobStatus };
          return present({
            ...base,
            action: 'status_changed' as const,
            fromStatus: status.before,
            toStatus: status.after,
            reason: changes.reason as string | undefined,
          });
        }
        if (row.action === 'visit.planned') {
          const after = changes.after as { plannedStart: string };
          return { ...base, action: 'visit_planned', visitStart: after.plannedStart };
        }
        if (row.action === 'visit.updated') {
          const fields = Object.keys(changes)
            .filter((key) => key !== 'jobId' && key !== 'plannedStartAfter')
            .sort();
          return {
            ...base,
            action: 'visit_changed',
            visitStart: changes.plannedStartAfter as string,
            fields,
          };
        }
        if (row.action === 'visit.cancelled') {
          return present({
            ...base,
            action: 'visit_cancelled' as const,
            visitStart: changes.plannedStart as string,
            reason: changes.reason as string | undefined,
          });
        }
        if (row.action === 'invoice.held') {
          return present({
            ...base,
            action: 'invoice_held' as const,
            reason: ((changes.reasons as string[] | undefined) ?? []).join('; '),
            automatic: changes.automatic === true || undefined,
          });
        }
        if (row.action === 'invoice.not_issued') {
          return {
            ...base,
            action: 'invoice_not_issued' as const,
            reason: changes.reason as string,
          };
        }
        if (row.action === 'invoice.discarded') {
          return { ...base, action: 'invoice_discarded' as const };
        }
        if (row.action === 'invoice.cancelled') {
          return {
            ...base,
            action: 'invoice_cancelled' as const,
            invoiceNumber: changes.number as string,
            cancellationNumber: changes.cancellationNumber as string,
            reason: changes.reason as string,
          };
        }
        if (row.action === 'invoice.issued') {
          return present({
            ...base,
            action: 'invoice_issued' as const,
            invoiceNumber: changes.number as string,
            automatic: changes.automatic === true || undefined,
          });
        }
        if (row.action === 'invoice.payment_recorded' || row.action === 'invoice.payment_removed') {
          return {
            ...base,
            action:
              row.action === 'invoice.payment_recorded'
                ? ('payment_recorded' as const)
                : ('payment_removed' as const),
            invoiceNumber: changes.invoiceNumber as string,
            amountCents: changes.amountCents as number,
          };
        }
        if (
          row.action === 'invoice.dunning_hold_set' ||
          row.action === 'invoice.dunning_hold_lifted'
        ) {
          return {
            ...base,
            action:
              row.action === 'invoice.dunning_hold_set'
                ? ('dunning_hold_set' as const)
                : ('dunning_hold_lifted' as const),
            invoiceNumber: changes.invoiceNumber as string,
            reason: changes.reason as string,
            holdUntil: changes.until as string,
          };
        }
        if (row.action === 'invoice.dunning_issued') {
          return {
            ...base,
            action: 'dunning_issued' as const,
            invoiceNumber: changes.invoiceNumber as string,
            dunningLevel: changes.level as JobHistoryEntry['dunningLevel'],
            amountCents: changes.totalCents as number,
          };
        }
        if (row.action.endsWith('.mail_queued')) {
          return present({
            ...base,
            action: 'mail_queued' as const,
            mailKind: changes.kind as JobHistoryEntry['mailKind'],
            recipient: changes.recipient as string,
            invoiceNumber: changes.invoiceNumber as string | undefined,
          });
        }
        if (row.action === 'visit.progress_reported') {
          return {
            ...base,
            action: 'visit_progress' as const,
            visitStart: changes.plannedStart as string,
            progressStep: changes.step as JobHistoryEntry['progressStep'],
            progressAt: changes.at as string,
          };
        }
        if (row.action === 'visit.billing_recorded') {
          return {
            ...base,
            action: 'billing_recorded' as const,
            visitStart: changes.plannedStart as string,
          };
        }
        const signedKinds = {
          'visit.work_report_signed': 'work_report_signed',
          'visit.order_signed': 'order_signed',
          'visit.assignment_signed': 'assignment_signed',
        } as const;
        if (row.action in signedKinds) {
          const signatures = changes.signatures as {
            customer?: unknown;
            customerAbsentReason?: string;
          };
          return {
            ...base,
            action: signedKinds[row.action as keyof typeof signedKinds],
            visitStart: changes.plannedStart as string,
            documentVersion: changes.version as number,
            customerSigned: signatures.customer !== undefined,
            reason: signatures.customerAbsentReason,
          };
        }
        if (row.action === 'visit.damage_report_created') {
          return {
            ...base,
            action: 'damage_report_created' as const,
            visitStart: changes.plannedStart as string,
            damageReportVersion: changes.version as number,
          };
        }
        if (row.action === 'visit.report_recorded') {
          return {
            ...base,
            action: 'report_recorded' as const,
            visitStart: changes.plannedStart as string,
          };
        }
        if (row.action === 'job.updated') {
          return { ...base, action: 'updated', fields: Object.keys(changes).sort() };
        }
        if (
          row.action === 'job.insurance_claim_set' ||
          row.action === 'job.insurance_claim_removed'
        ) {
          const insurer = changes.insurer as
            { name?: string } | { after?: { name?: string } } | undefined;
          const name =
            insurer && 'name' in insurer
              ? insurer.name
              : insurer && 'after' in insurer
                ? insurer.after?.name
                : undefined;
          return present({
            ...base,
            action:
              row.action === 'job.insurance_claim_set'
                ? ('insurance_claim_set' as const)
                : ('insurance_claim_removed' as const),
            insurerName: name,
          });
        }
        if (row.action === 'job.created') return { ...base, action: 'created' };
        // Not part of the history, e.g. photos: they show at the visit.
        return [];
      });
      return { items };
    },
  );
}
