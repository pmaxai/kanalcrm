import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Kysely } from 'kysely';
import { SYSTEM_ACTOR, writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import type { WorkerLog } from '../mail/worker.js';
import { sharePage, type ShareContent } from './page.js';
import { pageKey, videoKey } from './bucket.js';
import type { ShareStorage } from './storage.js';

/** After this many failed rounds a link counts as failed; the office sees it and makes a new one. */
export const MAX_SHARE_ATTEMPTS = 5;

/**
 * Keeps the object storage in step with the links (ADR 0026): copies the videos and the page of
 * new links, then lets their mails go; deletes the copies of revoked and expired links. Logs ids
 * and kinds of errors only.
 */
export async function syncVideoShares(
  db: Kysely<Database>,
  storage: ShareStorage,
  log: WorkerLog,
  options: { mediaDir: string; now?: () => Date },
): Promise<void> {
  const now = options.now ?? (() => new Date());
  await prepare(db, storage, log, options.mediaDir, now);
  await expire(db, now());
  await remove(db, storage, log, now);
}

async function prepare(
  db: Kysely<Database>,
  storage: ShareStorage,
  log: WorkerLog,
  mediaDir: string,
  now: () => Date,
) {
  const due = await db
    .selectFrom('video_share')
    .select(['id', 'visit_id', 'token', 'content', 'attempts'])
    .where('status', '=', 'preparing')
    .where('next_attempt_at', '<=', now())
    .orderBy('created_at')
    .limit(10)
    .execute();
  for (const share of due) {
    const content = share.content as ShareContent;
    try {
      for (const video of content.videos) {
        const file = join(mediaDir, video.mediaId);
        const { size } = await stat(file);
        await storage.put(
          videoKey(share.token, video.file),
          createReadStream(file),
          video.contentType,
          size,
        );
      }
      const page = Buffer.from(sharePage(content, share.token), 'utf8');
      // The page last: once it is there, every video it names is there too.
      await storage.put(pageKey(share.token), page, 'text/html; charset=utf-8', page.length);
      await db.transaction().execute(async (trx) => {
        const updated = await trx
          .updateTable('video_share')
          .set({ status: 'ready', ready_at: now(), last_error: null })
          .where('id', '=', share.id)
          .where('status', '=', 'preparing')
          .executeTakeFirst();
        if (updated.numUpdatedRows === 0n) return;
        const visit = await trx
          .selectFrom('visit')
          .select('job_id')
          .where('id', '=', share.visit_id)
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorSubject: SYSTEM_ACTOR,
          action: 'visit.video_share_ready',
          entityType: 'visit',
          entityId: share.visit_id,
          changes: { jobId: visit.job_id, shareId: share.id },
        });
      });
      log.info({ shareId: share.id, videos: content.videos.length }, 'share link ready');
    } catch (error) {
      const { name } = error as Error;
      const code = (error as { code?: unknown }).code;
      const attempts = share.attempts + 1;
      const failed = attempts >= MAX_SHARE_ATTEMPTS;
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('video_share')
          .set({
            attempts,
            status: failed ? 'failed' : 'preparing',
            // A minute, then longer: the object storage may be away for a while.
            next_attempt_at: new Date(now().getTime() + 60_000 * 2 ** (attempts - 1)),
            last_error: [name, code].filter(Boolean).join(' '),
          })
          .where('id', '=', share.id)
          .where('status', '=', 'preparing')
          .execute();
        if (failed) {
          await trx
            .updateTable('outgoing_mail')
            .set({ status: 'failed', last_error: 'Freigabelink nicht angelegt', updated_at: now() })
            .where('video_share_id', '=', share.id)
            .where('status', '=', 'queued')
            .execute();
        }
      });
      log.warn(
        { shareId: share.id, attempt: attempts, error: { name, code } },
        'share link not copied',
      );
    }
  }
}

/** Links past their last day stop; their copies go in the next step. */
async function expire(db: Kysely<Database>, now: Date) {
  const due = await db
    .selectFrom('video_share as s')
    .innerJoin('visit as v', 'v.id', 's.visit_id')
    .select(['s.id', 's.visit_id', 'v.job_id'])
    .where('s.status', 'in', ['preparing', 'ready', 'failed'])
    .where('s.expires_at', '<=', now)
    .execute();
  for (const share of due) {
    await db.transaction().execute(async (trx) => {
      const updated = await trx
        .updateTable('video_share')
        .set({ status: 'expired' })
        .where('id', '=', share.id)
        .where('status', 'in', ['preparing', 'ready', 'failed'])
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) return;
      await trx
        .updateTable('outgoing_mail')
        .set({ status: 'expired', locked_until: null, updated_at: now })
        .where('video_share_id', '=', share.id)
        .where('status', '=', 'queued')
        .execute();
      await writeAudit(trx, {
        actorSubject: SYSTEM_ACTOR,
        action: 'visit.video_share_expired',
        entityType: 'visit',
        entityId: share.visit_id,
        changes: { jobId: share.job_id, shareId: share.id },
      });
    });
  }
}

/** Deletes the copies of revoked, expired and failed links; the page first, so the link ends. */
async function remove(
  db: Kysely<Database>,
  storage: ShareStorage,
  log: WorkerLog,
  now: () => Date,
) {
  const due = await db
    .selectFrom('video_share as s')
    .innerJoin('visit as v', 'v.id', 's.visit_id')
    .select(['s.id', 's.visit_id', 's.token', 's.content', 'v.job_id'])
    .where('s.status', 'in', ['revoked', 'expired', 'failed'])
    .where('s.removed_at', 'is', null)
    .limit(20)
    .execute();
  for (const share of due) {
    const content = share.content as ShareContent;
    try {
      await storage.remove([
        pageKey(share.token),
        ...content.videos.map((video) => videoKey(share.token, video.file)),
      ]);
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('video_share')
          .set({ removed_at: now() })
          .where('id', '=', share.id)
          .execute();
        await writeAudit(trx, {
          actorSubject: SYSTEM_ACTOR,
          action: 'visit.video_share_removed',
          entityType: 'visit',
          entityId: share.visit_id,
          changes: { jobId: share.job_id, shareId: share.id },
        });
      });
      log.info({ shareId: share.id }, 'share link removed');
    } catch (error) {
      const { name } = error as Error;
      const code = (error as { code?: unknown }).code;
      log.warn({ shareId: share.id, error: { name, code } }, 'share link not removed');
    }
  }
}
