import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { localDate, optionalText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { viennaDate } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';

type Payment = components['schemas']['Payment'];
type PaymentList = components['schemas']['PaymentList'];

const READ = ['dispatcher', 'accounting', 'management'] as const;

const invoiceParams = z.object({ invoiceId: z.uuid() });
const paymentParams = z.object({ paymentId: z.uuid() });
const paymentInput = z
  .object({
    paidOn: localDate,
    amountCents: z
      .number('Bitte einen Betrag angeben.')
      .int('Bitte in ganzen Cent.')
      .min(1, 'Der Betrag muss größer als 0 sein.')
      .max(100_000_000, 'Höchstens 1.000.000,00 €.'),
    note: optionalText(200),
  })
  .strict();

export function registerPaymentRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  async function loadPayments(invoiceId: string, paymentId?: string): Promise<Payment[]> {
    let select = db
      .selectFrom('payment as p')
      .leftJoin('app_user as u', 'u.subject', 'p.created_by')
      .leftJoin('accounting_export_item as x', 'x.payment_id', 'p.id')
      .select([
        'p.id',
        'p.invoice_id',
        'p.paid_on',
        'p.amount_cents',
        'p.note',
        'p.created_at',
        'u.name',
        'u.username',
        'x.export_id',
      ])
      .where('p.invoice_id', '=', invoiceId);
    if (paymentId) select = select.where('p.id', '=', paymentId);
    const rows = await select.orderBy('p.paid_on').orderBy('p.created_at').execute();
    return rows.map(
      (row) =>
        present({
          id: row.id,
          invoiceId: row.invoice_id,
          paidOn: row.paid_on,
          amountCents: row.amount_cents,
          note: row.note,
          recordedBy: row.name ?? row.username ?? 'Unbekannt',
          exported: row.export_id !== null,
          createdAt: row.created_at.toISOString(),
        }) as Payment,
    );
  }

  app.get<{ Reply: PaymentList | Problem }>(
    '/invoices/:invoiceId/payments',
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
      return { items: await loadPayments(invoice.id) };
    },
  );

  app.post<{ Reply: Payment | Problem }>(
    '/invoices/:invoiceId/payments',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(paymentInput, request.body, reply);
      if (!input) return reply;
      const now = clock();
      if (input.paidOn > viennaDate(now)) {
        return sendInvalid(reply, [
          { pointer: '/paidOn', detail: 'Der Zahlungseingang darf nicht in der Zukunft liegen.' },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const invoice = await trx
          .selectFrom('invoice')
          .select(['id', 'kind', 'status', 'number', 'job_id'])
          .where('id', '=', params.invoiceId)
          .forUpdate()
          .executeTakeFirst();
        if (!invoice) return 'not-found' as const;
        if (invoice.kind !== 'invoice' || invoice.status !== 'issued' || !invoice.number) {
          return 'not-payable' as const;
        }
        const { id } = await trx
          .insertInto('payment')
          .values({
            invoice_id: invoice.id,
            paid_on: input.paidOn,
            amount_cents: input.amountCents,
            note: input.note ?? null,
            created_by: actor,
            created_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'invoice.payment_recorded',
          entityType: 'invoice',
          entityId: invoice.id,
          changes: present({
            jobId: invoice.job_id,
            invoiceNumber: invoice.number,
            paymentId: id,
            paidOn: input.paidOn,
            amountCents: input.amountCents,
            note: input.note,
          }),
        });
        return id;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      if (result === 'not-payable') {
        return sendProblem(
          reply,
          409,
          'Keine Zahlung möglich',
          'Zahlungen gibt es nur für ausgestellte Rechnungen, nicht für Entwürfe, Stornorechnungen oder stornierte Rechnungen.',
        );
      }
      const [payment] = (await loadPayments(params.invoiceId, result)) as [Payment];
      return reply.code(201).send(payment);
    },
  );

  app.delete<{ Reply: Problem | null }>(
    '/payments/:paymentId',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(paymentParams, request.params, reply);
      if (!params) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const removed = await db.transaction().execute(async (trx) => {
        const exported = await trx
          .selectFrom('accounting_export_item')
          .select('export_id')
          .where('payment_id', '=', params.paymentId)
          .executeTakeFirst();
        if (exported) return 'exported' as const;
        const payment = await trx
          .deleteFrom('payment')
          .where('id', '=', params.paymentId)
          .returningAll()
          .executeTakeFirst();
        if (!payment) return false;
        const invoice = await trx
          .selectFrom('invoice')
          .select(['job_id', 'number'])
          .where('id', '=', payment.invoice_id)
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'invoice.payment_removed',
          entityType: 'invoice',
          entityId: payment.invoice_id,
          changes: present({
            jobId: invoice.job_id,
            invoiceNumber: invoice.number,
            paymentId: payment.id,
            paidOn: payment.paid_on,
            amountCents: payment.amount_cents,
            note: payment.note,
          }),
        });
        return true;
      });
      if (removed === 'exported') {
        return sendProblem(
          reply,
          409,
          'Zahlung schon übergeben',
          'Die Zahlung ist schon an den Steuerberater übergeben und bleibt deshalb erhalten. Bitte mit dem Steuerberater klären.',
        );
      }
      if (!removed) return sendProblem(reply, 404, 'Zahlung nicht gefunden');
      return reply.code(204).send(null);
    },
  );
}
