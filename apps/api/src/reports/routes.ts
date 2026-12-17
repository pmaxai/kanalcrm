import { updateDamageReport } from '../damage-reports/versions.js';
import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { optionalText, requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, present } from '../records.js';
import { parseOrReject, sendInvalid } from '../validation.js';

type VisitReport = components['schemas']['VisitReport'];
type ReportCatalog = components['schemas']['ReportCatalog'];
type Db = Kysely<Database> | Transaction<Database>;
interface User {
  id: string;
  subject: string;
  roles: string[];
}

const OFFICE = ['dispatcher', 'accounting', 'management'];

/** Unique entries in the order given; the same choice twice means nothing more. */
const choices = (max: number) =>
  z
    .array(requiredText(100), 'Bitte eine Liste angeben.')
    .max(max, `Höchstens ${max} Einträge.`)
    .transform((items) => [...new Set(items)]);

const reportInput = z
  .object({
    side: z.enum(['inside', 'outside', 'both'], 'Bitte innen, außen oder beides wählen.'),
    symptoms: optionalText(2000),
    causes: choices(20),
    causeNote: optionalText(2000),
    methods: choices(20),
    measures: optionalText(2000),
    result: z.enum(
      ['resolved', 'not_resolved', 'recommendation'],
      'Bitte das Ergebnis wählen: behoben, nicht behoben oder Empfehlung.',
    ),
    resultNote: optionalText(2000),
    version: z.number().int().min(1),
  })
  .strict()
  .refine((value) => value.causes.length > 0 || value.causeNote, {
    path: ['causes'],
    message: 'Bitte eine Ursache wählen oder beschreiben.',
  })
  .refine((value) => value.methods.length > 0 || value.measures, {
    path: ['measures'],
    message: 'Bitte die Maßnahmen angeben: ein Verfahren wählen oder beschreiben.',
  })
  .refine((value) => value.result === 'resolved' || value.resultNote, {
    path: ['resultNote'],
    message: 'Bitte beschreiben, was offen ist oder was empfohlen wird.',
  });

const snippets = z
  .array(requiredText(500), 'Bitte eine Liste angeben.')
  .max(50, 'Höchstens 50 Textbausteine.');
const catalogInput = z
  .object({
    causes: choices(50),
    methods: choices(50),
    snippets: z.object({ symptoms: snippets, measures: snippets, result: snippets }).strict(),
    version: z.number().int().min(1),
  })
  .strict();

const visitParams = z.object({ visitId: z.uuid() });

