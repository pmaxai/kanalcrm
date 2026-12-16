import type { FastifyInstance } from 'fastify';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { attribution, locate, locationColumns } from '../addresses/register.js';
import { writeAudit } from '../audit.js';
import type { Database, PropertyTable, UnitTable } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, likePattern, present, searchTerms, snapshot } from '../records.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { propertyInput, propertyUpdate, type PropertyInput } from './input.js';

type Property = components['schemas']['Property'];
type PropertyLocation = components['schemas']['PropertyLocation'];
type PropertyList = components['schemas']['PropertyList'];
type Unit = components['schemas']['Unit'];
type CustomerRef = components['schemas']['CustomerRef'];
type PropertyRow = Selectable<PropertyTable>;
type UnitRow = Selectable<UnitTable>;
type Db = Kysely<Database> | Transaction<Database>;

const READ = ['dispatcher', 'accounting', 'management'] as const;
const WRITE = ['dispatcher'] as const;

const idParams = z.object({ propertyId: z.uuid() });
const listQuery = z.object({
  q: z.string().max(100).optional(),
  customerId: z.uuid().optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** "Stiege 2, Top 5", or the label. */
export function unitName(unit: {
  staircase?: string | null;
  door?: string | null;
  label?: string | null;
}) {
  return [unit.staircase && `Stiege ${unit.staircase}`, unit.door && `Top ${unit.door}`, unit.label]
    .filter(Boolean)
    .join(', ');
}

function displayName(input: PropertyInput): string {
  const { street, postalCode, city } = input.address;
  return input.label ?? `${street}, ${postalCode} ${city}`;
}

/** Manager and owner names are searched live from the customer, so renaming them keeps the search right. */
function searchText(input: PropertyInput): string {
  return [
    input.label,
    input.managerReference,
    input.address.street,
    input.address.postalCode,
    input.address.city,
    ...input.units.map(unitName),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function columns(input: PropertyInput) {
  return {
    label: input.label ?? null,
    manager_reference: input.managerReference ?? null,
    street: input.address.street,
    postal_code: input.address.postalCode,
    city: input.address.city,
    country: input.address.country,
    access_notes: input.accessNotes ?? null,
    notes: input.notes ?? null,
    manager_id: input.managerId ?? null,
    owner_id: input.ownerId ?? null,
    display_name: displayName(input),
    search_text: searchText(input),
  };
}

function toUnit(row: UnitRow): Unit {
  return present({
    id: row.id,
    displayName: unitName(row),
    staircase: row.staircase,
    door: row.door,
    label: row.label,
    notes: row.notes,
  }) as Unit;
}

async function loadRefs(db: Db, ids: (string | null)[]): Promise<Map<string, CustomerRef>> {
  const wanted = ids.filter((id): id is string => id !== null);
  if (wanted.length === 0) return new Map();
  const rows = await db
    .selectFrom('customer')
    .select(['id', 'number', 'display_name'])
    .where('id', 'in', wanted)
    .execute();
  return new Map(
    rows.map((row) => [row.id, { id: row.id, number: row.number, displayName: row.display_name }]),
  );
}

/** Location as stored at the property; `pending` until the address register is loaded. */
function toLocation(row: PropertyRow): PropertyLocation {
  if (!row.location_status || !row.location_dataset) return { status: 'pending' };
  const source = attribution(row.location_dataset);
  if (row.location_status === 'found' && row.latitude !== null && row.longitude !== null) {
    return { status: 'found', latitude: row.latitude, longitude: row.longitude, source };
  }
  return { status: 'not_found', source };
}

async function loadProperty(db: Db, row: PropertyRow): Promise<Property> {
  const refs = await loadRefs(db, [row.manager_id, row.owner_id]);
  const units = await db
    .selectFrom('unit')
    .selectAll()
    .where('property_id', '=', row.id)
    .orderBy('position')
    .execute();
  return present({
    id: row.id,
    displayName: row.display_name,
    label: row.label,
    managerReference: row.manager_reference,
    address: {
      street: row.street,
      postalCode: row.postal_code,
      city: row.city,
      country: row.country,
    },
    location: toLocation(row),
    accessNotes: row.access_notes,
    notes: row.notes,
    manager: row.manager_id ? refs.get(row.manager_id) : undefined,
    owner: row.owner_id ? refs.get(row.owner_id) : undefined,
    units: units.map(toUnit),
    version: row.version,
    archivedAt: row.archived_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }) as Property;
}

/** Field errors for manager or owner ids that name no customer. */
async function unknownCustomers(db: Db, input: PropertyInput) {
  const refs = await loadRefs(db, [input.managerId ?? null, input.ownerId ?? null]);
  return (['managerId', 'ownerId'] as const)
    .filter((field) => input[field] && !refs.has(input[field]))
    .map((field) => ({ pointer: `/${field}`, detail: 'Diesen Kunden gibt es nicht.' }));
}

/** Units without id are created, with id changed, missing ones removed. */
async function saveUnits(trx: Transaction<Database>, propertyId: string, input: PropertyInput) {
  const kept = new Set(input.units.map((unit) => unit.id).filter(Boolean));
  const existing = await trx
    .selectFrom('unit')
    .select('id')
    .where('property_id', '=', propertyId)
    .execute();
  const removed = existing.filter((unit) => !kept.has(unit.id)).map(({ id }) => id);
  if (removed.length > 0) await trx.deleteFrom('unit').where('id', 'in', removed).execute();
  for (const [position, unit] of input.units.entries()) {
    const values = {
      position,
      staircase: unit.staircase ?? null,
      door: unit.door ?? null,
      label: unit.label ?? null,
      notes: unit.notes ?? null,
    };
    if (unit.id) {
      await trx.updateTable('unit').set(values).where('id', '=', unit.id).execute();
    } else {
      await trx
        .insertInto('unit')
        .values({ ...values, property_id: propertyId })
        .execute();
    }
  }
}

export function registerPropertyRoutes(app: FastifyInstance, deps: { db: Kysely<Database> }): void {
  const { db } = deps;

  app.get<{ Reply: PropertyList | Problem }>(
    '/properties',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;

      let select = db
        .selectFrom('property as p')
        .leftJoin('customer as m', 'm.id', 'p.manager_id')
        .leftJoin('customer as o', 'o.id', 'p.owner_id')
        .selectAll('p')
        .select([
          'm.number as manager_number',
          'm.display_name as manager_name',
          'o.number as owner_number',
          'o.display_name as owner_name',
        ])
        .select((eb) =>
          eb
            .selectFrom('unit')
            .select(eb.fn.countAll<string>().as('count'))
            .whereRef('unit.property_id', '=', 'p.id')
            .as('unit_count'),
        );
      if (!query.includeArchived) select = select.where('p.archived_at', 'is', null);
      if (query.customerId) {
        const customerId = query.customerId;
        select = select.where((eb) =>
          eb.or([eb('p.manager_id', '=', customerId), eb('p.owner_id', '=', customerId)]),
        );
      }
      for (const term of searchTerms(query.q)) {
        const pattern = likePattern(term);
        select = select.where((eb) =>
          eb.or([
            eb('p.search_text', 'like', pattern),
            eb(eb.fn('lower', ['m.display_name']), 'like', pattern),
            eb(eb.fn('lower', ['o.display_name']), 'like', pattern),
          ]),
        );
      }
      const rows = await select
        .orderBy('p.display_name')
        .orderBy('p.created_at')
        .limit(query.limit)
        .execute();

      const ref = (id: string | null, number: number | null, name: string | null) =>
        id && number !== null && name !== null ? { id, number, displayName: name } : undefined;
      return {
        items: rows.map((row) =>
          present({
            id: row.id,
            displayName: row.display_name,
            address: {
              street: row.street,
              postalCode: row.postal_code,
              city: row.city,
              country: row.country,
            },
            manager: ref(row.manager_id, row.manager_number, row.manager_name),
            owner: ref(row.owner_id, row.owner_number, row.owner_name),
            unitCount: Number(row.unit_count ?? 0),
            archivedAt: row.archived_at?.toISOString(),
          }),
        ),
      } as PropertyList;
    },
  );

  app.post<{ Reply: Property | Problem }>(
    '/properties',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const input = parseOrReject(propertyInput, request.body, reply);
      if (!input) return reply;
      if (input.units.some((unit) => unit.id)) {
        return sendInvalid(reply, [
          { pointer: '/units', detail: 'Neue Einheiten haben noch keine Kennung.' },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const unknown = await unknownCustomers(trx, input);
        if (unknown.length > 0) return { invalid: unknown };
        const location = await locate(trx, input.address);
        const row = await trx
          .insertInto('property')
          .values({ ...columns(input), ...locationColumns(location) })
          .returningAll()
          .executeTakeFirstOrThrow();
        await saveUnits(trx, row.id, input);
        const created = await loadProperty(trx, row);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'property.created',
          entityType: 'property',
          entityId: row.id,
          changes: { after: snapshot(created) },
        });
        return created;
      });

      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.code(201).send(result);
    },
  );

  app.get<{ Reply: Property | Problem }>(
    '/properties/:propertyId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('property')
        .selectAll()
        .where('id', '=', params.propertyId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Objekt nicht gefunden');
      return reply.send(await loadProperty(db, row));
    },
  );

  app.put<{ Reply: Property | Problem }>(
    '/properties/:propertyId',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(propertyUpdate, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('property')
          .selectAll()
          .where('id', '=', params.propertyId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;

        const units = await trx
          .selectFrom('unit')
          .select('id')
          .where('property_id', '=', row.id)
          .execute();
        const known = new Set(units.map((unit) => unit.id));
        const foreign = input.units.findIndex((unit) => unit.id && !known.has(unit.id));
        if (foreign >= 0) {
          return {
            invalid: [
              {
                pointer: `/units/${foreign}/id`,
                detail: 'Diese Einheit gehört nicht zu diesem Objekt.',
              },
            ],
          };
        }
        const unknown = await unknownCustomers(trx, input);
        if (unknown.length > 0) return { invalid: unknown };

        // Units with jobs stay; removing them would cut the job from its place of work.
        const kept = new Set(input.units.map((unit) => unit.id).filter(Boolean));
        const removed = [...known].filter((id) => !kept.has(id));
        if (removed.length > 0) {
          const used = await trx
            .selectFrom('job')
            .select('unit_id')
            .where('unit_id', 'in', removed)
            .executeTakeFirst();
          if (used) {
            return {
              invalid: [
                {
                  pointer: '/units',
                  detail: 'Eine Einheit mit Aufträgen lässt sich nicht entfernen.',
                },
              ],
            };
          }
        }

        const before = await loadProperty(trx, row);
        const location = await locate(trx, input.address);
        const updated = await trx
          .updateTable('property')
          .set({
            ...columns(input),
            ...locationColumns(location),
            version: row.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await saveUnits(trx, row.id, input);
        const after = await loadProperty(trx, updated);
        const changes = differences(before, after);
        if (Object.keys(changes).length > 0) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'property.updated',
            entityType: 'property',
            entityId: row.id,
            changes,
          });
        }
        return after;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Objekt nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Das Objekt wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.send(result);
    },
  );

  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ] as const) {
    app.post<{ Reply: Property | Problem }>(
      `/properties/:propertyId/${action}`,
      { config: { roles: WRITE } },
      async (request, reply) => {
        const params = parseOrReject(idParams, request.params, reply);
        if (!params) return reply;
        const actor = request.identity?.subject ?? 'unbekannt';

        const property = await db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('property')
            .selectAll()
            .where('id', '=', params.propertyId)
            .forUpdate()
            .executeTakeFirst();
          if (!row) return undefined;
          if ((row.archived_at !== null) === archived) return loadProperty(trx, row);
          const now = new Date();
          const updated = await trx
            .updateTable('property')
            .set({ archived_at: archived ? now : null, version: row.version + 1, updated_at: now })
            .where('id', '=', row.id)
            .returningAll()
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorSubject: actor,
            action: archived ? 'property.archived' : 'property.restored',
            entityType: 'property',
            entityId: row.id,
            changes: {},
          });
          return loadProperty(trx, updated);
        });

        if (!property) return sendProblem(reply, 404, 'Objekt nicht gefunden');
        return reply.send(property);
      },
    );
  }
}
