import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { technicianRef } from '../technicians.js';
import { parseOrReject } from '../validation.js';
import { loadProgress } from '../visits/progress-state.js';

type LegalText = components['schemas']['LegalText'];
type LegalTextList = components['schemas']['LegalTextList'];
type MyLegalText = components['schemas']['MyLegalText'];
type DocumentKind = components['schemas']['SignedDocumentKind'];
export type LegalTextKind = components['schemas']['LegalTextKind'];
type Db = Kysely<Database> | Transaction<Database>;

export const LEGAL_TEXT_KINDS = ['order', 'assignment'] as const;

const kindParams = z.object({ kind: z.enum(LEGAL_TEXT_KINDS) });
const versionParams = kindParams.extend({ version: z.coerce.number().int().min(1) });
const textInput = z
  .object({
    title: requiredText(200),
    body: requiredText(20000),
    confirmations: z.array(requiredText(500)).max(10, 'Höchstens 10 Bestätigungen.'),
  })
  .strict();

function selectTexts(db: Db) {
  return db
    .selectFrom('legal_text as t')
    .innerJoin('app_user as c', 'c.id', 't.created_by')
    .leftJoin('app_user as r', 'r.id', 't.released_by')
    .select([
      't.kind',
      't.version',
      't.title',
      't.body',
      't.confirmations',
      't.created_at',
      't.released_at',
      'c.id as creator_id',
      'c.name as creator_name',
      'c.username as creator_username',
      'r.id as releaser_id',
      'r.name as releaser_name',
      'r.username as releaser_username',
    ]);
}
type TextRow = Awaited<ReturnType<ReturnType<typeof selectTexts>['executeTakeFirstOrThrow']>>;

const nameOf = (id: string, name: string | null, username: string) =>
  technicianRef({ id, name, username }).displayName;

function textOf(row: TextRow, current: boolean): LegalText {
  return present({
    kind: row.kind as LegalTextKind,
    version: row.version,
    title: row.title,
    body: row.body,
    confirmations: row.confirmations as string[],
    createdAt: row.created_at.toISOString(),
    createdBy: nameOf(row.creator_id, row.creator_name, row.creator_username),
    releasedAt: row.released_at?.toISOString(),
    releasedBy:
      row.releaser_id && row.releaser_username
        ? nameOf(row.releaser_id, row.releaser_name, row.releaser_username)
        : undefined,
    current: current || undefined,
  }) as LegalText;
}

/** The latest released version of each kind: it applies. */
async function currentTexts(db: Db) {
  return db
    .selectFrom('legal_text')
    .select(['kind', 'version', 'title', 'body', 'confirmations', 'released_at'])
    .where('released_at', 'is not', null)
    .orderBy('kind')
    .orderBy('version', 'desc')
    .execute()
    .then((rows) =>
      LEGAL_TEXT_KINDS.flatMap((kind) => rows.find((row) => row.kind === kind) ?? []),
    );
}

/** What the app shows for signing without network. */
export async function loadMyLegalTexts(db: Db): Promise<MyLegalText[]> {
  return (await currentTexts(db)).map((row) => ({
    kind: row.kind as LegalTextKind,
    version: row.version,
    title: row.title,
    body: row.body,
    confirmations: row.confirmations as string[],
  }));
}

/** A released version of a text, to check what a signed document shows. */
export async function releasedText(db: Db, kind: string, version: number) {
  return db
    .selectFrom('legal_text')
    .select(['kind', 'version', 'confirmations'])
    .where('kind', '=', kind)
    .where('version', '=', version)
    .where('released_at', 'is not', null)
    .executeTakeFirst();
}

/**
 * What the customer signs for each visit before completion (PO, 17.12.2026): always the work
 * report; the order with price info at every visit, and the assignment when direct settlement is
 * wished, each once a text was released when the technician arrived on site (else at `at`).
 */
