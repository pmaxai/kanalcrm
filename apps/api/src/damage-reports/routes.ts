import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance } from 'fastify';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { parseOrReject } from '../validation.js';
import type { DamageReportContent } from './content.js';
import { previewsFrom } from '../media/preview.js';
import { damageReportFileName, renderDamageReportPdf } from './pdf.js';
import { queueDamageReportMail, toDamageReport } from './versions.js';

type DamageReport = components['schemas']['DamageReport'];
type DamageReportList = components['schemas']['DamageReportList'];
type Mail = components['schemas']['Mail'];

const visitParams = z.object({ visitId: z.uuid() });
const reportParams = z.object({ damageReportId: z.uuid() });
const mailInput = z
  .object({
    recipient: z.enum(['customer', 'insurer'], 'Bitte Kunde oder Versicherung wählen.'),
  })
  .strict();

const NOT_SENDABLE = {
  disabled: 'Der Mailversand ist nicht eingerichtet.',
  'no-address': 'Für diesen Empfänger ist keine E-Mail-Adresse hinterlegt.',
  'no-insurance': 'Der Auftrag ist kein Versicherungsfall.',
  'already-sent': 'Diese Fassung ging schon an diese Adresse.',
} as const;

export function registerDamageReportRoutes(
  app: FastifyInstance,
  deps: {
    db: Kysely<Database>;
    clock: () => Date;
    mail: MailSettings;
    mediaDir: string | undefined;
  },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: DamageReportList | Problem }>(
    '/visits/:visitId/damage-reports',
    { config: { roles: ['dispatcher', 'accounting', 'management'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const visit = await db
        .selectFrom('visit')
        .select('id')
        .where('id', '=', params.visitId)
        .executeTakeFirst();
      if (!visit) return sendProblem(reply, 404, 'Einsatz nicht gefunden');
      const rows = await db
        .selectFrom('damage_report')
        .select(['id', 'visit_id', 'version', 'reason', 'content', 'created_at'])
        .where('visit_id', '=', visit.id)
        .orderBy('version', 'desc')
        .execute();
      // What became of the mails that carry each version.
      const mails =
        rows.length === 0
          ? []
          : await db
              .selectFrom('outgoing_mail')
              .select(['damage_report_ids', 'status', 'sent_at'])
              .where(
                sql<boolean>`damage_report_ids && ${sql.val(rows.map((row) => row.id))}::uuid[]`,
              )
              .execute();
      return reply.send({
        items: rows.map((row) => {
          const carrying = mails.filter((mail) => mail.damage_report_ids.includes(row.id));
          const sent = carrying
            .flatMap((mail) => (mail.status === 'sent' && mail.sent_at ? [mail.sent_at] : []))
            .sort((a, b) => b.getTime() - a.getTime())[0];
          return present({
            ...toDamageReport(row),
            sentAt: sent?.toISOString(),
            mailPending:
              carrying.some((mail) => mail.status === 'queued' || mail.status === 'sending') ||
              undefined,
          }) as DamageReport;
        }),
      });
    },
  );

  app.get<{ Reply: Buffer | Problem }>(
    '/damage-reports/:damageReportId/pdf',
    { config: { roles: ['dispatcher', 'accounting', 'management'] } },
    async (request, reply) => {
      const params = parseOrReject(reportParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('damage_report')
        .select(['version', 'content', 'created_at'])
        .where('id', '=', params.damageReportId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Schadensbericht nicht gefunden');
      const report = {
        version: row.version,
        createdAt: row.created_at,
        content: row.content as DamageReportContent,
      };
      const pdf = await renderDamageReportPdf(report, previewsFrom(deps.mediaDir, { keep: true }));
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${damageReportFileName(report)}"`)
        .header('cache-control', 'no-store')
        .send(pdf);
    },
  );

  app.post<{ Reply: Mail | Problem }>(
    '/damage-reports/:damageReportId/mails',
    { config: { roles: ['dispatcher', 'accounting'] } },
    async (request, reply) => {
      const params = parseOrReject(reportParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(mailInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser!;
      const result = await db.transaction().execute((trx) =>
        queueDamageReportMail(trx, params.damageReportId, input.recipient, {
          actor: user.subject,
          now: clock(),
          mail: deps.mail,
        }),
      );
      if (result === 'not-found') return sendProblem(reply, 404, 'Schadensbericht nicht gefunden');
      if (typeof result === 'string') {
        return sendProblem(reply, 409, 'Senden nicht möglich', NOT_SENDABLE[result]);
      }
      return reply.code(201).send(result);
    },
  );
}
