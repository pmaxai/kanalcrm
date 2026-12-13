import type { FastifyInstance } from 'fastify';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { ContactTable, CustomerTable, Database } from '../db/schema.js';
import { phoneSearchForms } from '../phone.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, likePattern, present, searchTerms, snapshot } from '../records.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { customerInput, customerUpdate, type CustomerInput } from './input.js';

type Customer = components['schemas']['Customer'];
type CustomerList = components['schemas']['CustomerList'];
type Contact = components['schemas']['Contact'];
type CustomerRow = Selectable<CustomerTable>;
type ContactRow = Selectable<ContactTable>;
type Db = Kysely<Database> | Transaction<Database>;

const READ = ['dispatcher', 'accounting', 'management'] as const;
const WRITE = ['dispatcher'] as const;

const idParams = z.object({ customerId: z.uuid() });
const listQuery = z.object({
  q: z.string().max(100).optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

function displayName(input: CustomerInput): string {
  if (input.type !== 'private') return input.companyName ?? '';
  return [input.title, input.firstName, input.lastName].filter(Boolean).join(' ');
}

/** Lower-case text with everything a dispatcher might type: names, number, address, numbers. */
function searchText(input: CustomerInput, number: number): string {
  const numbers = (list: string[]) => list.flatMap(phoneSearchForms);
  return [
    displayName(input),
    String(number),
    input.billingAddress.street,
    input.billingAddress.postalCode,
    input.billingAddress.city,
    input.email,
    ...numbers(input.phones),
    ...input.contacts.flatMap((contact) => [
      contact.name,
      contact.email,
      ...numbers(contact.phones),
    ]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function columns(input: CustomerInput, number: number) {
  return {
    type: input.type,
    salutation: input.salutation ?? null,
    title: input.title ?? null,
    first_name: input.firstName ?? null,
    last_name: input.lastName ?? null,
    company_name: input.companyName ?? null,
    street: input.billingAddress.street,
    postal_code: input.billingAddress.postalCode,
    city: input.billingAddress.city,
    country: input.billingAddress.country,
    phones: input.phones,
    email: input.email ?? null,
    vat_id: input.vatId ?? null,
    payment_term_days: input.paymentTermDays ?? null,
    collective_invoice: input.collectiveInvoice,
    purchase_order_required: input.purchaseOrderRequired,
    price_list_id: input.priceListId ?? null,
    discount_percent: input.discountPercent ?? null,
    notes: input.notes ?? null,
    display_name: displayName(input),
    search_text: searchText(input, number),
  };
}

function toContact(row: ContactRow): Contact {
  return present({
    id: row.id,
    name: row.name,
    jobTitle: row.job_title,
    phones: row.phones,
    email: row.email,
  }) as Contact;
}

function toCustomer(row: CustomerRow, contacts: ContactRow[]): Customer {
  return present({
    id: row.id,
    number: row.number,
    type: row.type,
    displayName: row.display_name,
    salutation: row.salutation,
    title: row.title,
    firstName: row.first_name,
    lastName: row.last_name,
    companyName: row.company_name,
    billingAddress: {
      street: row.street,
      postalCode: row.postal_code,
      city: row.city,
      country: row.country,
    },
    phones: row.phones,
    email: row.email,
    vatId: row.vat_id,
    paymentTermDays: row.payment_term_days,
    collectiveInvoice: row.collective_invoice,
    purchaseOrderRequired: row.purchase_order_required,
    priceListId: row.price_list_id,
    discountPercent: row.discount_percent,
    notes: row.notes,
    contacts: contacts.map(toContact),
    version: row.version,
    archivedAt: row.archived_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }) as Customer;
}

async function loadContacts(db: Db, customerId: string): Promise<ContactRow[]> {
  return db
    .selectFrom('contact')
    .selectAll()
    .where('customer_id', '=', customerId)
    .orderBy('position')
    .execute();
}

/** A customer's own price list must exist and be in use. */
async function checkPricing(db: Db, input: CustomerInput) {
  if (!input.priceListId) return [];
  const list = await db
    .selectFrom('price_list')
    .select('archived_at')
    .where('id', '=', input.priceListId)
    .executeTakeFirst();
  if (list && list.archived_at === null) return [];
  return [
    { pointer: '/priceListId', detail: 'Diese Preisliste gibt es nicht oder sie ist archiviert.' },
  ];
}

export function registerCustomerRoutes(app: FastifyInstance, deps: { db: Kysely<Database> }): void {
  const { db } = deps;

  app.get<{ Reply: CustomerList | Problem }>(
    '/customers',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;

      const terms = searchTerms(query.q);
      let select = db.selectFrom('customer').selectAll();
      if (!query.includeArchived) select = select.where('archived_at', 'is', null);
      for (const term of terms) select = select.where('search_text', 'like', likePattern(term));
      const rows = await select
        .orderBy('display_name')
        .orderBy('number')
        .limit(query.limit)
        .execute();

      return {
        items: rows.map((row) =>
          present({
            id: row.id,
            number: row.number,
            type: row.type,
            displayName: row.display_name,
            billingAddress: {
              street: row.street,
              postalCode: row.postal_code,
              city: row.city,
              country: row.country,
            },
            phones: row.phones,
            archivedAt: row.archived_at?.toISOString(),
          }),
        ),
      } as CustomerList;
    },
  );

  app.post<{ Reply: Customer | Problem }>(
    '/customers',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const input = parseOrReject(customerInput, request.body, reply);
      if (!input) return reply;
      // Technicians create customers on site, but special conditions are the office's call.
      const office = request.currentUser?.roles.includes('dispatcher') ?? false;
      if (!office && (input.priceListId || input.discountPercent)) {
        return sendProblem(reply, 403, 'Keine Berechtigung', 'Sonderkonditionen vergibt das Büro.');
      }
      const pricingErrors = await checkPricing(db, input);
      if (pricingErrors.length > 0) return sendInvalid(reply, pricingErrors);
      if (input.contacts.some((contact) => contact.id)) {
        return sendInvalid(reply, [
          { pointer: '/contacts', detail: 'Neue Kontaktpersonen haben noch keine Kennung.' },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';

      const customer = await db.transaction().execute(async (trx) => {
        const { number } = await trx
          .selectNoFrom((eb) =>
            eb.fn<number>('nextval', [eb.val('customer_number_seq')]).as('number'),
          )
          .executeTakeFirstOrThrow();
        const row = await trx
          .insertInto('customer')
          .values({ ...columns(input, Number(number)), number: Number(number) })
          .returningAll()
          .executeTakeFirstOrThrow();
        if (input.contacts.length > 0) {
          await trx
            .insertInto('contact')
            .values(
              input.contacts.map((contact, position) => ({
                customer_id: row.id,
                position,
                name: contact.name,
                job_title: contact.jobTitle ?? null,
                phones: contact.phones,
                email: contact.email ?? null,
              })),
            )
            .execute();
        }
        const created = toCustomer(row, await loadContacts(trx, row.id));
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'customer.created',
          entityType: 'customer',
          entityId: row.id,
          changes: { after: snapshot(created) },
        });
        return created;
      });

      return reply.code(201).send(customer);
    },
  );

  app.get<{ Reply: Customer | Problem }>(
    '/customers/:customerId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('customer')
        .selectAll()
        .where('id', '=', params.customerId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Kunde nicht gefunden');
      return reply.send(toCustomer(row, await loadContacts(db, row.id)));
    },
  );

  app.put<{ Reply: Customer | Problem }>(
    '/customers/:customerId',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(customerUpdate, request.body, reply);
      if (!input) return reply;
      const pricingErrors = await checkPricing(db, input);
      if (pricingErrors.length > 0) return sendInvalid(reply, pricingErrors);
      const actor = request.identity?.subject ?? 'unbekannt';

      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('customer')
          .selectAll()
          .where('id', '=', params.customerId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;

        const existing = await loadContacts(trx, row.id);
        const known = new Set(existing.map((contact) => contact.id));
        const unknown = input.contacts.findIndex((contact) => contact.id && !known.has(contact.id));
        if (unknown >= 0) return { invalidContact: unknown };

        const before = toCustomer(row, existing);
        const updated = await trx
          .updateTable('customer')
          .set({ ...columns(input, row.number), version: row.version + 1, updated_at: new Date() })
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();

        const kept = new Set(input.contacts.map((contact) => contact.id).filter(Boolean));
        const removed = existing.filter((contact) => !kept.has(contact.id)).map(({ id }) => id);
        if (removed.length > 0)
          await trx.deleteFrom('contact').where('id', 'in', removed).execute();
        for (const [position, contact] of input.contacts.entries()) {
          const values = {
            position,
            name: contact.name,
            job_title: contact.jobTitle ?? null,
            phones: contact.phones,
            email: contact.email ?? null,
          };
          if (contact.id) {
            await trx.updateTable('contact').set(values).where('id', '=', contact.id).execute();
          } else {
            await trx
              .insertInto('contact')
              .values({ ...values, customer_id: row.id })
              .execute();
          }
        }

        const after = toCustomer(updated, await loadContacts(trx, row.id));
        const changes = differences(before, after);
        if (Object.keys(changes).length > 0) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'customer.updated',
            entityType: 'customer',
            entityId: row.id,
            changes,
          });
        }
        return after;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Kunde nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Der Kunde wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      if ('invalidContact' in result) {
        return sendInvalid(reply, [
          {
            pointer: `/contacts/${result.invalidContact}/id`,
            detail: 'Diese Kontaktperson gehört nicht zu diesem Kunden.',
          },
        ]);
      }
      return reply.send(result);
    },
  );

  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ] as const) {
    app.post<{ Reply: Customer | Problem }>(
      `/customers/:customerId/${action}`,
      { config: { roles: WRITE } },
      async (request, reply) => {
        const params = parseOrReject(idParams, request.params, reply);
        if (!params) return reply;
        const actor = request.identity?.subject ?? 'unbekannt';

        const customer = await db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('customer')
            .selectAll()
            .where('id', '=', params.customerId)
            .forUpdate()
            .executeTakeFirst();
          if (!row) return undefined;
          // Nothing to do if it is already in the requested state.
          if ((row.archived_at !== null) === archived) {
            return toCustomer(row, await loadContacts(trx, row.id));
          }
          const now = new Date();
          const updated = await trx
            .updateTable('customer')
            .set({ archived_at: archived ? now : null, version: row.version + 1, updated_at: now })
            .where('id', '=', row.id)
            .returningAll()
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorSubject: actor,
            action: archived ? 'customer.archived' : 'customer.restored',
            entityType: 'customer',
            entityId: row.id,
            changes: {},
          });
          return toCustomer(updated, await loadContacts(trx, row.id));
        });

        if (!customer) return sendProblem(reply, 404, 'Kunde nicht gefunden');
        return reply.send(customer);
      },
    );
  }
}
