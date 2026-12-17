import { randomBytes } from 'node:crypto';
import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { formatDate } from '../format.js';
import { sellerOf } from '../invoices/issue.js';
import { queueMail } from '../mail/outbox.js';
import { templateFor } from '../mail/template-routes.js';
import { compose, greeting } from '../mail/templates.js';
import { rejectAccess, visitFor } from '../media/routes.js';
import { formatPhone } from '../phone.js';
import { sendProblem, type Problem } from '../problem.js';
import { present } from '../records.js';
import { technicianRef } from '../technicians.js';
import { viennaDate } from '../time.js';
import { parseOrReject } from '../validation.js';
import { loadProgress } from '../visits/progress-state.js';
import type { ShareContent, ShareVideo } from './page.js';
import { shareUrl, type ShareBucket } from './bucket.js';
import { expiryOf, lastDay, VALIDITIES, type Validity } from './validity.js';

type VideoShare = components['schemas']['VideoShare'];
type VideoShareList = components['schemas']['VideoShareList'];
type VideoShareSettings = components['schemas']['VideoShareSettings'];
type Recipient = components['schemas']['VideoShareRecipient'];
type Db = Kysely<Database> | Transaction<Database>;
interface User {
  id: string;
  subject: string;
  roles: string[];
}

/** Disposition and accounting send links like damage reports; technicians only to the customer. */
const SENDERS = ['dispatcher', 'accounting'];
const EXTENSIONS: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

const recipientInput = z
  .object({
    kind: z.enum(
      ['customer', 'insurer', 'other'],
      'Bitte Kunde, Versicherung oder andere Adresse.',
    ),
    email: z.email('Bitte eine gültige E-Mail-Adresse angeben.').max(254).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.kind === 'other') !== (value.email !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'Eine Adresse nur und immer bei „andere Adresse“.',
      });
    }
  });
const shareInput = z
  .object({
    mediaIds: z
      .array(z.uuid())
      .min(1, 'Bitte mindestens ein Video wählen.')
      .max(20, 'Höchstens 20 Videos je Link.'),
    validity: z.enum(VALIDITIES, 'Unbekannte Gültigkeit.').optional(),
    recipient: recipientInput.optional(),
  })
  .strict();
const settingsInput = z
  .object({ defaultValidity: z.enum(VALIDITIES, 'Unbekannte Gültigkeit.') })
  .strict();
const visitParams = z.object({ visitId: z.uuid() });
const shareParams = z.object({ shareId: z.uuid() });

const isSender = (user: User) => user.roles.some((role) => SENDERS.includes(role));

/** The validity chosen in advance, set by the admin. */
export async function defaultValidity(db: Db): Promise<Validity> {
  const row = await db
    .selectFrom('video_share_settings')
    .select('default_validity')
    .executeTakeFirst();
  return (row?.default_validity as Validity | undefined) ?? 'P30D';
}

