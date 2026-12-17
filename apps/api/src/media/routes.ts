import { updateDamageReport } from '../damage-reports/versions.js';
import type { components } from '@kanalcrm/contracts';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { technicianRef } from '../technicians.js';
import { parseOrReject } from '../validation.js';
import { invoicedAt } from '../invoices/settle.js';
import { loadProgress } from '../visits/progress-state.js';
import { keepPreview } from './preview.js';
import { openOriginal, readOriginal, sha256, storeOriginal, storeOriginalFrom } from './store.js';
import { createTicket, findTicket, TICKET_PATTERN } from './tickets.js';

type MediaAsset = components['schemas']['MediaAsset'];
type MediaList = components['schemas']['MediaList'];
type MediaTicket = components['schemas']['MediaTicket'];
type AnnotationShape = components['schemas']['AnnotationShape'];
type Db = Kysely<Database> | Transaction<Database>;
interface User {
  id: string;
  subject: string;
  roles: string[];
}

/** Largest photo the API takes: 30 MB, more than a photo of the iPhone camera. */
export const MAX_MEDIA_BYTES = 30 * 1024 * 1024;
/** Largest video: 2 GB; a video of the sewer camera is mostly below 1 GB (PO, 17.12.2026). */
export const MAX_VIDEO_BYTES = 2_000_000_000;
/** File formats of videos the photo library hands over. */
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime'] as const;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};
/** How far the clock of a phone may run ahead when it sends markings. */
const ALLOWED_CLOCK_SKEW_MS = 10 * 60_000;
const OFFICE = ['dispatcher', 'accounting', 'management'];

const mediaInput = z
  .object({
    id: z.uuid('Bitte eine Kennung angeben.'),
    kind: z.enum(['photo', 'video'], 'Nur Fotos und Videos.'),
    phase: z.enum(['before', 'after'], 'Bitte vorher oder nachher wählen.'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Bitte die Prüfsumme (SHA-256) angeben.'),
    contentType: z.enum(['image/jpeg', ...VIDEO_TYPES], 'Nur JPEG, MP4 oder MOV.'),
    sizeBytes: z
      .number()
      .int()
      .min(1, 'Die Datei ist leer.')
      .max(MAX_VIDEO_BYTES, 'Höchstens 2 GB.'),
    capturedAt: z.iso
      .datetime({ offset: true, error: 'Bitte den Aufnahmezeitpunkt angeben.' })
      .transform((value) => new Date(value)),
    device: requiredText(100),
    source: z.enum(['app_camera', 'sewer_camera'], 'Unbekannte Quelle.').optional(),
    recordedAt: z.iso
      .datetime({ offset: true, error: 'Bitte die Aufnahmezeit als Zeitpunkt angeben.' })
      .transform((value) => new Date(value))
      .optional(),
    durationSeconds: z.number().int().min(0).max(86_400, 'Höchstens 24 Stunden.').optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (value.kind === 'photo') {
      if (value.contentType !== 'image/jpeg') issue('contentType', 'Fotos nur als JPEG.');
      if (value.sizeBytes > MAX_MEDIA_BYTES) issue('sizeBytes', 'Fotos höchstens 30 MB.');
      if (value.source && value.source !== 'app_camera')
        issue('source', 'Fotos kommen aus der App.');
      if (value.recordedAt || value.durationSeconds !== undefined) {
        issue('durationSeconds', 'Aufnahmezeit und Länge nur bei Videos.');
      }
    } else {
      if (value.contentType === 'image/jpeg') issue('contentType', 'Videos nur als MP4 oder MOV.');
      if (value.source && value.source !== 'sewer_camera') {
        issue('source', 'Videos kommen von der Kanalkamera.');
      }
    }
  })
  .transform((value) => ({
    ...value,
    source: value.kind === 'video' ? ('sewer_camera' as const) : ('app_camera' as const),
  }));
const ticketInput = z
  .object({ purpose: z.enum(['upload', 'view'], 'Bitte upload oder view angeben.') })
  .strict();
const ticketParams = z.object({
  ticket: z.string().regex(TICKET_PATTERN, 'Unbekanntes Ticket.'),
});
const downloadQuery = z.object({ download: z.enum(['true', 'false']).optional() }).strict();
const removal = z.object({ reason: requiredText(500) }).strict();
const point = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict();
/** How many points each kind of marking has (ADR 0023). */
const POINTS = { arrow: [2, 2], ellipse: [2, 2], freehand: [2, 2000], text: [1, 1] } as const;
const shape = z
  .object({
    kind: z.enum(['arrow', 'ellipse', 'freehand', 'text'], 'Unbekannte Art der Markierung.'),
    color: z.enum(['red', 'yellow', 'white'], 'Bitte Rot, Gelb oder Weiß.'),
    points: z.array(point).min(1).max(2000),
    text: requiredText(200).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const [min, max] = POINTS[value.kind];
    if (value.points.length < min || value.points.length > max) {
      ctx.addIssue({ code: 'custom', path: ['points'], message: 'Falsche Zahl von Punkten.' });
    }
    if ((value.kind === 'text') !== (value.text !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'Text nur und immer bei Text.' });
    }
  });
