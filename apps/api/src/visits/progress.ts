import { DOCUMENT_LABELS, missingDocuments } from '../signed-documents/routes.js';
import { reportRecorded } from '../reports/routes.js';
import type { FastifyInstance } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { issueInvoiceForVisit } from '../invoices/issue.js';
import { settleJob } from '../invoices/settle.js';
import { sendProblem, type Problem } from '../problem.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { loadMyVisits } from './mine.js';
import { STEPS, type Step } from './progress-state.js';

type MyVisit = components['schemas']['MyVisit'];

const MINUTE = 60_000;
/** Clocks on phones drift a little; more than this in the future is a wrong time. */
const FUTURE_TOLERANCE = 5 * MINUTE;

const progressInput = z
  .object({
    step: z.enum(['en_route', 'on_site', 'completed'], {
      error: 'Bitte unterwegs, vor Ort oder abgeschlossen melden.',
    }),
    at: z.iso
      .datetime({ offset: true, error: 'Bitte einen Zeitpunkt angeben.' })
      .transform((value) => new Date(value)),
  })
  .strict();
const visitParams = z.object({ visitId: z.uuid() });

type Outcome =
  | { kind: 'ok' }
  | { kind: 'not-found' }
  | { kind: 'not-in-crew' }
  | { kind: 'conflict'; title: string; detail: string }
  | { kind: 'invalid'; detail: string };

const LABELS: Record<Step, string> = {
  en_route: 'unterwegs',
  on_site: 'vor Ort',
  completed: 'abgeschlossen',
};

export function registerVisitProgressRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mail: MailSettings },
): void {
  const { db, clock, mail } = deps;

  app.post<{ Params: { visitId: string }; Reply: MyVisit | Problem }>(
    '/visits/:visitId/progress',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(progressInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (input.at.getTime() > clock().getTime() + FUTURE_TOLERANCE) {
        return sendInvalid(reply, [
          { pointer: '/at', detail: 'Der Zeitpunkt liegt in der Zukunft.' },
        ]);
      }

      const outcome = await db.transaction().execute(async (trx): Promise<Outcome> => {
        const visit = await trx
          .selectFrom('visit')
          .select([
            'id',
            'job_id',
            'status',
            'planned_start',
            'work_started_at',
            'work_ended_at',
            'outcome',
            'distance_km',
            'version',
          ])
          .where('id', '=', params.visitId)
          .forUpdate()
          .executeTakeFirst();
        if (!visit) return { kind: 'not-found' };
        const member = await trx
          .selectFrom('visit_crew')
          .select('user_id')
          .where('visit_id', '=', visit.id)
          .where('user_id', '=', user.id)
          .executeTakeFirst();
        if (!member) return { kind: 'not-in-crew' };
        const job = await trx
          .selectFrom('job')
          .select(['id', 'status', 'version'])
          .where('id', '=', visit.job_id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (visit.status === 'cancelled') {
          return {
            kind: 'conflict',
            title: 'Einsatz abgesagt',
            detail: 'Der Einsatz ist abgesagt.',
          };
        }
        if (job.status === 'cancelled') {
          return {
            kind: 'conflict',
            title: 'Auftrag storniert',
            detail: 'Der Auftrag ist storniert.',
          };
        }

        const reported = await trx
          .selectFrom('visit_progress')
          .select(['step', 'occurred_at'])
          .where('visit_id', '=', visit.id)
          .execute();
        // The same report again, e.g. resent after a dead spot: nothing changes.
        if (reported.some((row) => row.step === input.step)) return { kind: 'ok' };
        const latest = reported.reduce<(typeof reported)[number] | undefined>(
          (last, row) => (!last || STEPS.indexOf(row.step) > STEPS.indexOf(last.step) ? row : last),
          undefined,
        );
        if (latest && STEPS.indexOf(latest.step) > STEPS.indexOf(input.step)) {
          return {
            kind: 'conflict',
            title: 'Einsatz schon weiter',
            detail: `Der Einsatz ist schon „${LABELS[latest.step]}“ gemeldet.`,
          };
        }
        if (latest && input.at < latest.occurred_at) {
          return { kind: 'invalid', detail: 'Der Zeitpunkt liegt vor der vorigen Meldung.' };
        }
        // A completed visit needs its report (PO decision, 16.12.2026).
        if (input.step === 'completed' && !(await reportRecorded(trx, visit.id))) {
          return {
            kind: 'conflict',
            title: 'Bericht fehlt',
            detail:
              'Vor dem Abschluss bitte den Bericht erfassen: Ursache, Maßnahmen und Ergebnis.',
          };
        }
        // The invoice comes with the completion, so the billing has to be there first.
        if (input.step === 'completed' && !billingRecorded(visit)) {
          return {
            kind: 'conflict',
            title: 'Abrechnung fehlt',
            detail:
              'Vor dem Abschluss bitte die Abrechnung erfassen: Ergebnis, Arbeitszeit und Kilometer.',
          };
        }
        // And what the customer signs, or a reason why not (PO decisions, 17.12.2026).
        const missing =
          input.step === 'completed' ? await missingDocuments(trx, visit.id, input.at) : [];
        if (missing.length > 0) {
          const [first] = missing;
          const names = missing.map((kind) => DOCUMENT_LABELS[kind]);
          return {
            kind: 'conflict',
            title: first === 'work_report' ? 'Arbeitsbericht fehlt' : `${names[0]} fehlt`,
            detail: `Vor dem Abschluss bitte unterschreiben lassen: ${names.join(', ')}. Unterschreibt der Kunde nicht, braucht es einen Grund.`,
          };
        }

        await trx
          .insertInto('visit_progress')
          .values({
            visit_id: visit.id,
            step: input.step,
            occurred_at: input.at,
            reported_by: user.id,
          })
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'visit.progress_reported',
          entityType: 'visit',
          entityId: visit.id,
          changes: {
            jobId: visit.job_id,
            plannedStart: visit.planned_start.toISOString(),
            step: input.step,
            at: input.at.toISOString(),
          },
        });

        // The time on site starts with "on site", unless already recorded. Its end is part of the
        // billing, which the app records with the completion (completing ends the time on site).
        if (input.step === 'on_site' && visit.work_started_at === null) {
          await trx
            .updateTable('visit')
            .set({ work_started_at: input.at, version: visit.version + 1, updated_at: new Date() })
            .where('id', '=', visit.id)
            .execute();
        }

        await advanceJob(trx, { jobId: job.id, visitId: visit.id, step: input.step }, user.subject);
        if (input.step === 'completed') {
          await invoiceOnCompletion(trx, visit, user.subject, clock(), mail);
        }
        return { kind: 'ok' };
      });

      switch (outcome.kind) {
        case 'not-found':
          return sendProblem(reply, 404, 'Einsatz nicht gefunden');
        case 'not-in-crew':
          return sendProblem(
            reply,
            403,
            'Keine Berechtigung',
            'Nur die Besetzung meldet den Status.',
          );
        case 'conflict':
          return sendProblem(reply, 409, outcome.title, outcome.detail);
        case 'invalid':
          return sendInvalid(reply, [{ pointer: '/at', detail: outcome.detail }]);
        case 'ok': {
          const [visit] = await loadMyVisits(db, user.id, { visitId: params.visitId });
          if (!visit) return sendProblem(reply, 404, 'Einsatz nicht gefunden');
          return visit;
        }
      }
    },
  );
}

