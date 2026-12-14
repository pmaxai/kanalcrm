import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { email } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { parseOrReject } from '../validation.js';
import { queueInvoiceMail } from './invoice-mail.js';
import { loadMails } from './outbox.js';

type Mail = components['schemas']['Mail'];
type MailList = components['schemas']['MailList'];

const listQuery = z.object({ jobId: z.uuid().optional(), invoiceId: z.uuid().optional() });
const invoiceParams = z.object({ invoiceId: z.uuid() });
const mailRequest = z
  .object({ to: email.refine((value) => value !== undefined, 'Bitte ausfüllen.') })
  .strict();

export function registerMailRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mail: MailSettings },
): void {
  const { db, clock, mail } = deps;

  app.get<{ Reply: MailList | Problem }>(
    '/mails',
    { config: { roles: ['dispatcher', 'accounting', 'management'] } },
    async (request, reply) => {
      const query = parseOrReject(listQuery, request.query, reply);
      if (!query) return reply;
      return present({
        items: await loadMails(db, query),
        sendingEnabled: mail.sender !== undefined,
        sender: mail.sender,
      }) as MailList;
    },
  );

  app.post<{ Reply: Mail | Problem }>(
    '/invoices/:invoiceId/mails',
    { config: { roles: ['dispatcher', 'accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(invoiceParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(mailRequest, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db
        .transaction()
        .execute((trx) =>
          queueInvoiceMail(trx, params.invoiceId, { actor, now: clock(), mail, to: input.to }),
        );
      if (result === 'not-found') return sendProblem(reply, 404, 'Rechnung nicht gefunden');
      if (result === 'not-issued') {
        return sendProblem(
          reply,
          409,
          'Noch nicht ausgestellt',
          'Per E-Mail gehen nur Rechnungen mit Nummer hinaus.',
        );
      }
      if (result === 'disabled' || result === 'no-address') {
        return sendProblem(
          reply,
          409,
          'Mailversand nicht eingerichtet',
          'Das CRM ist noch nicht mit Microsoft 365 verbunden. Bitte das PDF herunterladen und selbst verschicken.',
        );
      }
      return reply.code(201).send(result);
    },
  );
}
