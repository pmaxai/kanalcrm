import type { FastifyInstance } from 'fastify';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { locate, locationColumns, locationOf } from '../addresses/register.js';
import { writeAudit } from '../audit.js';
import type { Database, LegalEntityTable } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, present, snapshot } from '../records.js';
import { validOn, viennaDate } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { legalEntityInput, legalEntityUpdate, type LegalEntityInput } from './input.js';
import { peekInvoiceNumber } from './invoice-numbers.js';

type LegalEntity = components['schemas']['LegalEntity'];
type LegalEntityList = components['schemas']['LegalEntityList'];
type VatPeriod = components['schemas']['VatPeriod'];
type BankAccount = components['schemas']['BankAccount'];
type LegalEntitySite = components['schemas']['LegalEntitySite'];
type Row = Selectable<LegalEntityTable>;
type Db = Kysely<Database> | Transaction<Database>;

const READ = ['admin', 'dispatcher', 'accounting', 'management'] as const;
const WRITE = ['admin'] as const;

const idParams = z.object({ legalEntityId: z.uuid() });
const listQuery = z.object({
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

function columns(input: LegalEntityInput) {
  return {
    name: input.name,
    legal_form: input.legalForm,
    street: input.address.street,
    postal_code: input.address.postalCode,
    city: input.address.city,
    country: input.address.country,
    phone: input.phone ?? null,
    email: input.email ?? null,
    website: input.website ?? null,
    vat_id: input.vatId ?? null,
    company_register_number: input.companyRegisterNumber ?? null,
    company_register_court: input.companyRegisterCourt ?? null,
    default_payment_term_days: input.defaultPaymentTermDays,
    is_default: input.isDefault,
  };
}

async function load(db: Db, row: Row, now: Date): Promise<LegalEntity> {
  const vatPeriods: VatPeriod[] = (
    await db
      .selectFrom('vat_period')
      .select(['valid_from', 'status'])
      .where('legal_entity_id', '=', row.id)
      .orderBy('valid_from')
      .execute()
  ).map((period) => ({
    validFrom: period.valid_from,
    status: period.status as VatPeriod['status'],
  }));
  const bankAccounts: BankAccount[] = (
    await db
      .selectFrom('bank_account')
      .selectAll()
      .where('legal_entity_id', '=', row.id)
      .orderBy('valid_from')
      .execute()
  ).map(
    (account) =>
      present({
        validFrom: account.valid_from,
        iban: account.iban,
        bic: account.bic,
        bankName: account.bank_name,
      }) as BankAccount,
  );
  const sites: LegalEntitySite[] = (
    await db
      .selectFrom('legal_entity_site')
      .selectAll()
      .where('legal_entity_id', '=', row.id)
      .orderBy('position')
      .execute()
  ).map(
    (site) =>
      present({
        id: site.id,
        name: site.name,
        address: {
          street: site.street,
          postalCode: site.postal_code,
          city: site.city,
          country: site.country,
        },
        location: locationOf(site),
        archivedAt: site.archived_at?.toISOString(),
      }) as LegalEntitySite,
  );
  const today = viennaDate(now);

  return present({
    id: row.id,
    name: row.name,
    legalForm: row.legal_form,
    address: {
      street: row.street,
      postalCode: row.postal_code,
      city: row.city,
      country: row.country,
    },
    location: locationOf(row),
    sites,
    phone: row.phone,
    email: row.email,
    website: row.website,
    vatId: row.vat_id,
    companyRegisterNumber: row.company_register_number,
    companyRegisterCourt: row.company_register_court,
    defaultPaymentTermDays: row.default_payment_term_days,
    isDefault: row.is_default,
    vatPeriods,
    bankAccounts,
    currentVatStatus: validOn(vatPeriods, today)?.status ?? 'none',
    currentBankAccount: validOn(bankAccounts, today),
    nextInvoiceNumber: await peekInvoiceNumber(db, row.id, now),
    version: row.version,
    archivedAt: row.archived_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }) as LegalEntity;
}

/** What the audit log keeps: data, not derived values. */
function auditView(entity: LegalEntity) {
  const {
    currentVatStatus: _status,
    currentBankAccount: _account,
    nextInvoiceNumber: _next,
    ...data
  } = entity;
  return data;
}

async function savePeriods(trx: Transaction<Database>, id: string, input: LegalEntityInput) {
  await trx.deleteFrom('vat_period').where('legal_entity_id', '=', id).execute();
  await trx
    .insertInto('vat_period')
    .values(
      input.vatPeriods.map((period) => ({
        legal_entity_id: id,
        valid_from: period.validFrom,
        status: period.status,
      })),
    )
    .execute();
  await trx.deleteFrom('bank_account').where('legal_entity_id', '=', id).execute();
  if (input.bankAccounts.length > 0) {
    await trx
      .insertInto('bank_account')
      .values(
        input.bankAccounts.map((account) => ({
          legal_entity_id: id,
          valid_from: account.validFrom,
          iban: account.iban,
          bic: account.bic ?? null,
          bank_name: account.bankName ?? null,
        })),
      )
      .execute();
  }
}

class InvalidSites extends Error {
  constructor(readonly errors: { pointer: string; detail: string }[]) {
    super('invalid branch offices');
  }
}

/**
 * Branch offices in the given order: without id new, with id changed, missing ones removed, each
 * looked up in the address register. One that a visit starts from cannot go; it can be archived.
 */
async function saveSites(
  trx: Transaction<Database>,
  legalEntityId: string,
  sites: NonNullable<LegalEntityInput['sites']>,
  now: Date,
): Promise<void> {
  const existing = await trx
    .selectFrom('legal_entity_site')
    .select(['id', 'archived_at'])
    .where('legal_entity_id', '=', legalEntityId)
    .execute();
  const known = new Map(existing.map((site) => [site.id, site]));
  const errors: { pointer: string; detail: string }[] = [];
  sites.forEach((site, index) => {
    if (site.id && !known.has(site.id)) {
      errors.push({
        pointer: `/sites/${index}/id`,
        detail: 'Diese Außenstelle gehört nicht zu diesem Rechtsträger.',
      });
    }
  });
  const kept = new Set(sites.map((site) => site.id).filter(Boolean));
  const removed = existing.filter((site) => !kept.has(site.id)).map((site) => site.id);
  if (removed.length > 0) {
    const used = await trx
      .selectFrom('visit')
      .select('id')
      .where('start_site_id', 'in', removed)
      .executeTakeFirst();
    if (used) {
      errors.push({
        pointer: '/sites',
        detail:
          'Eine Außenstelle, von der ein Einsatz startet, lässt sich nicht entfernen. Bitte archivieren.',
      });
    }
  }
  if (errors.length > 0) throw new InvalidSites(errors);

  if (removed.length > 0) {
    await trx.deleteFrom('legal_entity_site').where('id', 'in', removed).execute();
  }
  for (const [position, site] of sites.entries()) {
    const previous = site.id ? known.get(site.id) : undefined;
    const values = {
      position,
      name: site.name,
      street: site.address.street,
      postal_code: site.address.postalCode,
      city: site.address.city,
      country: site.address.country,
      ...locationColumns(await locate(trx, site.address)),
      archived_at: site.archived ? (previous?.archived_at ?? now) : null,
    };
    if (site.id) {
      await trx.updateTable('legal_entity_site').set(values).where('id', '=', site.id).execute();
    } else {
      await trx
        .insertInto('legal_entity_site')
        .values({ ...values, legal_entity_id: legalEntityId })
        .execute();
    }
  }
}

/** Sets the start number of a year, unless numbers of that year were already issued. */
async function saveStart(
  trx: Transaction<Database>,
  id: string,
  start: LegalEntityInput['invoiceNumberStart'],
): Promise<'locked' | undefined> {
  if (!start) return undefined;
  const counter = await trx
    .selectFrom('invoice_number_counter')
    .select(['issued'])
    .where('legal_entity_id', '=', id)
    .where('year', '=', start.year)
    .forUpdate()
    .executeTakeFirst();
  if (counter?.issued) return 'locked';
  await trx
    .insertInto('invoice_number_counter')
    .values({ legal_entity_id: id, year: start.year, next_number: start.number })
    .onConflict((conflict) =>
      conflict.columns(['legal_entity_id', 'year']).doUpdateSet({ next_number: start.number }),
    )
    .execute();
  return undefined;
}

/** Only one default: making one the default takes it from all others. */
async function clearOtherDefaults(trx: Transaction<Database>, id: string | undefined) {
  let update = trx
    .updateTable('legal_entity')
    .set({ is_default: false })
    .where('is_default', '=', true);
  if (id) update = update.where('id', '<>', id);
  await update.execute();
}

const lockedProblem = (year: number) =>
  `Für ${year} wurden schon Rechnungsnummern vergeben; die Startnummer lässt sich nicht mehr ändern.`;

class LockedYear extends Error {
  constructor(readonly year: number) {
    super(`invoice numbers of ${year} already issued`);
  }
}

export function registerLegalEntityRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: LegalEntityList | Problem }>(
    '/legal-entities',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;
      let select = db.selectFrom('legal_entity').selectAll();
      if (!query.includeArchived) select = select.where('archived_at', 'is', null);
      const rows = await select.orderBy('is_default', 'desc').orderBy('name').execute();
      const now = clock();
      return { items: await Promise.all(rows.map((row) => load(db, row, now))) };
    },
  );

  app.post<{ Reply: LegalEntity | Problem }>(
    '/legal-entities',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const input = parseOrReject(legalEntityInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      let created: LegalEntity;
      try {
        created = await db.transaction().execute(async (trx) => {
          if (input.isDefault) await clearOtherDefaults(trx, undefined);
          const location = await locate(trx, input.address);
          const row = await trx
            .insertInto('legal_entity')
            .values({ ...columns(input), ...locationColumns(location) })
            .returningAll()
            .executeTakeFirstOrThrow();
          await savePeriods(trx, row.id, input);
          await saveSites(trx, row.id, input.sites ?? [], clock());
          await saveStart(trx, row.id, input.invoiceNumberStart);
          const entity = await load(trx, row, clock());
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'legal_entity.created',
            entityType: 'legal_entity',
            entityId: row.id,
            changes: {
              after: snapshot(auditView(entity)),
              ...(input.invoiceNumberStart ? { invoiceNumberStart: input.invoiceNumberStart } : {}),
            },
          });
          return entity;
        });
      } catch (error) {
        if (error instanceof InvalidSites) return sendInvalid(reply, error.errors);
        throw error;
      }
      return reply.code(201).send(created);
    },
  );

  app.get<{ Reply: LegalEntity | Problem }>(
    '/legal-entities/:legalEntityId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('legal_entity')
        .selectAll()
        .where('id', '=', params.legalEntityId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Rechtsträger nicht gefunden');
      return reply.send(await load(db, row, clock()));
    },
  );

  app.put<{ Reply: LegalEntity | Problem }>(
    '/legal-entities/:legalEntityId',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(legalEntityUpdate, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      let result: LegalEntity | 'not-found' | 'stale';
      try {
        result = await db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('legal_entity')
            .selectAll()
            .where('id', '=', params.legalEntityId)
            .forUpdate()
            .executeTakeFirst();
          if (!row) return 'not-found' as const;
          if (row.version !== input.version) return 'stale' as const;

          const before = await load(trx, row, clock());
          if (input.isDefault) await clearOtherDefaults(trx, row.id);
          const location = await locate(trx, input.address);
          const updated = await trx
            .updateTable('legal_entity')
            .set({
              ...columns(input),
              ...locationColumns(location),
              version: row.version + 1,
              updated_at: new Date(),
            })
            .where('id', '=', row.id)
            .returningAll()
            .executeTakeFirstOrThrow();
          await savePeriods(trx, row.id, input);
          // Without the field the branch offices stay as they are.
          if (input.sites) await saveSites(trx, row.id, input.sites, clock());
          // Throwing rolls back everything saved above.
          if ((await saveStart(trx, row.id, input.invoiceNumberStart)) === 'locked') {
            throw new LockedYear(input.invoiceNumberStart?.year ?? 0);
          }
          const after = await load(trx, updated, clock());
          const changes: Record<string, unknown> = differences(auditView(before), auditView(after));
          if (input.invoiceNumberStart) changes.invoiceNumberStart = input.invoiceNumberStart;
          if (Object.keys(changes).length > 0) {
            await writeAudit(trx, {
              actorSubject: actor,
              action: 'legal_entity.updated',
              entityType: 'legal_entity',
              entityId: row.id,
              changes,
            });
          }
          return after;
        });
      } catch (error) {
        if (error instanceof InvalidSites) return sendInvalid(reply, error.errors);
        if (error instanceof LockedYear) {
          return sendProblem(
            reply,
            409,
            'Nummernkreis bereits in Verwendung',
            lockedProblem(error.year),
          );
        }
        throw error;
      }

      if (result === 'not-found') return sendProblem(reply, 404, 'Rechtsträger nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Der Rechtsträger wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      return reply.send(result);
    },
  );

  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ] as const) {
    app.post<{ Reply: LegalEntity | Problem }>(
      `/legal-entities/:legalEntityId/${action}`,
      { config: { roles: WRITE } },
      async (request, reply) => {
        const params = parseOrReject(idParams, request.params, reply);
        if (!params) return reply;
        const actor = request.identity?.subject ?? 'unbekannt';

        const entity = await db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('legal_entity')
            .selectAll()
            .where('id', '=', params.legalEntityId)
            .forUpdate()
            .executeTakeFirst();
          if (!row) return undefined;
          if ((row.archived_at !== null) === archived) return load(trx, row, clock());
          const now = new Date();
          const updated = await trx
            .updateTable('legal_entity')
            .set({
              archived_at: archived ? now : null,
              // An archived legal entity takes no new jobs.
              ...(archived ? { is_default: false } : {}),
              version: row.version + 1,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .returningAll()
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorSubject: actor,
            action: archived ? 'legal_entity.archived' : 'legal_entity.restored',
            entityType: 'legal_entity',
            entityId: row.id,
            changes: {},
          });
          return load(trx, updated, clock());
        });

        if (!entity) return sendProblem(reply, 404, 'Rechtsträger nicht gefunden');
        return reply.send(entity);
      },
    );
  }
}