const annotationInput = z
  .object({
    shapes: z.array(shape).max(100, 'Höchstens 100 Markierungen je Foto.'),
    editedAt: z.iso
      .datetime({ offset: true, error: 'Bitte den Zeitpunkt der Änderung angeben.' })
      .transform((value) => new Date(value)),
  })
  .strict();
const visitParams = z.object({ visitId: z.uuid() });
const mediaParams = z.object({ mediaId: z.uuid() });

function selectMedia(db: Db) {
  return db
    .selectFrom('media_asset as m')
    .innerJoin('app_user as u', 'u.id', 'm.captured_by')
    .leftJoin('media_annotation as a', 'a.media_id', 'm.id')
    .leftJoin('app_user as e', 'e.id', 'a.edited_by')
    .select([
      'm.id',
      'm.visit_id',
      'm.kind',
      'm.phase',
      'm.sha256',
      'm.content_type',
      'm.size_bytes',
      'm.captured_at',
      'm.device',
      'm.received_at',
      'm.removed_at',
      'm.source',
      'm.recorded_at',
      'm.duration_seconds',
      'u.id as user_id',
      'u.name as user_name',
      'u.username as user_username',
      'a.shapes as annotation_shapes',
      'a.edited_at as annotation_edited_at',
      'e.id as editor_id',
      'e.name as editor_name',
      'e.username as editor_username',
    ]);
}

type MediaRow = Awaited<ReturnType<ReturnType<typeof selectMedia>['execute']>>[number];

function mediaOf(row: MediaRow): MediaAsset {
  return present({
    id: row.id,
    visitId: row.visit_id,
    kind: row.kind as MediaAsset['kind'],
    phase: row.phase as MediaAsset['phase'],
    sha256: row.sha256,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    capturedAt: row.captured_at.toISOString(),
    capturedBy: technicianRef({
      id: row.user_id,
      name: row.user_name,
      username: row.user_username,
    }),
    device: row.device,
    uploaded: row.received_at !== null,
    receivedAt: row.received_at?.toISOString(),
    annotation: annotationOf(row),
    source: row.source as MediaAsset['source'],
    recordedAt: row.recorded_at?.toISOString(),
    durationSeconds: row.duration_seconds ?? undefined,
  });
}

/** „Foto“ or „Video“, for messages. */
const labelOf = (kind: string) => (kind === 'video' ? 'Video' : 'Foto');

/** The markings, if there are any; an empty layer counts as none. */
function annotationOf(row: MediaRow): MediaAsset['annotation'] {
  const shapes = row.annotation_shapes as AnnotationShape[] | null;
  if (!shapes || shapes.length === 0 || !row.annotation_edited_at || !row.editor_id) {
    return undefined;
  }
  return {
    shapes,
    editedAt: row.annotation_edited_at.toISOString(),
    editedBy: technicianRef({
      id: row.editor_id,
      name: row.editor_name,
      username: row.editor_username ?? '',
    }),
  };
}

