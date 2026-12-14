import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { optionalText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { viennaYear } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { limitsFor } from './small-business-limit.js';

type SmallBusinessLimitList = components['schemas']['SmallBusinessLimitList'];
type ExternalRevenue = components['schemas']['ExternalRevenue'];
type ExternalRevenueList = components['schemas']['ExternalRevenueList'];

const year = z.coerce
  .number('Bitte ein Jahr angeben.')
  .int('Bitte ein Jahr angeben.')
  .min(2000, 'Bitte ein Jahr ab 2000 angeben.')
  .max(2999, 'Bitte ein Jahr angeben.');
const limitQuery = z.object({ year: year.optional() });
const entityParams = z.object({ legalEntityId: z.uuid() });
const revenueParams = z.object({ legalEntityId: z.uuid(), year });
const revenueInput = z
  .object({
    amountCents: z
      .number('Bitte einen Betrag angeben.')
      .int('Bitte in ganzen Cent.')
      .min(0, 'Der Betrag darf nicht negativ sein.')
      .max(2_000_000_000, 'Der Betrag ist zu groß.'),
    note: optionalText(500),
  })
  .strict();

function toRevenue(row: {
  year: number;
  amount_cents: number;
  note: string | null;
  updated_at: Date;
}): ExternalRevenue {
  return present({
    year: row.year,
    amountCents: row.amount_cents,
    note: row.note,
    updatedAt: row.updated_at.toISOString(),
  }) as ExternalRevenue;
}

export function registerVatRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: SmallBusinessLimitList | Problem }>(
    '/small-business-limits',
    { config: { roles: ['accounting', 'management', 'admin'] } },
    async (request, reply) => {
      const query = parseOrReject(limitQuery, request.query, reply);
      if (!query) return reply;
      const chosen = query.year ?? viennaYear(clock());
      return { year: chosen, items: await limitsFor(db, chosen) };
    },
  );

  async function entityExists(legalEntityId: string) {
    return db
      .selectFrom('legal_entity')
      .select('id')
      .where('id', '=', legalEntityId)
      .executeTakeFirst();
  }

  app.get<{ Reply: ExternalRevenueList | Problem }>(
    '/legal-entities/:legalEntityId/external-revenues',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(entityParams, request.params, reply);
      if (!params) return reply;
      if (!(await entityExists(params.legalEntityId))) {
        return sendProblem(reply, 404, 'Rechtsträger nicht gefunden');
      }
      const rows = await db
        .selectFrom('external_revenue')
        .select(['year', 'amount_cents', 'note', 'updated_at'])
        .where('legal_entity_id', '=', params.legalEntityId)
        .orderBy('year', 'desc')
        .execute();
      return { items: rows.map(toRevenue) };
    },
  );

  app.put<{ Reply: ExternalRevenue | Problem }>(
    '/legal-entities/:legalEntityId/external-revenues/:year',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(revenueParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(revenueInput, request.body, reply);
      if (!input) return reply;
      const now = clock();
      if (params.year > viennaYear(now)) {
        return sendInvalid(reply, [
          { pointer: '/year', detail: 'Das Jahr darf nicht in der Zukunft liegen.' },
        ]);
      }
      if (!(await entityExists(params.legalEntityId))) {
        return sendProblem(reply, 404, 'Rechtsträger nicht gefunden');
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      return db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('external_revenue')
          .select(['amount_cents', 'note'])
          .where('legal_entity_id', '=', params.legalEntityId)
          .where('year', '=', params.year)
          .executeTakeFirst();
        const values = {
          amount_cents: input.amountCents,
          note: input.note ?? null,
          updated_by: actor,
          updated_at: now,
        };
        const row = await trx
          .insertInto('external_revenue')
          .values({ legal_entity_id: params.legalEntityId, year: params.year, ...values })
          .onConflict((conflict) =>
            conflict.columns(['legal_entity_id', 'year']).doUpdateSet(values),
          )
          .returning(['year', 'amount_cents', 'note', 'updated_at'])
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'legal_entity.external_revenue_set',
          entityType: 'legal_entity',
          entityId: params.legalEntityId,
          changes: present({
            year: params.year,
            amountCentsBefore: before?.amount_cents,
            amountCents: input.amountCents,
            noteBefore: before?.note,
            note: input.note,
          }),
        });
        return toRevenue(row);
      });
    },
  );
}
