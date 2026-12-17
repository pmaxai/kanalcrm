import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { join } from 'node:path';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { rejectAccess, visitFor } from '../media/routes.js';
import { readOriginal, sha256, storeOriginal } from '../media/store.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { technicianRef } from '../technicians.js';
import { parseOrReject } from '../validation.js';
import { releasedText, requiredDocuments } from '../legal-texts/routes.js';
import { loadProgress } from '../visits/progress-state.js';

type SignedDocument = components['schemas']['SignedDocument'];
type SignedDocumentList = components['schemas']['SignedDocumentList'];
type Signatures = components['schemas']['SignedDocumentSignatures'];
type Db = Kysely<Database> | Transaction<Database>;

/** Largest signed PDF the API takes: 10 MB; a work report has a few hundred KB. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** How far the clock of a phone may run ahead when it signs. */
const ALLOWED_CLOCK_SKEW_MS = 10 * 60_000;

/** Signed PDFs live in the media volume, apart from the photos. */
export const documentsDir = (mediaDir: string) => join(mediaDir, 'documents');

const visitParams = z.object({ visitId: z.uuid() });
const documentParams = z.object({ documentId: z.uuid() });
const instant = (message: string) =>
  z.iso.datetime({ offset: true, error: message }).transform((value) => new Date(value));
const signature = z
  .object({
    name: requiredText(100),
    signedAt: instant('Bitte den Zeitpunkt der Unterschrift angeben.'),
  })
  .strict();