/** Photos and videos of the given visits that are not removed, by visit id, in the order taken. */
export async function loadMedia(
  db: Db,
  visitIds: readonly string[],
): Promise<Map<string, MediaAsset[]>> {
  const media = new Map<string, MediaAsset[]>();
  if (visitIds.length === 0) return media;
  const rows = await selectMedia(db)
    .where('m.visit_id', 'in', visitIds)
    .where('m.removed_at', 'is', null)
    .orderBy('m.captured_at')
    .orderBy('m.id')
    .execute();
  for (const row of rows) {
    media.set(row.visit_id, [...(media.get(row.visit_id) ?? []), mediaOf(row)]);
  }
  return media;
}

/** The visit, if the user may see it: technicians only their own crew's visits. */
export async function visitFor(db: Db, visitId: string, user: User) {
  const visit = await db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .select(['v.id', 'v.job_id', 'v.status', 'j.status as job_status'])
    .where('v.id', '=', visitId)
    .executeTakeFirst();
  if (!visit) return 'not-found' as const;
  if (!user.roles.some((role) => OFFICE.includes(role))) {
    const member = await db
      .selectFrom('visit_crew')
      .select('user_id')
      .where('visit_id', '=', visitId)
      .where('user_id', '=', user.id)
      .executeTakeFirst();
    if (!member) return 'forbidden' as const;
  }
  return visit;
}

export function rejectAccess(
  reply: FastifyReply,
  result: 'not-found' | 'forbidden',
  what = 'Einsatz',
) {
  return result === 'not-found'
    ? sendProblem(reply, 404, `${what} nicht gefunden`)
    : sendProblem(
        reply,
        403,
        'Keine Berechtigung',
        'Techniker sehen und fotografieren nur Einsätze, zu deren Besetzung sie gehören.',
      );
}

/** Who may change a photo: dispatchers, and technicians of the visit's crew. */
const officeWriter = (user: User) =>
  user.roles.includes('dispatcher') ? user : { ...user, roles: [] };

