import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { requiredText } from '../fields.js';
import { balance, paidByInvoice } from '../payments/balance.js';
import { viennaDate } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { cancelInvoice } from './cancel.js';
import { createCollectiveInvoice, pendingGroups } from './collective.js';
import { discardInvoice, issueInvoiceForVisit, loadInvoice, releaseInvoice } from './issue.js';
import { pdfFileName, renderInvoicePdf } from './pdf.js';

type Invoice = components['schemas']['Invoice'];
type InvoiceList = components['schemas']['InvoiceList'];
type InvoiceSummary = components['schemas']['InvoiceSummary'];
type CollectiveInvoicePending = components['schemas']['CollectiveInvoicePending'];

const READ = ['dispatcher', 'accounting', 'management'] as const;

const visitParams = z.object({ visitId: z.uuid() });
const invoiceParams = z.object({ invoiceId: z.uuid() });
const cancelInput = z.object({ reason: requiredText(500) }).strict();
const visitInvoiceInput = z.object({ single: z.boolean().optional() }).strict();
const month = z
  .string('Bitte einen Monat angeben.')
  .regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/, 'Bitte einen Monat als JJJJ-MM angeben.');
const pendingQuery = z.object({ month });
const collectiveInput = z
  .object({
    month,
    legalEntityId: z.uuid(),
    billToId: z.uuid(),
    propertyId: z.uuid(),
    vatStatus: z.enum(['small_business', 'standard']),
  })
  .strict();
