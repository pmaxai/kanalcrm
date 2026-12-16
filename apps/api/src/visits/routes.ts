import { loadRoutes, refreshRoutes } from '../distances/visits.js';
import type { Router } from '../distances/osrm.js';
import type { FastifyInstance } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { invoiceOfVisit } from '../billing/routes.js';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { optionalText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { loadJobSummaries } from '../jobs/routes.js';
import { queueVisitMails } from '../mail/visit-mail.js';
import { differences, present } from '../records.js';
import { loadTechnicians, notTechnicians, technicianRef } from '../technicians.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { loadProgress } from './progress-state.js';

type Visit = components['schemas']['Visit'];
type VisitList = components['schemas']['VisitList'];
type Schedule = components['schemas']['Schedule'];
type VisitConflict = components['schemas']['VisitConflict'];
type Db = Kysely<Database> | Transaction<Database>;

/** Visits can be planned while the job is still open or in work. */
const PLANNABLE = ['open', 'scheduled', 'in_progress'];

const MINUTE = 60_000;
const QUARTER = 15 * MINUTE;

const fields = {
  plannedStart: z.iso
    .datetime({ offset: true, error: 'Bitte einen Zeitpunkt angeben.' })
    .transform((value) => new Date(value))
    .refine(
      (date) => date.getTime() % QUARTER === 0,
      'Bitte im 15-Minuten-Raster planen, z. B. 08:00, 08:15 oder 08:30.',
    ),
  durationMinutes: z
    .number()
    .int()
    .min(15, 'Mindestens 15 Minuten.')
    .max(720, 'Höchstens 12 Stunden.')
    .refine((minutes) => minutes % 15 === 0, 'Bitte in Viertelstunden angeben.'),
  crewIds: z
    .array(z.uuid())
    .min(1, 'Bitte mindestens einen Techniker wählen.')
    .max(10)
    .transform((ids) => [...new Set(ids)]),
  leadTechnicianId: z.uuid('Bitte einen Einsatzleiter wählen.'),
  notes: optionalText(1000),
  startSiteId: z.uuid('Bitte eine Außenstelle wählen.').optional(),
};
const visitInput = z.object(fields).strict();
const visitUpdate = z.object({ ...fields, version: z.number().int().min(1) }).strict();
const visitCancel = z.object({ reason: optionalText(500) }).strict();
type VisitInput = z.infer<typeof visitInput>;

const DAY = 24 * 60 * MINUTE;
const instant = z.iso
  .datetime({ offset: true, error: 'Bitte einen Zeitpunkt angeben.' })
  .transform((value) => new Date(value));
export const scheduleQuery = z
  .object({ from: instant, to: instant })
  .refine((range) => range.to > range.from, {
    path: ['to'],
    message: 'Das Ende muss nach dem Beginn liegen.',
  })
  .refine((range) => range.to.getTime() - range.from.getTime() <= 15 * DAY, {
    path: ['to'],
    message: 'Höchstens 15 Tage auf einmal.',
  });

const jobParams = z.object({ jobId: z.uuid() });
const visitParams = z.object({ visitId: z.uuid() });

const end = (start: Date, minutes: number) => new Date(start.getTime() + minutes * MINUTE);

/** Other planned visits of the crew that overlap this one; warned about, never blocked. */
async function conflicts(
  db: Db,
  visit: { id: string; start: Date; minutes: number; crewIds: string[] },
): Promise<VisitConflict[]> {
  if (visit.crewIds.length === 0) return [];
  const rows = await db
    .selectFrom('visit_crew as c')
    .innerJoin('visit as v', 'v.id', 'c.visit_id')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('app_user as u', 'u.id', 'c.user_id')
    .select([
      'v.id',
      'v.job_id',
      'j.number',
      'v.planned_start',
      'v.duration_minutes',
      'u.id as user_id',
      'u.name',
      'u.username',
    ])
    .where('c.user_id', 'in', visit.crewIds)
    .where('v.id', '<>', visit.id)
    .where('v.status', '=', 'planned')
    .where('v.planned_start', '<', end(visit.start, visit.minutes))
    .where(sql<Date>`v.planned_start + v.duration_minutes * interval '1 minute'`, '>', visit.start)
    .orderBy('v.planned_start')
    .execute();
  return rows.map((row) => ({
    visitId: row.id,
    jobId: row.job_id,
    jobNumber: row.number,
    technician: technicianRef({ id: row.user_id, name: row.name, username: row.username }),
    plannedStart: row.planned_start.toISOString(),
    plannedEnd: end(row.planned_start, row.duration_minutes).toISOString(),
  }));
}

async function loadVisits(
  db: Db,
  where: { jobId?: string; visitId?: string; plannedBetween?: { from: Date; to: Date } },
): Promise<Visit[]> {
  let select = db.selectFrom('visit').selectAll().orderBy('planned_start').orderBy('created_at');
  if (where.jobId) select = select.where('job_id', '=', where.jobId);
  if (where.visitId) select = select.where('id', '=', where.visitId);
  if (where.plannedBetween) {
    const { from, to } = where.plannedBetween;
    select = select
      .where('status', '=', 'planned')
      .where('planned_start', '<', to)
      .where(sql<Date>`planned_start + duration_minutes * interval '1 minute'`, '>', from);
  }
  const visits = await select.execute();
  if (visits.length === 0) return [];
  const crew = await db
    .selectFrom('visit_crew as c')
    .innerJoin('app_user as u', 'u.id', 'c.user_id')
    .select(['c.visit_id', 'c.is_lead_technician', 'u.id', 'u.name', 'u.username'])
    .where(
      'c.visit_id',
      'in',
      visits.map((visit) => visit.id),
    )
    .orderBy('c.is_lead_technician', 'desc')
    .orderBy(sql`coalesce(u.name, u.username)`)
    .execute();
  const progress = await loadProgress(
    db,
    visits.map((visit) => visit.id),
  );
  const routes = await loadRoutes(
    db,
    visits.map((visit) => visit.id),
  );
  const siteIds = [
    ...new Set(visits.map((visit) => visit.start_site_id).filter((id) => id !== null)),
  ];
  const sites = new Map(
    siteIds.length === 0
      ? []
      : (
          await db
            .selectFrom('legal_entity_site')
            .select(['id', 'name'])
            .where('id', 'in', siteIds)
            .execute()
        ).map((site) => [site.id, site]),
  );

  return Promise.all(
    visits.map(async (visit) => {
      const own = crew.filter((member) => member.visit_id === visit.id);
      const lead = own.find((member) => member.is_lead_technician) ?? own[0];
      return present({
        id: visit.id,
        jobId: visit.job_id,
        status: visit.status,
        plannedStart: visit.planned_start.toISOString(),
        plannedEnd: end(visit.planned_start, visit.duration_minutes).toISOString(),
        durationMinutes: visit.duration_minutes,
        crew: own.map(technicianRef),
        leadTechnician: lead ? technicianRef(lead) : undefined,
        notes: visit.notes,
        cancellationReason: visit.cancellation_reason,
        startSite: visit.start_site_id ? sites.get(visit.start_site_id) : undefined,
        route: routes.get(visit.id),
        conflicts:
          visit.status === 'planned'
            ? await conflicts(db, {
                id: visit.id,
                start: visit.planned_start,
                minutes: visit.duration_minutes,
                crewIds: own.map((member) => member.id),
              })
            : [],
        progress: progress.get(visit.id) ?? { state: 'not_started' },
        version: visit.version,
        createdAt: visit.created_at.toISOString(),
        updatedAt: visit.updated_at.toISOString(),
      }) as Visit;
    }),
  );
}

async function checkCrew(db: Db, input: VisitInput) {
  const found = await loadTechnicians(db, input.crewIds);
  const errors = notTechnicians(input.crewIds, found, 'crewIds');
  if (!input.crewIds.includes(input.leadTechnicianId)) {
    errors.push({
      pointer: '/leadTechnicianId',
      detail: 'Der Einsatzleiter muss zur Besetzung gehören.',
    });
  }
  return errors;
}

/**
 * The branch office a visit starts from must belong to the legal entity of the job and be active;
 * an archived one may stay where it was chosen before. Without one, the seat counts.
 */
async function checkStartSite(
  db: Db,
  legalEntityId: string,
  startSiteId: string | undefined,
  current: string | null = null,
) {
  if (!startSiteId || startSiteId === current) return [];
  const site = await db
    .selectFrom('legal_entity_site')
    .select('id')
    .where('id', '=', startSiteId)
    .where('legal_entity_id', '=', legalEntityId)
    .where('archived_at', 'is', null)
    .executeTakeFirst();
  return site
    ? []
    : [
        {
          pointer: '/startSiteId',
          detail: 'Bitte eine aktive Außenstelle des Rechtsträgers dieses Auftrags wählen.',
        },
      ];
}

async function saveCrew(trx: Transaction<Database>, visitId: string, input: VisitInput) {
  await trx.deleteFrom('visit_crew').where('visit_id', '=', visitId).execute();
  await trx
    .insertInto('visit_crew')
    .values(
      input.crewIds.map((user_id) => ({
        visit_id: visitId,
        user_id,
        is_lead_technician: user_id === input.leadTechnicianId,
      })),
    )
    .execute();
}

/**
 * Keeps the job status in step with its visits: an open job with a planned visit becomes
 * "scheduled", a scheduled job without one goes back to "open". Other statuses stay.
 */
async function syncJobStatus(trx: Transaction<Database>, jobId: string, actor: string) {
  const job = await trx
    .selectFrom('job')
    .select(['status', 'version'])
    .where('id', '=', jobId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (job.status !== 'open' && job.status !== 'scheduled') return;
  const planned = await trx
    .selectFrom('visit')
    .select('id')
    .where('job_id', '=', jobId)
    .where('status', '=', 'planned')
    .executeTakeFirst();
  const target = planned ? 'scheduled' : 'open';
  if (target === job.status) return;
  await trx
    .updateTable('job')
    .set({ status: target, version: job.version + 1, updated_at: new Date() })
    .where('id', '=', jobId)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'job.status_changed',
    entityType: 'job',
    entityId: jobId,
    changes: {
      status: { before: job.status, after: target },
      reason: planned ? 'Einsatz geplant' : 'Kein Einsatz mehr geplant',
    },
  });
}

