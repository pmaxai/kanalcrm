import type { FastifyInstance } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import {
  DEFAULT_TEMPLATES,
  MAIL_KINDS,
  PLACEHOLDERS,
  unknownPlaceholders,
  type MailKind,
  type MailTemplate as Template,
} from './templates.js';

type MailTemplate = components['schemas']['MailTemplate'];
type MailTemplateList = components['schemas']['MailTemplateList'];
type Db = Kysely<Database> | Transaction<Database>;

/** The text the admin set for a kind, otherwise the standard text. */
export async function templateFor(db: Db, kind: MailKind): Promise<Template> {
  const row = await db
    .selectFrom('mail_template')
    .select(['subject', 'body'])
    .where('kind', '=', kind)
    .executeTakeFirst();
  return row ?? DEFAULT_TEMPLATES[kind];
}

async function loadTemplates(db: Db): Promise<MailTemplate[]> {
  const rows = await db.selectFrom('mail_template').selectAll().execute();
  return MAIL_KINDS.map((kind) => {
    const row = rows.find((candidate) => candidate.kind === kind);
    return present({
      kind,
      subject: row?.subject ?? DEFAULT_TEMPLATES[kind].subject,
      body: row?.body ?? DEFAULT_TEMPLATES[kind].body,
      custom: row !== undefined,
      placeholders: Object.entries(PLACEHOLDERS[kind]).map(([name, description]) => ({
        name,
        description,
      })),
      updatedAt: row?.updated_at.toISOString(),
    }) as MailTemplate;
  });
}

const kindParams = z.object({ kind: z.enum(MAIL_KINDS) });
const templateInput = z
  .object({
    subject: requiredText(200).refine(
      (value) => !/[\r\n]/.test(value),
      'Bitte ohne Zeilenumbruch.',
    ),
    // Keep the line breaks the admin typed; only trailing space goes.
    body: requiredText(5000).transform((value) => value.replace(/[ \t]+$/gm, '')),
  })
  .strict();

export function registerMailTemplateRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; mail: MailSettings },
): void {
  const { db, mail } = deps;

  app.get<{ Reply: MailTemplateList }>(
    '/mail-templates',
    { config: { roles: ['admin'] } },
    async () =>
      present({
        items: await loadTemplates(db),
        sendingEnabled: mail.sender !== undefined,
        sender: mail.sender,
      }) as MailTemplateList,
  );

  app.put<{ Reply: MailTemplate | Problem }>(
    '/mail-templates/:kind',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(kindParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(templateInput, request.body, reply);
      if (!input) return reply;
      const allowed = Object.keys(PLACEHOLDERS[params.kind])
        .map((name) => `{${name}}`)
        .join(', ');
      const errors = (['subject', 'body'] as const)
        .filter((field) => unknownPlaceholders(params.kind, input[field]).length > 0)
        .map((field) => ({
          pointer: `/${field}`,
          detail: `Enthält einen unbekannten Platzhalter. Erlaubt sind: ${allowed}.`,
        }));
      if (errors.length > 0) return sendInvalid(reply, errors);

      const actor = request.identity?.subject ?? 'unbekannt';
      const saved = await db.transaction().execute(async (trx) => {
        const before = await templateFor(trx, params.kind);
        const now = new Date();
        await trx
          .insertInto('mail_template')
          .values({ kind: params.kind, subject: input.subject, body: input.body, updated_at: now })
          .onConflict((conflict) =>
            conflict
              .column('kind')
              .doUpdateSet({ subject: input.subject, body: input.body, updated_at: now }),
          )
          .execute();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'mail_template.updated',
          entityType: 'mail_template',
          entityId: params.kind,
          changes: { before, after: { subject: input.subject, body: input.body } },
        });
        return (await loadTemplates(trx)).find((item) => item.kind === params.kind);
      });
      if (!saved) return sendProblem(reply, 500, 'Interner Fehler');
      return reply.send(saved);
    },
  );

  app.delete<{ Reply: MailTemplate | Problem }>(
    '/mail-templates/:kind',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(kindParams, request.params, reply);
      if (!params) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const reset = await db.transaction().execute(async (trx) => {
        const removed = await trx
          .deleteFrom('mail_template')
          .where('kind', '=', params.kind)
          .returning(['subject', 'body'])
          .executeTakeFirst();
        if (removed) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'mail_template.reset',
            entityType: 'mail_template',
            entityId: params.kind,
            changes: { before: removed, after: DEFAULT_TEMPLATES[params.kind] },
          });
        }
        return (await loadTemplates(trx)).find((item) => item.kind === params.kind);
      });
      if (!reset) return sendProblem(reply, 500, 'Interner Fehler');
      return reply.send(reset);
    },
  );
}
