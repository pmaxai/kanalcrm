import type { FastifyInstance } from 'fastify';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database, PriceListPeriodTable, PriceListTable } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, present, snapshot } from '../records.js';
import { validOn, viennaDate } from '../time.js';
import { parseOrReject } from '../validation.js';
import { priceListInput, priceListUpdate, type PriceListInput } from './input.js';

type PriceList = components['schemas']['PriceList'];
type PriceListList = components['schemas']['PriceListList'];
type PriceListPeriod = components['schemas']['PriceListPeriod'];
type Row = Selectable<PriceListTable>;
type Db = Kysely<Database> | Transaction<Database>;

const READ = ['admin', 'dispatcher', 'accounting', 'management'] as const;
const WRITE = ['admin'] as const;

const idParams = z.object({ priceListId: z.uuid() });
const listQuery = z.object({
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

function toPeriod(row: Selectable<PriceListPeriodTable>): PriceListPeriod {
  return {
    validFrom: row.valid_from,
    flatRateCents: row.flat_rate_cents,
    includedMinutes: row.included_minutes,
    includedKilometers: row.included_kilometers,
    noSuccessCents: row.no_success_cents,
    extraQuarterHourCents: row.extra_quarter_hour_cents,
    perKilometerCents: row.per_kilometer_cents,
    surchargePercent: row.surcharge_percent,
    nightStart: row.night_start,
    nightEnd: row.night_end,
  };
}

async function loadPeriods(db: Db, priceListId: string): Promise<PriceListPeriod[]> {
  const rows = await db
    .selectFrom('price_list_period')
    .selectAll()
    .where('price_list_id', '=', priceListId)
    .orderBy('valid_from')
    .execute();
  return rows.map(toPeriod);
}

async function load(db: Db, row: Row, now: Date): Promise<PriceList> {
  const periods = await loadPeriods(db, row.id);
  return present({
    id: row.id,
    name: row.name,
    isDefault: row.is_default,
    periods,
    currentPeriod: validOn(periods, viennaDate(now)),
    version: row.version,
    archivedAt: row.archived_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }) as PriceList;
}

/** What the audit log keeps: data, not the derived current period. */
function auditView(list: PriceList) {
  const { currentPeriod: _current, ...data } = list;
  return data;
}

async function savePeriods(trx: Transaction<Database>, id: string, input: PriceListInput) {
  await trx.deleteFrom('price_list_period').where('price_list_id', '=', id).execute();
  await trx
    .insertInto('price_list_period')
    .values(
      input.periods.map((period) => ({
        price_list_id: id,
        valid_from: period.validFrom,
        flat_rate_cents: period.flatRateCents,
        included_minutes: period.includedMinutes,
        included_kilometers: period.includedKilometers,
        no_success_cents: period.noSuccessCents,
        extra_quarter_hour_cents: period.extraQuarterHourCents,
        per_kilometer_cents: period.perKilometerCents,
        surcharge_percent: period.surchargePercent,
        night_start: period.nightStart,
        night_end: period.nightEnd,
      })),
    )
    .execute();
}

/** Only one default: making one the default takes it from all others. */
async function clearOtherDefaults(trx: Transaction<Database>, id: string | undefined) {
  let update = trx
    .updateTable('price_list')
    .set({ is_default: false })
    .where('is_default', '=', true);
  if (id) update = update.where('id', '<>', id);
  await update.execute();
}

type Prices = { priceList: { id: string; name: string }; period: PriceListPeriod };

/** The period of a price list in force on a day, archived or not. */
export async function pricesOn(
  db: Db,
  priceListId: string,
  day: string,
): Promise<Prices | undefined> {
  const list = await db
    .selectFrom('price_list')
    .select(['id', 'name'])
    .where('id', '=', priceListId)
    .executeTakeFirst();
  if (!list) return undefined;
  const period = validOn(await loadPeriods(db, list.id), day);
  return period ? { priceList: list, period } : undefined;
}

/**
 * Prices for a job: the period of the default price list in force on the day the job was created
 * (in Vienna). A new period therefore only applies to jobs created from its first day on.
 */
export async function defaultPricesOn(db: Db, day: string): Promise<Prices | undefined> {
  const list = await db
    .selectFrom('price_list')
    .select('id')
    .where('is_default', '=', true)
    .where('archived_at', 'is', null)
    .executeTakeFirst();
  return list ? pricesOn(db, list.id, day) : undefined;
}

export function registerPriceListRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: PriceListList | Problem }>(
    '/price-lists',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;
      let select = db.selectFrom('price_list').selectAll();
      if (!query.includeArchived) select = select.where('archived_at', 'is', null);
      const rows = await select.orderBy('is_default', 'desc').orderBy('name').execute();
      const now = clock();
      return { items: await Promise.all(rows.map((row) => load(db, row, now))) };
    },
  );

  app.post<{ Reply: PriceList | Problem }>(
    '/price-lists',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const input = parseOrReject(priceListInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const created = await db.transaction().execute(async (trx) => {
        if (input.isDefault) await clearOtherDefaults(trx, undefined);
        const row = await trx
          .insertInto('price_list')
          .values({ name: input.name, is_default: input.isDefault })
          .returningAll()
          .executeTakeFirstOrThrow();
        await savePeriods(trx, row.id, input);
        const list = await load(trx, row, clock());
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'price_list.created',
          entityType: 'price_list',
          entityId: row.id,
          changes: { after: snapshot(auditView(list)) },
        });
        return list;
      });
      return reply.code(201).send(created);
    },
  );

  app.get<{ Reply: PriceList | Problem }>(
    '/price-lists/:priceListId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('price_list')
        .selectAll()
        .where('id', '=', params.priceListId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Preisliste nicht gefunden');
      return reply.send(await load(db, row, clock()));
    },
  );

  app.put<{ Reply: PriceList | Problem }>(
    '/price-lists/:priceListId',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(priceListUpdate, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('price_list')
          .selectAll()
          .where('id', '=', params.priceListId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;

        const before = await load(trx, row, clock());
        if (input.isDefault) await clearOtherDefaults(trx, row.id);
        const updated = await trx
          .updateTable('price_list')
          .set({
            name: input.name,
            is_default: input.isDefault,
            version: row.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await savePeriods(trx, row.id, input);
        const after = await load(trx, updated, clock());
        const changes = differences(auditView(before), auditView(after));
        if (Object.keys(changes).length > 0) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'price_list.updated',
            entityType: 'price_list',
            entityId: row.id,
            changes,
          });
        }
        return after;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Preisliste nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Die Preisliste wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      return reply.send(result);
    },
  );

  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ] as const) {
    app.post<{ Reply: PriceList | Problem }>(
      `/price-lists/:priceListId/${action}`,
      { config: { roles: WRITE } },
      async (request, reply) => {
        const params = parseOrReject(idParams, request.params, reply);
        if (!params) return reply;
        const actor = request.identity?.subject ?? 'unbekannt';

        const list = await db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('price_list')
            .selectAll()
            .where('id', '=', params.priceListId)
            .forUpdate()
            .executeTakeFirst();
          if (!row) return undefined;
          if ((row.archived_at !== null) === archived) return load(trx, row, clock());
          const now = new Date();
          const updated = await trx
            .updateTable('price_list')
            .set({
              archived_at: archived ? now : null,
              // An archived price list is no longer used for new billing.
              ...(archived ? { is_default: false } : {}),
              version: row.version + 1,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .returningAll()
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorSubject: actor,
            action: archived ? 'price_list.archived' : 'price_list.restored',
            entityType: 'price_list',
            entityId: row.id,
            changes: {},
          });
          return load(trx, updated, clock());
        });

        if (!list) return sendProblem(reply, 404, 'Preisliste nicht gefunden');
        return reply.send(list);
      },
    );
  }
}