/** The links of the given visits with their mails; technicians do not see addresses. */
async function loadShares(
  db: Db,
  where: { visitId?: string; shareId?: string },
  showAddresses: boolean,
): Promise<VideoShare[]> {
  let query = db
    .selectFrom('video_share as s')
    .innerJoin('app_user as c', 'c.id', 's.created_by')
    .leftJoin('app_user as r', 'r.id', 's.revoked_by')
    .select([
      's.id',
      's.visit_id',
      's.token',
      's.media_ids',
      's.validity',
      's.expires_at',
      's.status',
      's.created_at',
      's.ready_at',
      's.revoked_at',
      'c.id as creator_id',
      'c.name as creator_name',
      'c.username as creator_username',
      'r.id as revoker_id',
      'r.name as revoker_name',
      'r.username as revoker_username',
    ]);
  if (where.visitId) query = query.where('s.visit_id', '=', where.visitId);
  if (where.shareId) query = query.where('s.id', '=', where.shareId);
  const rows = await query.orderBy('s.created_at', 'desc').orderBy('s.id').execute();
  if (rows.length === 0) return [];
  const mails = await db
    .selectFrom('outgoing_mail')
    .select(['video_share_id', 'recipient', 'status', 'created_at', 'sent_at'])
    .where(
      'video_share_id',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('created_at')
    .orderBy('position')
    .execute();
  return rows.map((row) =>
    present({
      id: row.id,
      visitId: row.visit_id,
      url: row.token,
      mediaIds: row.media_ids,
      validity: row.validity as Validity,
      expiresAt: row.expires_at.toISOString(),
      status: row.status as VideoShare['status'],
      createdAt: row.created_at.toISOString(),
      createdBy: technicianRef({
        id: row.creator_id,
        name: row.creator_name,
        username: row.creator_username,
      }),
      readyAt: row.ready_at?.toISOString(),
      revokedAt: row.revoked_at?.toISOString(),
      revokedBy:
        row.revoker_id && row.revoker_username
          ? technicianRef({
              id: row.revoker_id,
              name: row.revoker_name,
              username: row.revoker_username,
            })
          : undefined,
      mails: mails
        .filter((mail) => mail.video_share_id === row.id)
        .map((mail) =>
          present({
            recipient: showAddresses ? mail.recipient : undefined,
            status: mail.status as VideoShare['mails'][number]['status'],
            createdAt: mail.created_at.toISOString(),
            sentAt: mail.sent_at?.toISOString(),
          }),
        ),
    }),
  );
}

type MailResult = 'queued' | 'no-address' | 'no-insurance' | 'disabled';

/** Queues a mail with the link; it waits until the worker has copied the videos. */
async function queueShareMail(
  trx: Transaction<Database>,
  share: { id: string; visit_id: string; url: string; content: ShareContent; mediaCount: number },
  recipient: Recipient,
  options: { actor: string; now: Date; mail: MailSettings },
): Promise<MailResult> {
  if (!options.mail.sender) return 'disabled';
  const visit = await trx
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('customer as c', 'c.id', 'j.bill_to_id')
    .innerJoin('property as p', 'p.id', 'j.property_id')
    .innerJoin('legal_entity as e', 'e.id', 'j.legal_entity_id')
    .select([
      'j.id as job_id',
      'c.email',
      'c.type',
      'c.salutation',
      'c.title',
      'c.first_name',
      'c.last_name',
      'p.street',
      'p.postal_code',
      'p.city',
      'e.id as entity_id',
    ])
    .where('v.id', '=', share.visit_id)
    .executeTakeFirstOrThrow();

  let address: string | null | undefined;
  let salutation = 'Sehr geehrte Damen und Herren';
  if (recipient.kind === 'insurer') {
    const claim = await trx
      .selectFrom('insurance_claim as k')
      .innerJoin('insurer as i', 'i.id', 'k.insurer_id')
      .select(['i.claims_email'])
      .where('k.job_id', '=', visit.job_id)
      .executeTakeFirst();
    if (!claim) return 'no-insurance';
    address = claim.claims_email;
  } else if (recipient.kind === 'other') {
    address = recipient.email;
  } else {
    address = visit.email;
    salutation = greeting(visit);
  }
  if (!address) return 'no-address';

  const entity = await trx
    .selectFrom('legal_entity')
    .selectAll()
    .where('id', '=', visit.entity_id)
    .executeTakeFirstOrThrow();
  const template = await templateFor(trx, 'video_share');
  const { subject, body } = compose(
    template,
    {
      anrede: salutation,
      auftragsnummer: share.content.jobNumber,
      leistungsdatum: formatDate(share.content.visitDay),
      leistungsort: `${visit.street}, ${visit.postal_code} ${visit.city}`,
      link: share.url,
      gueltig_bis: formatDate(share.content.lastDay),
      videos: share.mediaCount === 1 ? 'ein Video' : `${share.mediaCount} Videos`,
    },
    sellerOf(entity),
  );
  await queueMail(
    trx,
    {
      kind: 'video_share',
      recipient: address,
      subject,
      body,
      jobId: visit.job_id,
      visitId: share.visit_id,
      videoShareId: share.id,
    },
    { entityType: 'visit', entityId: share.visit_id },
    options.actor,
    options.now,
  );
  return 'queued';
}

/** Rolls the transaction back and answers with the reason. */
class MailRefused extends Error {
  constructor(readonly result: Exclude<MailResult, 'queued'>) {
    super(result);
  }
}

function refuseMail(reply: FastifyReply, result: Exclude<MailResult, 'queued'>) {
  const details: Record<typeof result, [string, string]> = {
    'no-address': ['Keine E-Mail-Adresse', 'Beim Empfänger ist keine E-Mail-Adresse hinterlegt.'],
    'no-insurance': ['Kein Versicherungsfall', 'Der Auftrag hat keinen Versicherungsfall.'],
    disabled: ['Kein Mailversand', 'Der Mailversand ist nicht eingerichtet.'],
  };
  const [title, detail] = details[result];
  return sendProblem(reply, 409, title, detail);
}

export function registerVideoShareRoutes(
  app: FastifyInstance,
  deps: {
    db: Kysely<Database>;
    clock: () => Date;
    mail: MailSettings;
    shareBucket: ShareBucket | undefined;
  },
): void {
  const { db, clock, mail, shareBucket } = deps;
  const urlOf = (token: string) => (shareBucket ? shareUrl(shareBucket, token) : '');
  const withUrls = (shares: VideoShare[]) =>
    shares.map((share) => ({ ...share, url: urlOf(share.url) }));

  /** The link with its visit, if the user may see the visit. */
  async function shareFor(trx: Db, shareId: string, user: User) {
    const share = await trx
      .selectFrom('video_share')
      .selectAll()
      .where('id', '=', shareId)
      .executeTakeFirst();
    if (!share) return 'not-found' as const;
    const visit = await visitFor(trx, share.visit_id, user);
    if (visit === 'not-found' || visit === 'forbidden') return visit;
    return { share, visit };
  }

  /** Technicians send only to the customer, also when they hold no office role. */
  const mayMail = (user: User, recipient: Recipient) =>
    isSender(user) || recipient.kind === 'customer';

  app.get<{ Reply: VideoShareList | Problem }>(
    '/visits/:visitId/video-shares',
    { config: { roles: ['dispatcher', 'accounting', 'management', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const visit = await visitFor(db, params.visitId, user);
      if (visit === 'not-found' || visit === 'forbidden') return rejectAccess(reply, visit);
      const office = user.roles.some((role) => role !== 'technician');
      return { items: withUrls(await loadShares(db, { visitId: visit.id }, office)) };
    },
  );

  app.post<{ Reply: VideoShare | Problem }>(
    '/visits/:visitId/video-shares',
    { config: { roles: ['dispatcher', 'accounting', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(visitParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(shareInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (!shareBucket) {
        return sendProblem(
          reply,
          503,
          'Keine Freigabelinks',
          'Der Objektspeicher für Freigabelinks ist nicht eingerichtet.',
        );
      }
      // Technicians only for their own crew; disposition and accounting for every visit.
      const who = isSender(user) ? user : { ...user, roles: [] };
      if (input.recipient && !mayMail(user, input.recipient)) {
        return sendProblem(
          reply,
          403,
          'Keine Berechtigung',
          'Techniker schicken Freigabelinks nur an den Kunden.',
        );
      }
      const now = clock();

      try {
        const created = await db.transaction().execute(async (trx) => {
          const visit = await visitFor(trx, params.visitId, who);
          if (visit === 'not-found' || visit === 'forbidden') return visit;
          const videos = await trx
            .selectFrom('media_asset')
            .selectAll()
            .where('visit_id', '=', visit.id)
            .where('id', 'in', input.mediaIds)
            .where('kind', '=', 'video')
            .where('received_at', 'is not', null)
            .where('removed_at', 'is', null)
            .execute();
          if (videos.length !== new Set(input.mediaIds).size) return 'videos' as const;

          const job = await trx
            .selectFrom('visit as v')
            .innerJoin('job as j', 'j.id', 'v.job_id')
            .innerJoin('legal_entity as e', 'e.id', 'j.legal_entity_id')
            .select(['j.number', 'v.planned_start', 'e.name', 'e.phone', 'e.email'])
            .where('v.id', '=', visit.id)
            .executeTakeFirstOrThrow();
          const arrived = (await loadProgress(trx, [visit.id])).get(visit.id)?.onSite?.at;
          const validity = input.validity ?? (await defaultValidity(trx));
          const ordered = [
            ...videos.filter((video) => video.phase === 'before'),
            ...videos.filter((video) => video.phase === 'after'),
          ];
          const content: ShareContent = {
            seller: present({
              name: job.name,
              phone: job.phone ? formatPhone(job.phone) : undefined,
              email: job.email ?? undefined,
            }),
            jobNumber: job.number,
            visitDay: viennaDate(arrived ? new Date(arrived) : job.planned_start),
            lastDay: lastDay(validity, now),
            videos: ordered.map((video, index): ShareVideo =>
              present({
                mediaId: video.id,
                phase: video.phase as ShareVideo['phase'],
                file: `${index + 1}.${EXTENSIONS[video.content_type] ?? 'mp4'}`,
                contentType: video.content_type,
                sizeBytes: video.size_bytes,
                sha256: video.sha256,
                recordedAt: video.recorded_at?.toISOString(),
                durationSeconds: video.duration_seconds ?? undefined,
              }),
            ),
          };
          const token = randomBytes(32).toString('base64url');
          const expiresAt = expiryOf(validity, now);
          const share = await trx
            .insertInto('video_share')
            .values({
              visit_id: visit.id,
              token,
              media_ids: ordered.map((video) => video.id),
              validity,
              expires_at: expiresAt,
              content: JSON.stringify(content),
              created_by: user.id,
              created_at: now,
              next_attempt_at: now,
            })
            .returning(['id'])
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorSubject: user.subject,
            action: 'visit.video_share_created',
            entityType: 'visit',
            entityId: visit.id,
            changes: {
              jobId: visit.job_id,
              shareId: share.id,
              mediaIds: ordered.map((video) => video.id),
              validity,
              expiresAt: expiresAt.toISOString(),
            },
          });
          if (input.recipient) {
            const result = await queueShareMail(
              trx,
              {
                id: share.id,
                visit_id: visit.id,
                url: urlOf(token),
                content,
                mediaCount: ordered.length,
              },
              input.recipient,
              { actor: user.subject, now, mail },
            );
            if (result !== 'queued') throw new MailRefused(result);
          }
          return share.id;
        });
        if (created === 'not-found' || created === 'forbidden') return rejectAccess(reply, created);
        if (created === 'videos') {
          return sendProblem(
            reply,
            400,
            'Ungültige Anfrage',
            'Nur hochgeladene Videos dieses Einsatzes, die nicht entfernt sind.',
          );
        }
        const [share] = await loadShares(db, { shareId: created }, isSender(user));
        return reply.code(201).send(withUrls([share!])[0]!);
      } catch (error) {
        if (error instanceof MailRefused) return refuseMail(reply, error.result);
        throw error;
      }
    },
  );

  app.post<{ Reply: VideoShare | Problem }>(
    '/video-shares/:shareId/mails',
    { config: { roles: ['dispatcher', 'accounting', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(shareParams, request.params, reply);
      if (!params) return reply;
      const recipient = parseOrReject(recipientInput, request.body, reply);
      if (!recipient) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (!mayMail(user, recipient)) {
        return sendProblem(
          reply,
          403,
          'Keine Berechtigung',
          'Techniker schicken Freigabelinks nur an den Kunden.',
        );
      }
      const who = isSender(user) ? user : { ...user, roles: [] };
      const now = clock();
      try {
        const result = await db.transaction().execute(async (trx) => {
          const found = await shareFor(trx, params.shareId, who);
          if (found === 'not-found' || found === 'forbidden') return found;
          const { share } = found;
          if (
            !['preparing', 'ready'].includes(share.status) ||
            share.expires_at.getTime() <= now.getTime()
          ) {
            return 'gone' as const;
          }
          const sent = await queueShareMail(
            trx,
            {
              id: share.id,
              visit_id: share.visit_id,
              url: urlOf(share.token),
              content: share.content as ShareContent,
              mediaCount: share.media_ids.length,
            },
            recipient,
            { actor: user.subject, now, mail },
          );
          if (sent !== 'queued') throw new MailRefused(sent);
          return share.id;
        });
        if (result === 'not-found') return sendProblem(reply, 404, 'Freigabelink nicht gefunden');
        if (result === 'forbidden') return rejectAccess(reply, result);
        if (result === 'gone') {
          return sendProblem(
            reply,
            409,
            'Link geht nicht mehr',
            'Der Freigabelink ist widerrufen, abgelaufen oder ließ sich nicht anlegen.',
          );
        }
        const [share] = await loadShares(db, { shareId: result }, isSender(user));
        return reply.code(201).send(withUrls([share!])[0]!);
      } catch (error) {
        if (error instanceof MailRefused) return refuseMail(reply, error.result);
        throw error;
      }
    },
  );

  app.post<{ Reply: VideoShare | Problem }>(
    '/video-shares/:shareId/revoke',
    { config: { roles: ['dispatcher', 'accounting', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(shareParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      const who = isSender(user) ? user : { ...user, roles: [] };
      const now = clock();
      const result = await db.transaction().execute(async (trx) => {
        const found = await shareFor(trx, params.shareId, who);
        if (found === 'not-found' || found === 'forbidden') return found;
        const { share, visit } = found;
        const updated = await trx
          .updateTable('video_share')
          .set({ status: 'revoked', revoked_at: now, revoked_by: user.id })
          .where('id', '=', share.id)
          .where('status', 'in', ['preparing', 'ready', 'failed'])
          .executeTakeFirst();
        if (updated.numUpdatedRows === 0n) return share.id;
        // Mails still waiting would carry a dead link.
        await trx
          .updateTable('outgoing_mail')
          .set({ status: 'expired', locked_until: null, updated_at: now })
          .where('video_share_id', '=', share.id)
          .where('status', '=', 'queued')
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'visit.video_share_revoked',
          entityType: 'visit',
          entityId: visit.id,
          changes: { jobId: visit.job_id, shareId: share.id },
        });
        return share.id;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Freigabelink nicht gefunden');
      if (result === 'forbidden') return rejectAccess(reply, result);
      const [share] = await loadShares(db, { shareId: result }, isSender(user));
      return withUrls([share!])[0]!;
    },
  );

  app.get<{ Reply: VideoShareSettings }>(
    '/video-share-settings',
    { config: { roles: ['admin', 'dispatcher', 'accounting', 'management', 'technician'] } },
    async () => ({
      defaultValidity: await defaultValidity(db),
      enabled: shareBucket !== undefined,
    }),
  );

  app.put<{ Reply: VideoShareSettings | Problem }>(
    '/video-share-settings',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const input = parseOrReject(settingsInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      await db.transaction().execute(async (trx) => {
        const before = await defaultValidity(trx);
        await trx
          .updateTable('video_share_settings')
          .set({ default_validity: input.defaultValidity, updated_at: clock() })
          .execute();
        await writeAudit(trx, {
          actorSubject: user.subject,
          action: 'video_share_settings.updated',
          entityType: 'video_share_settings',
          entityId: 'video_share_settings',
          changes: { defaultValidity: { before, after: input.defaultValidity } },
        });
      });
      return { defaultValidity: input.defaultValidity, enabled: shareBucket !== undefined };
    },
  );
}
