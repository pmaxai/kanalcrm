import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { localDate } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { viennaDate } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { createNotice, dueList, loadSettings, toNotice } from './notices.js';
import { noticeFileName, renderNoticePdf, type NoticeForPdf } from './pdf.js';

type DunningNotice = components['schemas']['DunningNotice'];
type DunningNoticeList = components['schemas']['DunningNoticeList'];
type DunningDueList = components['schemas']['DunningDueList'];
type DunningSettings = components['schemas']['DunningSettings'];

const READ = ['dispatcher', 'accounting', 'management'] as const;

const invoiceParams = z.object({ invoiceId: z.uuid() });
const noticeParams = z.object({ dunningNoticeId: z.uuid() });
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
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: DunningDueList }>(
    '/dunning/due',
    { config: { roles: ['accounting', 'management'] } },
    async () => ({ items: await dueList(db, viennaDate(clock())) }),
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
      const rows = await db
        .selectFrom('dunning_notice')
        .selectAll()
        .where('invoice_id', '=', invoice.id)
        .orderBy('issued_at')
        .execute();
      return { items: rows.map(toNotice) };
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
        .execute((trx) => createNotice(trx, params.invoiceId, actor, clock()));
      if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      if ('conflict' in result) return sendProblem(reply, 409, result.conflict, result.detail);
      return reply.code(201).send(result);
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