export function registerMediaRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date; mediaDir: string | undefined },
): void {
  const { db, clock, mediaDir } = deps;

  /** The photo with its visit, if the user may see it. Removed photos count as not found. */
  async function mediaFor(db: Db, mediaId: string, user: User) {
    const row = await selectMedia(db).where('m.id', '=', mediaId).executeTakeFirst();
    if (!row || row.removed_at) return 'not-found' as const;
    const visit = await visitFor(db, row.visit_id, user);
    if (visit === 'not-found' || visit === 'forbidden') return visit;
    return { row, visit };
  }

  /**
   * After the original is stored: the server's timestamp, the audit entry and, for a photo, the
   * preview. Before the report gets its new version, so its PDF finds the preview.
   */
  async function received(
    row: MediaRow,
    visit: { id: string; job_id: string },
    actor: string,
    data: Buffer | undefined,
    log: FastifyBaseLogger,
  ) {
    if (row.kind === 'photo' && data && mediaDir) {
      await keepPreview(mediaDir, row.id, data).catch((error: Error) => {
        log.warn({ mediaId: row.id, error: error.name }, 'preview not kept');
      });
    }
    await db.transaction().execute(async (trx) => {
      const updated = await trx
        .updateTable('media_asset')
        .set({ received_at: clock() })
        .where('id', '=', row.id)
        .where('received_at', 'is', null)
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) return;
      await writeAudit(trx, {
        actorSubject: actor,
        action: 'media.uploaded',
        entityType: 'visit',
        entityId: visit.id,
        changes: {
          jobId: visit.job_id,
          mediaId: row.id,
          kind: row.kind,
          phase: row.phase,
          sha256: row.sha256,
        },
      });
      await updateDamageReport(trx, visit.id, { reason: 'changed', actor, now: clock() });
    });
  }

  app.get<{ Reply: MediaList | Problem }>(
    '/visits/:visitId/media',
    { config: { roles: ['dispatcher', 'accounting', 'management', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const visit = await visitFor(db, params.visitId, user);
      if (visit === 'not-found' || visit === 'forbidden') return rejectAccess(reply, visit);
      return reply.send({ items: (await loadMedia(db, [visit.id])).get(visit.id) ?? [] });
    },
  );

  app.post<{ Reply: MediaAsset | Problem }>(
    '/visits/:visitId/media',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(mediaInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // Only the crew takes photos, also when the account has office roles too.
      const crew = { ...user, roles: [] };

      const result = await db.transaction().execute(async (trx) => {
        const visit = await visitFor(trx, params.visitId, crew);
        if (visit === 'not-found' || visit === 'forbidden') return visit;
        const existing = await trx
          .selectFrom('media_asset')
          .selectAll()
          .where('id', '=', input.id)
          .executeTakeFirst();
        if (existing) {
          const same =
            existing.visit_id === visit.id &&
            existing.kind === input.kind &&
            existing.phase === input.phase &&
            existing.sha256 === input.sha256 &&
            existing.size_bytes === input.sizeBytes &&
            existing.captured_at.getTime() === input.capturedAt.getTime() &&
            existing.captured_by === user.id;
          return same ? { status: 200 as const } : ('other' as const);
        }
        if (visit.status !== 'planned' || visit.job_status === 'cancelled') {
          return 'cancelled' as const;
        }
        // Videos until the invoice (PO, 17.12.2026), by the clock of the phone as with markings.
        if (input.kind === 'video') {
          const invoiced = (await invoicedAt(trx, [visit.id])).get(visit.id);
          if (invoiced && input.capturedAt.getTime() > invoiced.getTime()) {
            return 'invoiced' as const;
          }
        }
        await trx
          .insertInto('media_asset')
          .values({
            id: input.id,
            visit_id: visit.id,
            kind: input.kind,
            phase: input.phase,
            sha256: input.sha256,
            content_type: input.contentType,
            size_bytes: input.sizeBytes,
            captured_at: input.capturedAt,
            captured_by: user.id,
            device: input.device,
            source: input.source,
            recorded_at: input.recordedAt ?? null,
            duration_seconds: input.durationSeconds ?? null,
          })
          .execute();
        return { status: 201 as const };
      });

      if (result === 'not-found' || result === 'forbidden') return rejectAccess(reply, result);
      if (result === 'other') {
        return sendProblem(
          reply,
          409,
          'Kennung vergeben',
          input.kind === 'video'
            ? 'Unter dieser Kennung ist schon ein anderes Video angemeldet.'
            : 'Unter dieser Kennung ist schon ein anderes Foto angemeldet.',
        );
      }
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgesagt',
          input.kind === 'video'
            ? 'Für einen abgesagten Einsatz oder stornierten Auftrag gibt es keine Videos.'
            : 'Für einen abgesagten Einsatz oder stornierten Auftrag gibt es keine Fotos.',
        );
      }
      if (result === 'invoiced') {
        return sendProblem(
          reply,
          409,
          'Schon verrechnet',
          'Der Einsatz ist verrechnet; Videos lassen sich nur bis zur Rechnung übernehmen.',
        );
      }
      const row = await selectMedia(db).where('m.id', '=', input.id).executeTakeFirstOrThrow();
      return reply.code(result.status).send(mediaOf(row));
    },
  );

  app.put<{ Reply: MediaAsset | Problem }>(
    '/media/:mediaId/content',
    { config: { roles: ['technician'] }, bodyLimit: MAX_MEDIA_BYTES },
    async (request, reply) => {
      const params = parseOrReject(mediaParams, request.params, reply);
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
          'Bitte die Datei als application/octet-stream senden.',
        );
      }
      const found = await mediaFor(db, params.mediaId, { ...user, roles: [] });
      if (found === 'not-found' || found === 'forbidden') {
        return rejectAccess(reply, found, 'Foto');
      }
      const { row, visit } = found;
      if (row.kind !== 'photo') {
        return sendProblem(
          reply,
          409,
          'Video mit Ticket',
          'Videos kommen über ein Ticket (POST /media/{mediaId}/tickets).',
        );
      }
      if (body.length !== row.size_bytes || sha256(body) !== row.sha256) {
        return sendProblem(
          reply,
          422,
          'Prüfsumme stimmt nicht',
          'Die Datei ist nicht die, die beim Aufnehmen angemeldet wurde. Bitte noch einmal hochladen.',
        );
      }
      if (row.received_at) return reply.send(mediaOf(row));

      await storeOriginal(mediaDir, row.id, body);
      await received(row, visit, user.subject, body, request.log);
      const stored = await selectMedia(db).where('m.id', '=', row.id).executeTakeFirstOrThrow();
      return reply.send(mediaOf(stored));
    },
  );

  app.put<{ Reply: MediaAsset | Problem }>(
    '/media/:mediaId/annotation',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(mediaParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(annotationInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // A clock far ahead on the phone would lock out every later change.
      if (input.editedAt.getTime() > clock().getTime() + ALLOWED_CLOCK_SKEW_MS) {
        return sendProblem(
          reply,
          400,
          'Ungültige Anfrage',
          'Der Zeitpunkt der Änderung liegt in der Zukunft. Bitte die Uhrzeit am iPhone prüfen.',
        );
      }

      const result = await db.transaction().execute(async (trx) => {
        // Only the crew marks, also when the account has office roles too (PO, 17.12.2026).
        const found = await mediaFor(trx, params.mediaId, { ...user, roles: [] });
        if (found === 'not-found' || found === 'forbidden') return found;
        const { row, visit } = found;
        await trx
          .selectFrom('media_asset')
          .select('id')
          .where('id', '=', row.id)
          .forUpdate()
          .execute();
        if (visit.status !== 'planned' || visit.job_status === 'cancelled') {
          return 'cancelled' as const;
        }
        // Until completion, by the time on the phone: marked offline, it still counts later.
        const completed = (await loadProgress(trx, [visit.id])).get(visit.id)?.completed?.at;
        if (completed && input.editedAt.getTime() > new Date(completed).getTime()) {
          return 'completed' as const;
        }
        const current = await trx
          .selectFrom('media_annotation')
          .selectAll()
          .where('media_id', '=', row.id)
          .executeTakeFirst();
        // An older state than the stored one, e.g. a retry from the outbox: nothing to do.
        if (current && current.edited_at.getTime() >= input.editedAt.getTime()) return 'kept';
        const shapes = JSON.stringify(input.shapes);
        await trx
          .insertInto('media_annotation')
          .values({
            media_id: row.id,
            shapes,
            edited_at: input.editedAt,
            edited_by: user.id,
            updated_at: clock(),
          })
          .onConflict((conflict) =>
            conflict.column('media_id').doUpdateSet({
              shapes,
              edited_at: input.editedAt,
              edited_by: user.id,
              updated_at: clock(),
            }),
          )
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'media.annotated',
          entityType: 'visit',
          entityId: visit.id,
          changes: {
            jobId: visit.job_id,
            mediaId: row.id,
            editedAt: input.editedAt.toISOString(),
            shapes: { before: current?.shapes ?? [], after: input.shapes },
          },
        });
        // Already sent: a new version of the damage report, the office sends it.
        await updateDamageReport(trx, visit.id, {
          reason: 'changed',
          actor: user.subject,
          now: clock(),
        });
        return 'saved';
      });

      if (result === 'not-found' || result === 'forbidden') {
        return rejectAccess(reply, result, 'Foto');
      }
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgesagt',
          'Für einen abgesagten Einsatz oder stornierten Auftrag gibt es keine Markierungen.',
        );
      }
      if (result === 'completed') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgeschlossen',
          'Nach dem Abschluss des Einsatzes lassen sich Markierungen nicht mehr ändern.',
        );
      }
      const stored = await selectMedia(db)
        .where('m.id', '=', params.mediaId)
        .executeTakeFirstOrThrow();
      return reply.send(mediaOf(stored));
    },
  );

  app.get(
    '/media/:mediaId/content',
    { config: { roles: ['dispatcher', 'accounting', 'management', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(mediaParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const found = await mediaFor(db, params.mediaId, user);
      if (found === 'not-found' || found === 'forbidden') {
        return rejectAccess(reply, found, 'Foto');
      }
      const file =
        mediaDir && found.row.received_at ? await openOriginal(mediaDir, found.row.id) : undefined;
      if (!file) {
        return sendProblem(
          reply,
          404,
          `${labelOf(found.row.kind)} nicht gefunden`,
          'Die Datei fehlt noch.',
        );
      }
      return reply
        .header('content-type', found.row.content_type)
        .header('content-length', file.size)
        .header('cache-control', 'private, max-age=86400, immutable')
        .send(file.read());
    },
  );

  app.post<{ Reply: MediaTicket | Problem }>(
    '/media/:mediaId/tickets',
    { config: { roles: ['dispatcher', 'accounting', 'management', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(mediaParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(ticketInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // Uploading is for the crew alone, also when the account has office roles too.
      const who = input.purpose === 'upload' ? { ...user, roles: [] } : user;
      if (input.purpose === 'upload' && !user.roles.includes('technician')) {
        return sendProblem(reply, 403, 'Keine Berechtigung', 'Hochladen nur für Techniker.');
      }
      const found = await mediaFor(db, params.mediaId, who);
      if (found === 'not-found' || found === 'forbidden') {
        return rejectAccess(reply, found, 'Aufnahme');
      }
      const { row } = found;
      if (input.purpose === 'upload' && row.received_at) {
        return sendProblem(reply, 409, 'Schon hochgeladen', 'Das Original liegt schon im CRM.');
      }
      if (input.purpose === 'view' && !row.received_at) {
        return sendProblem(
          reply,
          404,
          `${labelOf(row.kind)} nicht gefunden`,
          'Die Datei fehlt noch.',
        );
      }
      const ticket = await createTicket(db, {
        mediaId: row.id,
        purpose: input.purpose,
        userId: user.id,
        now: clock(),
      });
      return reply.code(201).send({
        ticket: ticket.ticket,
        purpose: input.purpose,
        expiresAt: ticket.expiresAt.toISOString(),
      });
    },
  );

  /** The medium of a valid ticket, if it is not removed. */
  async function mediaOfTicket(ticket: string, purpose: 'upload' | 'view') {
    const found = await findTicket(db, ticket, purpose, clock());
    if (!found) return undefined;
    const row = await selectMedia(db).where('m.id', '=', found.mediaId).executeTakeFirst();
    if (!row || row.removed_at) return undefined;
    return { row, subject: found.subject };
  }

  const unknownTicket = (reply: FastifyReply) =>
    sendProblem(reply, 404, 'Ticket unbekannt', 'Das Ticket ist unbekannt oder abgelaufen.');

  // Background uploads of the iPhone: the ticket stands in for the access token (ADR 0025).
  app.put<{ Reply: MediaAsset | Problem }>(
    '/media-tickets/:ticket/content',
    { config: { public: true } },
    async (request, reply) => {
      const params = parseOrReject(ticketParams, request.params, reply);
      if (!params) return reply;
      if (!mediaDir) {
        return sendProblem(
          reply,
          503,
          'Kein Dateispeicher',
          'Der Dateispeicher ist nicht eingerichtet.',
        );
      }
      const found = await mediaOfTicket(params.ticket, 'upload');
      if (!found) return unknownTicket(reply);
      const { row } = found;
      const contentType = request.headers['content-type']?.split(';')[0]?.trim();
      const body = request.body;
      const source = Buffer.isBuffer(body) ? Readable.from([body]) : body;
      if (contentType !== row.content_type || !(source instanceof Readable)) {
        return sendProblem(
          reply,
          400,
          'Ungültige Anfrage',
          `Bitte die Datei als ${row.content_type} senden.`,
        );
      }
      if (row.received_at) return reply.send(mediaOf(row));
      const announced = Number(request.headers['content-length']);
      if (Number.isFinite(announced) && announced > row.size_bytes) {
        return sendProblem(reply, 413, 'Zu groß', 'Die Datei ist größer als angemeldet.');
      }

      const result = await storeOriginalFrom(mediaDir, row.id, source, {
        sizeBytes: row.size_bytes,
        sha256: row.sha256,
      });
      if (result === 'too-large') {
        return sendProblem(reply, 413, 'Zu groß', 'Die Datei ist größer als angemeldet.');
      }
      if (result === 'mismatch') {
        return sendProblem(
          reply,
          422,
          'Prüfsumme stimmt nicht',
          'Die Datei ist nicht die, die angemeldet wurde. Bitte noch einmal hochladen.',
        );
      }
      const visit = await db
        .selectFrom('visit')
        .select(['id', 'job_id'])
        .where('id', '=', row.visit_id)
        .executeTakeFirstOrThrow();
      const data = row.kind === 'photo' ? await readOriginal(mediaDir, row.id) : undefined;
      await received(row, visit, found.subject, data, request.log);
      const stored = await selectMedia(db).where('m.id', '=', row.id).executeTakeFirstOrThrow();
      return reply.send(mediaOf(stored));
    },
  );

  // Playing in the browser: <video> cannot send the access token, so the ticket does (ADR 0025).
  app.get(
    '/media-tickets/:ticket/content',
    { config: { public: true } },
    async (request, reply) => {
      const params = parseOrReject(ticketParams, request.params, reply);
      if (!params) return reply;
      const query = parseOrReject(downloadQuery, request.query, reply);
      if (!query) return reply;
      const found = await mediaOfTicket(params.ticket, 'view');
      const file =
        found && mediaDir && found.row.received_at
          ? await openOriginal(mediaDir, found.row.id)
          : undefined;
      if (!found || !file) return unknownTicket(reply);
      const { row } = found;
      reply
        .header('content-type', row.content_type)
        .header('accept-ranges', 'bytes')
        .header('cache-control', 'private, max-age=3600');
      if (query.download === 'true') {
        const job = await db
          .selectFrom('visit as v')
          .innerJoin('job as j', 'j.id', 'v.job_id')
          .select('j.number')
          .where('v.id', '=', row.visit_id)
          .executeTakeFirstOrThrow();
        const name = `${job.number}_${labelOf(row.kind)}_${row.id.slice(0, 8)}.${EXTENSIONS[row.content_type] ?? 'bin'}`;
        reply.header(
          'content-disposition',
          `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`,
        );
      }
      const range = parseRange(request.headers.range, file.size);
      if (range === 'invalid') {
        reply.header('content-range', `bytes */${file.size}`);
        return sendProblem(reply, 416, 'Bereich außerhalb der Datei');
      }
      if (range) {
        return reply
          .code(206)
          .header('content-range', `bytes ${range.start}-${range.end}/${file.size}`)
          .header('content-length', range.end - range.start + 1)
          .send(file.read(range));
      }
      return reply.header('content-length', file.size).send(file.read());
    },
  );

  app.post<{ Reply: Problem | null }>(
    '/media/:mediaId/remove',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(mediaParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(removal, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const found = await mediaFor(db, params.mediaId, officeWriter(user));
      if (found === 'not-found' || found === 'forbidden') {
        return rejectAccess(reply, found, 'Foto');
      }
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('media_asset')
          .set({ removed_at: clock(), removed_by: user.id, removal_reason: input.reason })
          .where('id', '=', found.row.id)
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'media.removed',
          entityType: 'visit',
          entityId: found.visit.id,
          changes: {
            jobId: found.visit.job_id,
            mediaId: found.row.id,
            phase: found.row.phase,
            sha256: found.row.sha256,
            reason: input.reason,
          },
        });
        await updateDamageReport(trx, found.visit.id, {
          reason: 'changed',
          actor: user.subject,
          now: clock(),
        });
      });
      return reply.code(204).send(null);
    },
  );
}

/**
 * One range of bytes as browsers ask for it when seeking: `bytes=start-end`, `bytes=start-` or
 * `bytes=-suffix`. No header gives the whole file; several ranges are answered whole too.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'invalid' | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return undefined;
  const [, from, to] = match;
  if (from === '' && to === '') return 'invalid';
  if (from === '') {
    const suffix = Number(to);
    if (suffix === 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(from);
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (start >= size || end < start) return 'invalid';
  return { start, end };
}
