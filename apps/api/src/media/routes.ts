import { updateDamageReport } from '../damage-reports/versions.js';
import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { technicianRef } from '../technicians.js';
import { parseOrReject } from '../validation.js';
import { keepPreview } from './preview.js';
import { readOriginal, sha256, storeOriginal } from './store.js';

type MediaAsset = components['schemas']['MediaAsset'];
type MediaList = components['schemas']['MediaList'];
type Db = Kysely<Database> | Transaction<Database>;
interface User {
  id: string;
  subject: string;
  roles: string[];
}

/** Largest original the API takes: 30 MB, more than a photo of the iPhone camera. */
export const MAX_MEDIA_BYTES = 30 * 1024 * 1024;
const OFFICE = ['dispatcher', 'accounting', 'management'];

const mediaInput = z
  .object({
    id: z.uuid('Bitte eine Kennung angeben.'),
    kind: z.literal('photo', 'Nur Fotos.'),
    phase: z.enum(['before', 'after'], 'Bitte vorher oder nachher wählen.'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Bitte die Prüfsumme (SHA-256) angeben.'),
    contentType: z.literal('image/jpeg', 'Nur JPEG.'),
    sizeBytes: z
      .number()
      .int()
      .min(1, 'Die Datei ist leer.')
      .max(MAX_MEDIA_BYTES, 'Höchstens 30 MB.'),
    capturedAt: z.iso
      .datetime({ offset: true, error: 'Bitte den Aufnahmezeitpunkt angeben.' })
      .transform((value) => new Date(value)),
    device: requiredText(100),
  })
  .strict();
const removal = z.object({ reason: requiredText(500) }).strict();
const visitParams = z.object({ visitId: z.uuid() });
const mediaParams = z.object({ mediaId: z.uuid() });

function selectMedia(db: Db) {
  return db
    .selectFrom('media_asset as m')
    .innerJoin('app_user as u', 'u.id', 'm.captured_by')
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
      'u.id as user_id',
      'u.name as user_name',
      'u.username as user_username',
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
  });
}

/** Photos of the given visits that are not removed, by visit id, in the order taken. */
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
async function visitFor(db: Db, visitId: string, user: User) {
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

function rejectAccess(reply: FastifyReply, result: 'not-found' | 'forbidden', what = 'Einsatz') {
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
          'Unter dieser Kennung ist schon ein anderes Foto angemeldet.',
        );
      }
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Einsatz abgesagt',
          'Für einen abgesagten Einsatz oder stornierten Auftrag gibt es keine Fotos.',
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
      // Before the report gets its new version, so its PDF finds the preview.
      await keepPreview(mediaDir, row.id, body).catch((error: Error) => {
        request.log.warn({ mediaId: row.id, error: error.name }, 'preview not kept');
      });
      await db.transaction().execute(async (trx) => {
        const updated = await trx
          .updateTable('media_asset')
          .set({ received_at: clock() })
          .where('id', '=', row.id)
          .where('received_at', 'is', null)
          .executeTakeFirst();
        if (updated.numUpdatedRows === 0n) return;
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'media.uploaded',
          entityType: 'visit',
          entityId: visit.id,
          changes: { jobId: visit.job_id, mediaId: row.id, phase: row.phase, sha256: row.sha256 },
        });
        await updateDamageReport(trx, visit.id, {
          reason: 'changed',
          actor: user.subject,
          now: clock(),
        });
      });
      const stored = await selectMedia(db).where('m.id', '=', row.id).executeTakeFirstOrThrow();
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
      const data =
        mediaDir && found.row.received_at ? await readOriginal(mediaDir, found.row.id) : undefined;
      if (!data) return sendProblem(reply, 404, 'Foto nicht gefunden', 'Die Datei fehlt noch.');
      return reply
        .header('content-type', found.row.content_type)
        .header('cache-control', 'private, max-age=86400, immutable')
        .send(data);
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
