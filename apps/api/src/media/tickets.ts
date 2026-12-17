import { createHash, randomBytes } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';

type Db = Kysely<Database> | Transaction<Database>;
export type TicketPurpose = 'upload' | 'view';

/**
 * How long a ticket holds (ADR 0025): an upload waits for WLAN, perhaps over a weekend; watching
 * a video in the browser takes an afternoon at most.
 */
export const TICKET_LIFETIME_MS: Record<TicketPurpose, number> = {
  upload: 7 * 24 * 60 * 60_000,
  view: 4 * 60 * 60_000,
};

/** 32 random bytes, base64url: 43 characters. */
export const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const digest = (ticket: string) => createHash('sha256').update(ticket).digest('hex');

/** A new ticket for one medium; only its SHA-256 is kept, so the database cannot give it away. */
export async function createTicket(
  db: Db,
  input: { mediaId: string; purpose: TicketPurpose; userId: string; now: Date },
): Promise<{ ticket: string; expiresAt: Date }> {
  const ticket = randomBytes(32).toString('base64url');
  const expiresAt = new Date(input.now.getTime() + TICKET_LIFETIME_MS[input.purpose]);
  // Expired tickets are of no use; they go when new ones come.
  await db.deleteFrom('media_ticket').where('expires_at', '<', input.now).execute();
  await db
    .insertInto('media_ticket')
    .values({
      token_sha256: digest(ticket),
      media_id: input.mediaId,
      purpose: input.purpose,
      created_by: input.userId,
      created_at: input.now,
      expires_at: expiresAt,
    })
    .execute();
  return { ticket, expiresAt };
}

/** The medium a valid ticket is for, with the subject of whoever asked for it. */
export async function findTicket(
  db: Db,
  ticket: string,
  purpose: TicketPurpose,
  now: Date,
): Promise<{ mediaId: string; subject: string } | undefined> {
  if (!TICKET_PATTERN.test(ticket)) return undefined;
  const row = await db
    .selectFrom('media_ticket as t')
    .innerJoin('app_user as u', 'u.id', 't.created_by')
    .select(['t.media_id', 'u.subject'])
    .where('t.token_sha256', '=', digest(ticket))
    .where('t.purpose', '=', purpose)
    .where('t.expires_at', '>', now)
    .executeTakeFirst();
  return row ? { mediaId: row.media_id, subject: row.subject } : undefined;
}

/** Ticket paths in logs: the ticket opens a file, so it never lands in a log. */
export const hideTickets = (url: string) =>
  url.replace(/\/media-tickets\/[^/?#]+/g, '/media-tickets/[entfernt]');