/** The visit with its job, if the user may see it: technicians only their own crew's visits. */
async function visitFor(db: Db, visitId: string, user: User, lock = false) {
  let select = db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .select(['v.id', 'v.job_id', 'v.status', 'v.planned_start', 'j.status as job_status'])
    .where('v.id', '=', visitId);
  if (lock) select = select.forUpdate('v');
  const visit = await select.executeTakeFirst();
  if (!visit) return 'not-found' as const;
  if (!user.roles.some((role) => OFFICE.includes(role))) {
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

/** Report of a visit as the API shows it; `recorded: false` with version 1 while there is none. */
export async function loadReport(db: Db, visitId: string): Promise<VisitReport> {
  const row = await db
    .selectFrom('visit_report')
    .selectAll()
    .where('visit_id', '=', visitId)
    .executeTakeFirst();
  if (!row) return { visitId, recorded: false, causes: [], methods: [], version: 1 };
  return present({
    visitId,
    recorded: true,
    side: row.side as VisitReport['side'],
    symptoms: row.symptoms,
    causes: row.causes,
    causeNote: row.cause_note,
    methods: row.methods,
    measures: row.measures,
    result: row.result as VisitReport['result'],
    resultNote: row.result_note,
    version: row.version,
    updatedAt: row.updated_at.toISOString(),
  }) as VisitReport;
}

/** Recorded reports of the given visits, by visit id; for the technician's list. */
export async function loadReports(
  db: Db,
  visitIds: readonly string[],
): Promise<Map<string, VisitReport>> {
  const reports = new Map<string, VisitReport>();
  if (visitIds.length === 0) return reports;
  const rows = await db
    .selectFrom('visit_report')
    .select('visit_id')
    .where('visit_id', 'in', visitIds)
    .execute();
  for (const row of rows) reports.set(row.visit_id, await loadReport(db, row.visit_id));
  return reports;
}

/** Whether a visit has a report; a completion needs one (PO decision, 16.12.2026). */
export async function reportRecorded(db: Db, visitId: string): Promise<boolean> {
  const row = await db
    .selectFrom('visit_report')
    .select('visit_id')
    .where('visit_id', '=', visitId)
    .executeTakeFirst();
  return row !== undefined;
}

export async function loadCatalog(db: Db): Promise<ReportCatalog> {
  const row = await db.selectFrom('report_catalog').selectAll().executeTakeFirstOrThrow();
  return {
    causes: row.causes,
    methods: row.methods,
    snippets: {
      symptoms: row.symptom_snippets,
      measures: row.measure_snippets,
      result: row.result_snippets,
    },
    version: row.version,
  };
}

/** What the audit log keeps: the content, not the bookkeeping. */
function auditView(report: VisitReport) {
  const { visitId: _visitId, recorded: _recorded, version: _version, ...content } = report;
  const { updatedAt: _updatedAt, ...rest } = content;
  return rest;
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

export function registerReportRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock?: () => Date },
): void {
  const { db } = deps;
  const clock = deps.clock ?? (() => new Date());

  app.get<{ Reply: VisitReport | Problem }>(
    '/visits/:visitId/report',
    { config: { roles: ['dispatcher', 'accounting', 'management', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const visit = await visitFor(db, params.visitId, user);
      if (visit === 'not-found' || visit === 'forbidden') return rejectAccess(reply, visit);
      return reply.send(await loadReport(db, visit.id));
    },
  );

  app.put<{ Reply: VisitReport | Problem }>(
    '/visits/:visitId/report',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(reportInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // Accounting and management read, but only dispatchers and the crew record.
      const writer = user.roles.includes('dispatcher') ? user : { ...user, roles: [] };

      const result = await db.transaction().execute(async (trx) => {
        const visit = await visitFor(trx, params.visitId, writer, true);
        if (visit === 'not-found' || visit === 'forbidden') return visit;
        if (visit.status !== 'planned' || visit.job_status === 'cancelled') {
          return 'cancelled' as const;
        }
        const before = await loadReport(trx, visit.id);
        if (before.version !== input.version) return 'stale' as const;
        const content = {
          side: input.side,
          symptoms: input.symptoms ?? null,
          causes: input.causes,
          cause_note: input.causeNote ?? null,
          methods: input.methods,
          measures: input.measures ?? null,
          result: input.result,
          result_note: input.result === 'resolved' ? null : (input.resultNote ?? null),
          version: before.version + 1,
          updated_at: new Date(),
        };
        if (before.recorded) {
          await trx
            .updateTable('visit_report')
            .set(content)
            .where('visit_id', '=', visit.id)
            .execute();
        } else {
          await trx
            .insertInto('visit_report')
            .values({ visit_id: visit.id, ...content })
            .execute();
        }
        const after = await loadReport(trx, visit.id);
        // Already sent: a new version of the damage report, the office sends it.
        await updateDamageReport(trx, visit.id, {
          reason: 'changed',
          actor: user.subject,
          now: clock(),
        });
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'visit.report_recorded',
          entityType: 'visit',
          entityId: visit.id,
          changes: {
            ...differences(auditView(before), auditView(after)),
            jobId: visit.job_id,
            plannedStart: visit.planned_start.toISOString(),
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
          'Der Bericht wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgesagt',
          'Für einen abgesagten Einsatz oder stornierten Auftrag gibt es keinen Bericht.',
        );
      }
      return reply.send(result);
    },
  );

  app.get<{ Reply: ReportCatalog }>(
    '/report-catalog',
    { config: { roles: ['admin', 'dispatcher', 'accounting', 'management', 'technician'] } },
    async () => loadCatalog(db),
  );

  app.put<{ Reply: ReportCatalog | Problem }>(
    '/report-catalog',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const input = parseOrReject(catalogInput, request.body, reply);
      if (!input) return reply;
      const empty = (['causes', 'methods'] as const).filter((key) => input[key].length === 0);
      if (empty.length > 0) {
        return sendInvalid(
          reply,
          empty.map((key) => ({ pointer: `/${key}`, detail: 'Bitte mindestens einen Eintrag.' })),
        );
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const saved = await db.transaction().execute(async (trx) => {
        await trx.selectFrom('report_catalog').select('id').forUpdate().execute();
        const before = await loadCatalog(trx);
        if (before.version !== input.version) return 'stale' as const;
        await trx
          .updateTable('report_catalog')
          .set({
            causes: input.causes,
            methods: input.methods,
            symptom_snippets: input.snippets.symptoms,
            measure_snippets: input.snippets.measures,
            result_snippets: input.snippets.result,
            version: before.version + 1,
            updated_at: new Date(),
          })
          .execute();
        const after = await loadCatalog(trx);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'report_catalog.updated',
          entityType: 'report_catalog',
          entityId: 'report_catalog',
          changes: differences(before, after),
        });
        return after;
      });
      if (saved === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Die Berichtsvorlagen wurden inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      return reply.send(saved);
    },
  );
}