/** For the audit log: what was planned, without derived values. */
function auditView(visit: Visit) {
  const {
    conflicts: _conflicts,
    progress: _progress,
    // Calculated by the system from start point and property; not a change by a person.
    route: _route,
    plannedEnd: _end,
    version: _version,
    createdAt: _created,
    updatedAt: _updated,
    ...data
  } = visit;
  return data;
}

export function registerVisitRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mail: MailSettings; router?: Router },
): void {
  const { db, clock, mail, router } = deps;

  /**
   * Calculates the distance right away when the routing service answers; otherwise the worker
   * does it later. Planning never fails because of the routing service.
   */
  async function withRoute(visit: Visit): Promise<Visit> {
    if (!router) return visit;
    try {
      await refreshRoutes(db, router, { visitIds: [visit.id], now: clock() });
    } catch {
      return visit;
    }
    const route = (await loadRoutes(db, [visit.id])).get(visit.id);
    return route ? { ...visit, route } : visit;
  }

  app.get<{ Reply: Schedule | Problem }>(
    '/visits',
    { config: { roles: ['dispatcher', 'accounting', 'management'] } },
    async (request, reply) => {
      const query = parseOrReject(scheduleQuery, request.query, reply);
      if (!query) return reply;
      const visits = await loadVisits(db, { plannedBetween: query });
      const jobs = await loadJobSummaries(
        db,
        visits.map((visit) => visit.jobId),
      );
      return {
        items: visits.flatMap((visit) => {
          const job = jobs.get(visit.jobId);
          return job ? [{ visit, job }] : [];
        }),
      };
    },
  );

  app.get<{ Reply: VisitList | Problem }>(
    '/jobs/:jobId/visits',
    { config: { roles: ['dispatcher', 'accounting', 'management'] } },
    async (request, reply) => {
      const params = parseOrReject(jobParams, request.params, reply);
      if (!params) return reply;
      const job = await db
        .selectFrom('job')
        .select('id')
        .where('id', '=', params.jobId)
        .executeTakeFirst();
      if (!job) return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      return { items: await loadVisits(db, { jobId: params.jobId }) };
    },
  );

  app.post<{ Reply: Visit | Problem }>(
    '/jobs/:jobId/visits',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(jobParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(visitInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');

      const result = await db.transaction().execute(async (trx) => {
        const job = await trx
          .selectFrom('job')
          .select(['id', 'status', 'created_by', 'legal_entity_id'])
          .where('id', '=', params.jobId)
          .forUpdate()
          .executeTakeFirst();
        if (!job) return 'not-found' as const;

        // Technicians without the dispatcher role plan only their own follow-ups.
        if (!user.roles.includes('dispatcher')) {
          const earlierVisit = await trx
            .selectFrom('visit_crew as c')
            .innerJoin('visit as v', 'v.id', 'c.visit_id')
            .select('v.id')
            .where('v.job_id', '=', job.id)
            .where('c.user_id', '=', user.id)
            .executeTakeFirst();
          const ownJob = job.created_by === user.subject || earlierVisit !== undefined;
          if (!ownJob || !input.crewIds.includes(user.id)) return 'not-own' as const;
        }
        if (!PLANNABLE.includes(job.status)) return 'not-plannable' as const;
        const errors = [
          ...(await checkCrew(trx, input)),
          ...(await checkStartSite(trx, job.legal_entity_id, input.startSiteId)),
        ];
        if (errors.length > 0) return { invalid: errors };

        const { id } = await trx
          .insertInto('visit')
          .values({
            job_id: job.id,
            status: 'planned',
            planned_start: input.plannedStart,
            duration_minutes: input.durationMinutes,
            notes: input.notes ?? null,
            start_site_id: input.startSiteId ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await saveCrew(trx, id, input);
        await syncJobStatus(trx, job.id, user.subject);
        const [visit] = (await loadVisits(trx, { visitId: id })) as [Visit];
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'visit.planned',
          entityType: 'visit',
          entityId: id,
          changes: { jobId: job.id, after: auditView(visit) },
        });
        await queueVisitMails(
          trx,
          id,
          { kind: 'planned' },
          { actor: user.subject, now: clock(), mail },
        );
        return visit;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      if (result === 'not-own') {
        return sendProblem(
          reply,
          403,
          'Keine Berechtigung',
          'Techniker planen nur eigene Folgetermine: mit sich selbst in der Besetzung, für Aufträge, die sie angelegt haben oder bei denen sie schon im Einsatz waren.',
        );
      }
      if (result === 'not-plannable') {
        return sendProblem(
          reply,
          409,
          'Kein Einsatz möglich',
          'Für erledigte, verrechnete oder stornierte Aufträge lassen sich keine Einsätze planen.',
        );
      }
      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.code(201).send(await withRoute(result));
    },
  );

  app.put<{ Reply: Visit | Problem }>(
    '/visits/:visitId',
    { config: { roles: ['dispatcher'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(visitUpdate, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('visit as v')
          .innerJoin('job as j', 'j.id', 'v.job_id')
          .select([
            'v.id',
            'v.job_id',
            'v.status',
            'v.version',
            'v.start_site_id',
            'j.legal_entity_id',
          ])
          .where('v.id', '=', params.visitId)
          .forUpdate('v')
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;
        if (row.status !== 'planned') return 'cancelled' as const;
        const errors = [
          ...(await checkCrew(trx, input)),
          ...(await checkStartSite(trx, row.legal_entity_id, input.startSiteId, row.start_site_id)),
        ];
        if (errors.length > 0) return { invalid: errors };

        const [before] = (await loadVisits(trx, { visitId: row.id })) as [Visit];
        await trx
          .updateTable('visit')
          .set({
            planned_start: input.plannedStart,
            duration_minutes: input.durationMinutes,
            notes: input.notes ?? null,
            start_site_id: input.startSiteId ?? null,
            version: row.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', row.id)
          .execute();
        await saveCrew(trx, row.id, input);
        const [after] = (await loadVisits(trx, { visitId: row.id })) as [Visit];
        const changes = differences(auditView(before), auditView(after));
        if (Object.keys(changes).length > 0) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'visit.updated',
            entityType: 'visit',
            entityId: row.id,
            changes: { jobId: row.job_id, plannedStartAfter: after.plannedStart, ...changes },
          });
        }
        // Crew and notes are internal; only a new time is news for the customer.
        if (before.plannedStart !== after.plannedStart || before.plannedEnd !== after.plannedEnd) {
          await queueVisitMails(
            trx,
            row.id,
            {
              kind: 'changed',
              before: { start: new Date(before.plannedStart), end: new Date(before.plannedEnd) },
            },
            { actor, now: clock(), mail },
          );
        }
        return after;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Einsatz nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Der Einsatz wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      if (result === 'cancelled') {
        return sendProblem(reply, 409, 'Abgesagt', 'Abgesagte Einsätze lassen sich nicht ändern.');
      }
      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.send(await withRoute(result));
    },
  );

  app.post<{ Reply: Visit | Problem }>(
    '/visits/:visitId/cancel',
    { config: { roles: ['dispatcher'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(visitCancel, request.body ?? {}, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const visit = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('visit')
          .select(['id', 'job_id', 'status', 'version', 'planned_start'])
          .where('id', '=', params.visitId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return undefined;
        if (row.status === 'planned' && (await invoiceOfVisit(trx, row.id)))
          return 'invoiced' as const;
        if (row.status === 'planned') {
          await trx
            .updateTable('visit')
            .set({
              status: 'cancelled',
              cancellation_reason: input.reason ?? null,
              version: row.version + 1,
              updated_at: new Date(),
            })
            .where('id', '=', row.id)
            .execute();
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'visit.cancelled',
            entityType: 'visit',
            entityId: row.id,
            changes: {
              jobId: row.job_id,
              plannedStart: row.planned_start.toISOString(),
              ...(input.reason ? { reason: input.reason } : {}),
            },
          });
          await syncJobStatus(trx, row.job_id, actor);
          await queueVisitMails(trx, row.id, { kind: 'cancelled' }, { actor, now: clock(), mail });
        }
        const [result] = await loadVisits(trx, { visitId: row.id });
        return result;
      });

      if (!visit) return sendProblem(reply, 404, 'Einsatz nicht gefunden');
      if (visit === 'invoiced') {
        return sendProblem(
          reply,
          409,
          'Rechnung vorhanden',
          'Für diesen Einsatz gibt es eine Rechnung. Bitte zuerst stornieren.',
        );
      }
      return reply.send(visit);
    },
  );
}
