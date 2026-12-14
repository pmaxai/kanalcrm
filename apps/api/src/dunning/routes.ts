import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { localDate, requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { addDays, viennaDate } from '../time.js';
import { activeHolds, MAX_HOLD_DAYS } from './holds.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { createNotice, dueList, loadNotices, loadSettings, toNotice } from './notices.js';
import { noticeFileName, renderNoticePdf, type NoticeForPdf } from './pdf.js';

type DunningNotice = components['schemas']['DunningNotice'];
type DunningNoticeList = components['schemas']['DunningNoticeList'];
type DunningDueList = components['schemas']['DunningDueList'];
type DunningSettings = components['schemas']['DunningSettings'];
type DunningHold = components['schemas']['DunningHold'];

const READ = ['dispatcher', 'accounting', 'management'] as const;

const invoiceParams = z.object({ invoiceId: z.uuid() });
const noticeParams = z.object({ dunningNoticeId: z.uuid() });
const holdInput = z.object({ reason: requiredText(500), until: localDate }).strict();
const days = z
  .number('Bitte eine Zahl angeben.')
  .int('Bitte ganze Tage angeben.')
  .min(1, 'Mindestens 1 Tag.')
  .max(90, 'Höchstens 90 Tage.');
const settingsInput = z
  .object({
    reminderDays: days,
    firstDunningDays: days,
    secondDunningDays: days,
    collectionDays: days,
    interestEnabled: z.boolean(),
    lumpSumEnabled: z.boolean(),
    baseRates: z
      .array(
        z
          .object({
            validFrom: localDate,
            basisPoints: z
              .number('Bitte einen Satz angeben.')
              .int('Bitte in Hundertstel Prozent.')
              .min(-1000, 'Mindestens −10 %.')
              .max(2000, 'Höchstens 20 %.'),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export function registerDunningRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mail: MailSettings },
): void {
  const { db, clock, mail } = deps;

  app.get<{ Reply: DunningDueList }>(
    '/dunning/due',
    { config: { roles: ['accounting', 'management'] } },
    async () => ({ items: await dueList(db, viennaDate(clock()), mail) }),
  );

  app.get<{ Reply: DunningNoticeList | Problem }>(
    '/invoices/:invoiceId/dunning-notices',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const invoice = await db
        .selectFrom('invoice')
        .select('id')
        .where('id', '=', params.invoiceId)
        .executeTakeFirst();
      if (!invoice) return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      return { items: await loadNotices(db, invoice.id) };
    },
  );

  app.post<{ Reply: DunningNotice | Problem }>(
    '/invoices/:invoiceId/dunning-notices',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db
        .transaction()
        .execute((trx) => createNotice(trx, params.invoiceId, { actor, now: clock(), mail }));
      if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      if ('conflict' in result) return sendProblem(reply, 409, result.conflict, result.detail);
      return reply.code(201).send(result);
    },
  );

  app.put<{ Reply: DunningHold | Problem }>(
    '/invoices/:invoiceId/dunning-hold',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(holdInput, request.body, reply);
      if (!input) return reply;
      const now = clock();
      const today = viennaDate(now);
      const latest = addDays(today, MAX_HOLD_DAYS);
      if (input.until < today || input.until > latest) {
        return sendInvalid(reply, [
          {
            pointer: '/until',
            detail: `Bitte ein Datum von heute bis ${latest.split('-').reverse().join('.')} angeben.`,
          },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const invoice = await trx
          .selectFrom('invoice')
          .select(['id', 'kind', 'status', 'number', 'job_id', 'gross_total_cents'])
          .where('id', '=', params.invoiceId)
          .forUpdate()
          .executeTakeFirst();
        if (!invoice) return 'not-found' as const;
        const paid = await trx
          .selectFrom('payment')
          .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount_cents'), eb.lit(0)).as('cents'))
          .where('invoice_id', '=', invoice.id)
          .executeTakeFirstOrThrow();
        if (
          invoice.kind !== 'invoice' ||
          invoice.status !== 'issued' ||
          !invoice.number ||
          Number(paid.cents) >= invoice.gross_total_cents
        ) {
          return 'not-open' as const;
        }
        // A new hold replaces the one before, whether it still runs or has ended.
        await trx
          .updateTable('dunning_hold')
          .set({ lifted_by: actor, lifted_at: now })
          .where('invoice_id', '=', invoice.id)
          .where('lifted_at', 'is', null)
          .execute();
        await trx
          .insertInto('dunning_hold')
          .values({
            invoice_id: invoice.id,
            reason: input.reason,
            until: input.until,
            created_by: actor,
            created_at: now,
          })
          .execute();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'invoice.dunning_hold_set',
          entityType: 'invoice',
          entityId: invoice.id,
          changes: {
            jobId: invoice.job_id,
            invoiceNumber: invoice.number,
            reason: input.reason,
            until: input.until,
          },
        });
        return (await activeHolds(trx, [invoice.id], today)).get(invoice.id);
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      if (result === 'not-open' || !result) {
        return sendProblem(
          reply,
          409,
          'Keine Mahnsperre möglich',
          'Eine Mahnsperre gibt es nur für ausgestellte Rechnungen mit offenem Betrag.',
        );
      }
      return reply.send(result);
    },
  );

  app.delete<{ Reply: Problem | null }>(
    '/invoices/:invoiceId/dunning-hold',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const now = clock();
      const actor = request.identity?.subject ?? 'unbekannt';
      const lifted = await db.transaction().execute(async (trx) => {
        const hold = await trx
          .updateTable('dunning_hold')
          .set({ lifted_by: actor, lifted_at: now })
          .where('invoice_id', '=', params.invoiceId)
          .where('lifted_at', 'is', null)
          .where('until', '>=', viennaDate(now))
          .returning(['reason', 'until'])
          .executeTakeFirst();
        if (!hold) return false;
        const invoice = await trx
          .selectFrom('invoice')
          .select(['job_id', 'number'])
          .where('id', '=', params.invoiceId)
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'invoice.dunning_hold_lifted',
          entityType: 'invoice',
          entityId: params.invoiceId,
          changes: {
            jobId: invoice.job_id,
            invoiceNumber: invoice.number,
            reason: hold.reason,
            until: hold.until,
          },
        });
        return true;
      });
      if (!lifted)
        return sendProblem(
          reply,
          404,
          'Keine Mahnsperre',
          'Für diese Rechnung gilt keine Mahnsperre.',
        );
      return reply.code(204).send(null);
    },
  );

  app.get<{ Reply: Buffer | Problem }>(
    '/dunning-notices/:dunningNoticeId/pdf',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(noticeParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('dunning_notice')
        .selectAll()
        .where('id', '=', params.dunningNoticeId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Mahnung nicht gefunden');
      const notice: NoticeForPdf = {
        ...toNotice(row),
        seller: row.seller as NoticeForPdf['seller'],
        bankAccount: row.bank_account as NoticeForPdf['bankAccount'],
      };
      const pdf = await renderNoticePdf(notice);
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${noticeFileName(notice)}"`)
        .header('cache-control', 'no-store')
        .send(pdf);
    },
  );

  app.get<{ Reply: DunningSettings }>(
    '/dunning-settings',
    { config: { roles: ['admin'] } },
    async () => loadSettings(db),
  );

  app.put<{ Reply: DunningSettings | Problem }>(
    '/dunning-settings',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const input = parseOrReject(settingsInput, request.body, reply);
      if (!input) return reply;
      const starts = input.baseRates.map((rate) => rate.validFrom);
      const duplicate = starts.findIndex((start, index) => starts.indexOf(start) !== index);
      if (duplicate >= 0) {
        return sendInvalid(reply, [
          { pointer: `/baseRates/${duplicate}/validFrom`, detail: 'Dieses Datum kommt schon vor.' },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const saved = await db.transaction().execute(async (trx) => {
        const before = await loadSettings(trx);
        await trx
          .updateTable('dunning_settings')
          .set({
            reminder_days: input.reminderDays,
            first_dunning_days: input.firstDunningDays,
            second_dunning_days: input.secondDunningDays,
            collection_days: input.collectionDays,
            interest_enabled: input.interestEnabled,
            lump_sum_enabled: input.lumpSumEnabled,
            updated_at: new Date(),
          })
          .execute();
        await trx.deleteFrom('base_rate').execute();
        if (input.baseRates.length > 0) {
          await trx
            .insertInto('base_rate')
            .values(
              input.baseRates.map((rate) => ({
                valid_from: rate.validFrom,
                basis_points: rate.basisPoints,
              })),
            )
            .execute();
        }
        const after = await loadSettings(trx);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'dunning_settings.updated',
          entityType: 'dunning_settings',
          entityId: 'dunning_settings',
          changes: { before, after },
        });
        return after;
      });
      return reply.send(saved);
    },
  );
}