const documentInput = z
  .object({
    id: z.uuid('Bitte eine Kennung angeben.'),
    kind: z.enum(['work_report', 'order', 'assignment'], 'Unbekannte Art des Dokuments.'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Bitte die Prüfsumme (SHA-256) angeben.'),
    sizeBytes: z.number().int().min(1).max(MAX_DOCUMENT_BYTES, 'Höchstens 10 MB.'),
    createdAt: instant('Bitte angeben, wann das PDF entstand.'),
    signatures: z
      .object({
        technician: signature,
        customer: signature.optional(),
        customerAbsentReason: requiredText(500).optional(),
      })
      .strict()
      .refine(
        (value) => (value.customer === undefined) !== (value.customerAbsentReason === undefined),
        {
          message: 'Entweder unterschreibt der Kunde, oder es braucht einen Grund.',
          path: ['customerAbsentReason'],
        },
      ),
    grossTotalCents: z.number().int().optional(),
    legalTextVersion: z.number().int().min(1).optional(),
    confirmations: z.array(requiredText(500)).max(10).optional(),
  })
  .strict()
  .refine((value) => (value.kind === 'work_report') === (value.legalTextVersion === undefined), {
    message:
      'Auftrag und Abtretungserklärung nennen die Fassung des Textes, der Arbeitsbericht nicht.',
    path: ['legalTextVersion'],
  });
type DocumentInput = z.infer<typeof documentInput>;

/** How the documents are called in mails, files and messages. */
export const DOCUMENT_LABELS = {
  work_report: 'Arbeitsbericht',
  order: 'Auftrag',
  assignment: 'Abtretungserklärung',
} as const;
const FILE_NAMES = {
  work_report: 'Arbeitsbericht',
  order: 'Auftrag',
  assignment: 'Abtretungserklaerung',
} as const;
type Kind = keyof typeof DOCUMENT_LABELS;

/** As stored and in the API: times as ISO strings. */
function storedSignatures(input: DocumentInput['signatures']): Signatures {
  const at = (value: { name: string; signedAt: Date }) => ({
    name: value.name,
    signedAt: value.signedAt.toISOString(),
  });
  return present({
    technician: at(input.technician),
    customer: input.customer && at(input.customer),
    customerAbsentReason: input.customerAbsentReason,
  }) as Signatures;
}

function selectDocuments(db: Db) {
  return db
    .selectFrom('signed_document as d')
    .innerJoin('app_user as u', 'u.id', 'd.created_by')
    .select([
      'd.id',
      'd.visit_id',
      'd.kind',
      'd.version',
      'd.sha256',
      'd.size_bytes',
      'd.signatures',
      'd.gross_total_cents',
      'd.legal_text_version',
      'd.confirmations',
      'd.created_at',
      'd.received_at',
      'u.id as user_id',
      'u.name as user_name',
      'u.username as user_username',
    ]);
}
type DocumentRow = Awaited<
  ReturnType<ReturnType<typeof selectDocuments>['executeTakeFirstOrThrow']>
>;

function documentOf(row: DocumentRow, replaced = false): SignedDocument {
  return present({
    id: row.id,
    visitId: row.visit_id,
    kind: row.kind as SignedDocument['kind'],
    version: row.version,
    sha256: row.sha256,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at.toISOString(),
    createdBy: technicianRef({ id: row.user_id, name: row.user_name, username: row.user_username }),
    signatures: row.signatures as Signatures,
    grossTotalCents: row.gross_total_cents ?? undefined,
    legalTextVersion: row.legal_text_version ?? undefined,
    confirmations: row.kind === 'work_report' ? undefined : (row.confirmations as string[]),
    uploaded: row.received_at !== null,
    receivedAt: row.received_at?.toISOString(),
    replaced: replaced || undefined,
  }) as SignedDocument;
}

/**
 * What is still missing for completion: each required kind needs a signed document in the CRM
 * (PO decisions of 17.12.2026). `at` is the time of the completion on the phone.
 */
export async function missingDocuments(db: Db, visitId: string, at: Date): Promise<Kind[]> {
  const required = (await requiredDocuments(db, [visitId], at)).get(visitId) ?? ['work_report'];
  const present = await db
    .selectFrom('signed_document')
    .select('kind')
    .distinct()
    .where('visit_id', '=', visitId)
    .where('received_at', 'is not', null)
    .execute();
  return required.filter((kind) => !present.some((row) => row.kind === kind));
}

/** The latest signed documents in the CRM of each visit, one per kind, for the invoice mail. */
export async function latestSignedDocuments(
  db: Db,
  visitIds: readonly string[],
): Promise<string[]> {
  if (visitIds.length === 0) return [];
  const rows = await db
    .selectFrom('signed_document')
    .select(['id', 'visit_id', 'kind', 'version'])
    .where('visit_id', 'in', visitIds)
    .where('received_at', 'is not', null)
    .orderBy('version', 'desc')
    .execute();
  const kinds: Kind[] = ['order', 'assignment', 'work_report'];
  return visitIds.flatMap((visitId) =>
    kinds.flatMap(
      (kind) => rows.find((row) => row.visit_id === visitId && row.kind === kind)?.id ?? [],
    ),
  );
}

/** A signed PDF for a mail, with its file name; checked against its checksum. */
export async function signedPdf(
  db: Db,
  mediaDir: string | undefined,
  id: string,
): Promise<{ name: string; content: Buffer }> {
  const row = await db
    .selectFrom('signed_document as d')
    .innerJoin('visit as v', 'v.id', 'd.visit_id')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .select(['d.id', 'd.kind', 'd.sha256', 'd.created_at', 'j.number'])
    .where('d.id', '=', id)
    .executeTakeFirstOrThrow();
  const content = mediaDir && (await readOriginal(documentsDir(mediaDir), row.id));
  if (!content || sha256(content) !== row.sha256) throw new Error('signed document unreadable');
  const day = new Intl.DateTimeFormat('de-AT', {
    timeZone: 'Europe/Vienna',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(row.created_at);
  return { name: `${FILE_NAMES[row.kind as Kind]}-${row.number}-${day}.pdf`, content };
}

export function registerSignedDocumentRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mediaDir: string | undefined },
): void {
  const { db, clock, mediaDir } = deps;

  /** The document with its visit, for the crew only. */
  async function documentFor(
    db: Db,
    documentId: string,
    user: { id: string; subject: string; roles: string[] },
  ) {
    const row = await selectDocuments(db).where('d.id', '=', documentId).executeTakeFirst();
    if (!row) return 'not-found' as const;
    const visit = await visitFor(db, row.visit_id, user);
    if (visit === 'not-found' || visit === 'forbidden') return visit;
    return { row, visit };
  }

  app.get<{ Reply: SignedDocumentList | Problem }>(
    '/visits/:visitId/documents',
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
      const rows = await selectDocuments(db)
        .where('d.visit_id', '=', visit.id)
        .orderBy('d.kind')
        .orderBy('d.version', 'desc')
        .execute();
      return reply.send({
        items: rows.map((row) =>
          documentOf(
            row,
            rows.some((other) => other.kind === row.kind && other.version > row.version),
          ),
        ),
      });
    },
  );

  app.post<{ Reply: SignedDocument | Problem }>(
    '/visits/:visitId/documents',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(documentInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (input.createdAt.getTime() > clock().getTime() + ALLOWED_CLOCK_SKEW_MS) {
        return sendProblem(
          reply,
          400,
          'Ungültige Anfrage',
          'Der Zeitpunkt liegt in der Zukunft. Bitte die Uhrzeit am iPhone prüfen.',
        );
      }
      const signatures = storedSignatures(input.signatures);

      const result = await db.transaction().execute(async (trx) => {
        // Only the crew signs, also when the account has office roles too.
        const visit = await visitFor(trx, params.visitId, { ...user, roles: [] });
        if (visit === 'not-found' || visit === 'forbidden') return visit;
        // One version at a time per visit.
        const { planned_start: plannedStart } = await trx
          .selectFrom('visit')
          .select('planned_start')
          .where('id', '=', visit.id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        const existing = await trx
          .selectFrom('signed_document')
          .selectAll()
          .where('id', '=', input.id)
          .executeTakeFirst();
        if (existing) {
          const same =
            existing.visit_id === visit.id &&
            existing.kind === input.kind &&
            existing.sha256 === input.sha256 &&
            existing.size_bytes === input.sizeBytes &&
            existing.created_at.getTime() === input.createdAt.getTime() &&
            existing.created_by === user.id;
          return same ? { status: 200 as const } : ('other' as const);
        }
        if (visit.status !== 'planned' || visit.job_status === 'cancelled') {
          return 'cancelled' as const;
        }
        // Order and assignment show a released text, with exactly its confirmations ticked.
        if (input.legalTextVersion !== undefined) {
          const text = await releasedText(trx, input.kind, input.legalTextVersion);
          if (!text) return 'unknown-text' as const;
          const expected = input.signatures.customer ? (text.confirmations as string[]) : [];
          const ticked = input.confirmations ?? [];
          if (ticked.length !== expected.length || ticked.some((item, i) => item !== expected[i])) {
            return 'confirmations' as const;
          }
        }
        // Signed before completion, by the time on the phone; offline it may arrive later.
        const completed = (await loadProgress(trx, [visit.id])).get(visit.id)?.completed?.at;
        if (completed && input.createdAt.getTime() > new Date(completed).getTime()) {
          return 'completed' as const;
        }
        const latest = await trx
          .selectFrom('signed_document')
          .select(({ fn }) => fn.max('version').as('version'))
          .where('visit_id', '=', visit.id)
          .where('kind', '=', input.kind)
          .executeTakeFirst();
        const version = (latest?.version ?? 0) + 1;
        const confirmations = input.confirmations ?? [];
        await trx
          .insertInto('signed_document')
          .values({
            id: input.id,
            visit_id: visit.id,
            kind: input.kind,
            version,
            sha256: input.sha256,
            size_bytes: input.sizeBytes,
            signatures: JSON.stringify(signatures),
            gross_total_cents: input.grossTotalCents ?? null,
            legal_text_version: input.legalTextVersion ?? null,
            confirmations: JSON.stringify(confirmations),
            created_at: input.createdAt,
            created_by: user.id,
            registered_at: clock(),
          })
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: `visit.${input.kind}_signed`,
          entityType: 'visit',
          entityId: visit.id,
          changes: {
            jobId: visit.job_id,
            plannedStart: plannedStart.toISOString(),
            documentId: input.id,
            kind: input.kind,
            version,
            sha256: input.sha256,
            signatures,
            grossTotalCents: input.grossTotalCents,
            legalTextVersion: input.legalTextVersion,
            confirmations: input.legalTextVersion === undefined ? undefined : confirmations,
          },
        });
        return { status: 201 as const };
      });

      if (result === 'not-found' || result === 'forbidden') return rejectAccess(reply, result);
      if (result === 'other') {
        return sendProblem(
          reply,
          409,
          'Kennung vergeben',
          'Unter dieser Kennung ist schon ein anderes Dokument angemeldet.',
        );
      }
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgesagt',
          'Für einen abgesagten Einsatz oder stornierten Auftrag wird nichts unterschrieben.',
        );
      }
      if (result === 'completed') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgeschlossen',
          'Nach dem Abschluss des Einsatzes lässt sich nichts mehr unterschreiben.',
        );
      }
      if (result === 'unknown-text') {
        return sendProblem(
          reply,
          409,
          'Text nicht freigegeben',
          'Diese Fassung des Textes ist nicht freigegeben. Bitte die Einsätze neu laden.',
        );
      }
      if (result === 'confirmations') {
        return sendProblem(
          reply,
          400,
          'Ungültige Anfrage',
          'Unterschreibt der Kunde, sind genau die Bestätigungen des Textes angekreuzt; sonst keine.',
        );
      }
      const row = await selectDocuments(db).where('d.id', '=', input.id).executeTakeFirstOrThrow();
      return reply.code(result.status).send(documentOf(row));
    },
  );

  app.put<{ Reply: SignedDocument | Problem }>(
    '/documents/:documentId/content',
    { config: { roles: ['technician'] }, bodyLimit: MAX_DOCUMENT_BYTES },
    async (request, reply) => {
      const params = parseOrReject(documentParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (!mediaDir) {
        return sendProblem(
          reply,
          503,
          'Kein Dateispeicher',
          'Der Dateispeicher ist nicht eingerichtet.',
        );
      }
      const body = request.body;
      if (!Buffer.isBuffer(body)) {
        return sendProblem(
          reply,
          400,
          'Ungültige Anfrage',
          'Bitte das PDF als application/pdf senden.',
        );
      }
      const found = await documentFor(db, params.documentId, { ...user, roles: [] });
      if (found === 'not-found' || found === 'forbidden') {
        return rejectAccess(reply, found, 'Dokument');
      }
      const { row, visit } = found;
      if (body.length !== row.size_bytes || sha256(body) !== row.sha256) {
        return sendProblem(
          reply,
          422,
          'Prüfsumme stimmt nicht',
          'Das PDF ist nicht das, das beim Unterschreiben angemeldet wurde. Bitte noch einmal hochladen.',
        );
      }
      if (row.received_at) return reply.send(documentOf(row));

      await storeOriginal(documentsDir(mediaDir), row.id, body);
      await db.transaction().execute(async (trx) => {
        const updated = await trx
          .updateTable('signed_document')
          .set({ received_at: clock() })
          .where('id', '=', row.id)
          .where('received_at', 'is', null)
          .executeTakeFirst();
        if (updated.numUpdatedRows === 0n) return;
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'document.uploaded',
          entityType: 'visit',
          entityId: visit.id,
          changes: { jobId: visit.job_id, documentId: row.id, sha256: row.sha256 },
        });
      });
      const stored = await selectDocuments(db).where('d.id', '=', row.id).executeTakeFirstOrThrow();
      return reply.send(documentOf(stored));
    },
  );

  app.get(
    '/documents/:documentId/content',
    { config: { roles: ['dispatcher', 'accounting', 'management'] } },
    async (request, reply) => {
      const params = parseOrReject(documentParams, request.params, reply);
      if (!params) return reply;
      const row = await selectDocuments(db)
        .where('d.id', '=', params.documentId)
        .executeTakeFirst();
      const content =
        row?.received_at && mediaDir
          ? await readOriginal(documentsDir(mediaDir), row.id)
          : undefined;
      if (!row || !content) return sendProblem(reply, 404, 'Dokument nicht gefunden');
      return reply
        .header('content-type', 'application/pdf')
        .header(
          'content-disposition',
          `inline; filename="${FILE_NAMES[row.kind as Kind]}-${row.version}.pdf"`,
        )
        .header('cache-control', 'no-store')
        .send(content);
    },
  );
}