export async function requiredDocuments(
  db: Db,
  visitIds: readonly string[],
  at: Date,
): Promise<Map<string, DocumentKind[]>> {
  const required = new Map<string, DocumentKind[]>();
  if (visitIds.length === 0) return required;
  const firstRelease = await db
    .selectFrom('legal_text')
    .select(['kind', ({ fn }) => fn.min('released_at').as('released_at')])
    .where('released_at', 'is not', null)
    .groupBy('kind')
    .execute();
  const releasedBy = (kind: LegalTextKind, moment: Date) => {
    const first = firstRelease.find((row) => row.kind === kind)?.released_at;
    return first !== undefined && first !== null && new Date(first).getTime() <= moment.getTime();
  };
  const visits = await db
    .selectFrom('visit as v')
    .leftJoin('insurance_claim as c', 'c.job_id', 'v.job_id')
    .select(['v.id', 'c.direct_settlement'])
    .where('v.id', 'in', visitIds)
    .execute();
  const progress = await loadProgress(db, [...visitIds]);
  for (const visit of visits) {
    const arrived = progress.get(visit.id)?.onSite?.at;
    const moment = arrived ? new Date(arrived) : at;
    const kinds: DocumentKind[] = ['work_report'];
    if (releasedBy('order', moment)) kinds.push('order');
    if (visit.direct_settlement && releasedBy('assignment', moment)) kinds.push('assignment');
    required.set(visit.id, kinds);
  }
  return required;
}

export function registerLegalTextRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: LegalTextList }>(
    '/legal-texts',
    { config: { roles: ['admin'] } },
    async (_request, reply) => {
      const rows = await selectTexts(db).orderBy('t.kind').orderBy('t.version', 'desc').execute();
      const current = await currentTexts(db);
      return reply.send({
        items: rows.map((row) =>
          textOf(
            row,
            current.some((text) => text.kind === row.kind && text.version === row.version),
          ),
        ),
      });
    },
  );

  app.post<{ Reply: LegalText | Problem }>(
    '/legal-texts/:kind',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(kindParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(textInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const version = await db.transaction().execute(async (trx) => {
        // One new version at a time per kind.
        await trx
          .selectFrom('app_user')
          .select('id')
          .where('id', '=', user.id)
          .forUpdate()
          .execute();
        const latest = await trx
          .selectFrom('legal_text')
          .select(({ fn }) => fn.max('version').as('version'))
          .where('kind', '=', params.kind)
          .executeTakeFirst();
        const version = (latest?.version ?? 0) + 1;
        await trx
          .insertInto('legal_text')
          .values({
            kind: params.kind,
            version,
            title: input.title,
            body: input.body,
            confirmations: JSON.stringify(input.confirmations),
            created_at: clock(),
            created_by: user.id,
          })
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'legal_text.created',
          entityType: 'legal_text',
          entityId: `${params.kind}:${version}`,
          changes: { kind: params.kind, version, ...input },
        });
        return version;
      });
      const row = await selectTexts(db)
        .where('t.kind', '=', params.kind)
        .where('t.version', '=', version)
        .executeTakeFirstOrThrow();
      return reply.code(201).send(textOf(row, false));
    },
  );

  app.post<{ Reply: LegalText | Problem }>(
    '/legal-texts/:kind/:version/release',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(versionParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const result = await db.transaction().execute(async (trx) => {
        const text = await trx
          .selectFrom('legal_text')
          .select(['released_at'])
          .where('kind', '=', params.kind)
          .where('version', '=', params.version)
          .forUpdate()
          .executeTakeFirst();
        if (!text) return 'not-found' as const;
        if (text.released_at) return 'released' as const;
        await trx
          .updateTable('legal_text')
          .set({ released_at: clock(), released_by: user.id })
          .where('kind', '=', params.kind)
          .where('version', '=', params.version)
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'legal_text.released',
          entityType: 'legal_text',
          entityId: `${params.kind}:${params.version}`,
          changes: { kind: params.kind, version: params.version },
        });
        return 'ok' as const;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Text nicht gefunden');
      if (result === 'released') {
        return sendProblem(reply, 409, 'Schon freigegeben', 'Diese Fassung ist schon freigegeben.');
      }
      const row = await selectTexts(db)
        .where('t.kind', '=', params.kind)
        .where('t.version', '=', params.version)
        .executeTakeFirstOrThrow();
      const current = await currentTexts(db);
      return reply.send(
        textOf(
          row,
          current.some((text) => text.kind === row.kind && text.version === row.version),
        ),
      );
    },
  );
}