const listQuery = z.object({
  jobId: z.uuid().optional(),
  status: z.enum(['in_review', 'issued', 'cancelled', 'discarded']).optional(),
  open: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function registerInvoiceRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mail: MailSettings },
): void {
  const { db, clock, mail } = deps;

  app.post<{ Reply: Invoice | Problem }>(
    '/visits/:visitId/invoice',
    { config: { roles: ['dispatcher', 'accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(visitInvoiceInput, request.body ?? {}, reply);
      if (!input) return reply;
      if (input.single && !request.currentUser?.roles.includes('accounting')) {
        return sendProblem(
          reply,
          403,
          'Keine Berechtigung',
          'Eine Einzelrechnung für einen Kunden mit Sammelrechnung stellt nur die Buchhaltung aus.',
        );
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute((trx) =>
        issueInvoiceForVisit(trx, params.visitId, actor, clock(), mail, {
          single: input.single === true,
        }),
      );
      if (result === 'not-found') return sendProblem(reply, 404, 'Einsatz nicht gefunden');
      if ('conflict' in result) return sendProblem(reply, 409, result.conflict, result.detail);
      return reply.code(201).send(result);
    },
  );

  app.get<{ Reply: CollectiveInvoicePending | Problem }>(
    '/collective-invoices/pending',
    { config: { roles: ['accounting', 'management'] } },
    async (request, reply) => {
      const query = parseOrReject(pendingQuery, request.query, reply);
      if (!query) return reply;
      return { month: query.month, groups: await pendingGroups(db, query.month) };
    },
  );

  app.post<{ Reply: Invoice | Problem }>(
    '/collective-invoices',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const input = parseOrReject(collectiveInput, request.body, reply);
      if (!input) return reply;
      const now = clock();
      if (input.month > viennaDate(now).slice(0, 7)) {
        return sendInvalid(reply, [
          { pointer: '/month', detail: 'Der Monat darf nicht in der Zukunft liegen.' },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db
        .transaction()
        .execute((trx) => createCollectiveInvoice(trx, input, actor, now, mail));
      if (result === 'not-found') return sendProblem(reply, 404, 'Nicht gefunden');
      if ('conflict' in result) return sendProblem(reply, 409, result.conflict, result.detail);
      return reply.code(201).send(result);
    },
  );

  app.get<{ Reply: InvoiceList | Problem }>(
    '/invoices',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;
      let select = db
        .selectFrom('invoice')
        .select([
          'id',
          'kind',
          'status',
          'number',
          'issue_date',
          'due_date',
          'recipient',
          'job_id',
          'job_number',
          'billing_month',
          'gross_total_cents',
          'review_reasons',
          (eb) =>
            eb
              .selectFrom('invoice_section as s')
              .select((sub) => sub.fn.countAll<string>().as('count'))
              .whereRef('s.invoice_id', '=', 'invoice.id')
              .as('section_count'),
        ])
        .where('status', 'in', query.status ? [query.status] : ['issued', 'cancelled']);
      if (query.jobId) {
        const jobId = query.jobId;
        select = select.where((eb) =>
          eb.or([
            eb('job_id', '=', jobId),
            eb.exists(
              eb
                .selectFrom('invoice_section as s')
                .select('s.invoice_id')
                .whereRef('s.invoice_id', '=', 'invoice.id')
                .where('s.job_id', '=', jobId),
            ),
          ]),
        );
      }
      if (query.open) {
        // Offene Posten: issued invoices whose payments do not cover them, oldest due date first.
        select = select
          .where('kind', '=', 'invoice')
          .where('status', '=', 'issued')
          .where(
            (eb) =>
              eb
                .selectFrom('payment')
                .select((sub) =>
                  sub.fn.coalesce(sub.fn.sum<number>('amount_cents'), sub.lit(0)).as('paid'),
                )
                .whereRef('payment.invoice_id', '=', 'invoice.id'),
            '<',
            (eb) => eb.ref('gross_total_cents'),
          )
          .orderBy('due_date');
      }
      const rows = await select
        .orderBy('issued_at', (order) => order.desc().nullsFirst())
        .orderBy('created_at', 'desc')
        .limit(query.limit)
        .execute();
      const paid = await paidByInvoice(
        db,
        rows.map((row) => row.id),
      );
      const today = viennaDate(clock());
      return {
        items: rows.map(
          (row) =>
            present({
              ...balance(row, paid.get(row.id) ?? 0, today),
              id: row.id,
              kind: row.kind,
              status: row.status,
              number: row.number,
              issueDate: row.issue_date,
              dueDate: row.due_date,
              recipientName: (row.recipient as { name: string }).name,
              jobId: row.job_id,
              jobNumber: row.job_number,
              billingMonth: row.billing_month,
              sectionCount: row.billing_month ? Number(row.section_count) : undefined,
              grossTotalCents: row.gross_total_cents,
              reviewReasons: row.review_reasons ?? undefined,
            }) as InvoiceSummary,
        ),
      };
    },
  );

  app.get<{ Reply: Invoice | Problem }>(
    '/invoices/:invoiceId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const invoice = await loadInvoice(db, params.invoiceId, viennaDate(clock()));
      if (!invoice) return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      return reply.send(invoice);
    },
  );

  app.get<{ Reply: Buffer | Problem }>(
    '/invoices/:invoiceId/pdf',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const invoice = await loadInvoice(db, params.invoiceId, viennaDate(clock()));
      if (!invoice?.number) return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      const pdf = await renderInvoicePdf(invoice);
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${pdfFileName(invoice)}"`)
        .header('cache-control', 'no-store')
        .send(pdf);
    },
  );

  app.post<{ Reply: Invoice | Problem }>(
    '/invoices/:invoiceId/cancel',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(cancelInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db
        .transaction()
        .execute((trx) => cancelInvoice(trx, params.invoiceId, input.reason, actor, clock(), mail));
      if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      if ('conflict' in result) return sendProblem(reply, 409, result.conflict, result.detail);
      return reply.code(201).send(result);
    },
  );

  for (const [action, run] of [
    ['release', releaseInvoice],
    ['discard', discardInvoice],
  ] as const) {
    app.post<{ Reply: Invoice | Problem }>(
      `/invoices/:invoiceId/${action}`,
      { config: { roles: ['dispatcher', 'accounting'] } },
      async (request, reply) => {
        const params = parseOrReject(invoiceParams, request.params, reply);
        if (!params) return reply;
        const actor = request.identity?.subject ?? 'unbekannt';
        const result = await db
          .transaction()
          .execute((trx) => run(trx, params.invoiceId, actor, clock(), mail));
        if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
        if ('conflict' in result) return sendProblem(reply, 409, result.conflict, result.detail);
        return reply.send(result);
      },
    );
  }
}