/** All four facts of the billing are there (as `PUT /visits/{visitId}/billing` requires them). */
function billingRecorded(visit: {
  work_started_at: Date | null;
  work_ended_at: Date | null;
  outcome: string | null;
  distance_km: number | null;
}): boolean {
  return (
    visit.work_started_at !== null &&
    visit.work_ended_at !== null &&
    visit.outcome !== null &&
    visit.distance_km !== null
  );
}

/** No single invoice now, and rightly so: it waits for the collective invoice or exists already. */
const EXPECTED_WITHOUT_INVOICE = new Set(['Sammelrechnung', 'Rechnung vorhanden']);

/**
 * Invoices a completed visit in the same transaction (PO decision, 15.12.2026): the review rules
 * decide whether it is issued and mailed or held for review; the server gives the number. If
 * something for the invoice is missing, the completion still counts and the job history says why.
 */
async function invoiceOnCompletion(
  trx: Transaction<Database>,
  visit: { id: string; job_id: string },
  actor: string,
  now: Date,
  mail: MailSettings,
): Promise<void> {
  const result = await issueInvoiceForVisit(trx, visit.id, actor, now, mail, { automatic: true });
  if (typeof result !== 'object' || !('conflict' in result)) return;
  if (EXPECTED_WITHOUT_INVOICE.has(result.conflict)) return;
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'invoice.not_issued',
    entityType: 'visit',
    entityId: visit.id,
    changes: { jobId: visit.job_id, reason: `${result.conflict}: ${result.detail}` },
  });
}

/**
 * On site, a planned job is in progress; completed without another open visit, it is done.
 * Other statuses stay as the office set them.
 */
async function advanceJob(
  trx: Transaction<Database>,
  report: { jobId: string; visitId: string; step: Step },
  actor: string,
) {
  const job = await trx
    .selectFrom('job')
    .select(['status', 'version'])
    .where('id', '=', report.jobId)
    .executeTakeFirstOrThrow();
  let target: 'in_progress' | 'done' | undefined;
  if (report.step === 'on_site' && (job.status === 'open' || job.status === 'scheduled')) {
    target = 'in_progress';
  }
  if (report.step === 'completed' && ['open', 'scheduled', 'in_progress'].includes(job.status)) {
    const open = await trx
      .selectFrom('visit as v')
      .select('v.id')
      .where('v.job_id', '=', report.jobId)
      .where('v.id', '<>', report.visitId)
      .where('v.status', '=', 'planned')
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('visit_progress as p')
              .select('p.visit_id')
              .whereRef('p.visit_id', '=', 'v.id')
              .where('p.step', '=', 'completed'),
          ),
        ),
      )
      .executeTakeFirst();
    target = open ? (job.status === 'in_progress' ? undefined : 'in_progress') : 'done';
  }
  if (!target || target === job.status) return;
  await trx
    .updateTable('job')
    .set({ status: target, version: job.version + 1, updated_at: new Date() })
    .where('id', '=', report.jobId)
    .execute();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'job.status_changed',
    entityType: 'job',
    entityId: report.jobId,
    changes: {
      status: { before: job.status, after: target },
      reason: target === 'done' ? 'Letzter Einsatz abgeschlossen' : 'Techniker vor Ort',
    },
  });
  if (target === 'done') await settleJob(trx, report.jobId, actor);
}
