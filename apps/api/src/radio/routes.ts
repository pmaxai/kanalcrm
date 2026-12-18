import type { components } from '@kanalcrm/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { technicianRef } from '../technicians.js';
import { parseOrReject } from '../validation.js';
import type { PushToTalkSender } from './apns.js';
import { radioToken, type RadioServer } from './token.js';

type RadioStatus = components['schemas']['RadioStatus'];
type RadioToken = components['schemas']['RadioToken'];
type RadioWakeResult = components['schemas']['RadioWakeResult'];

/** Channels of the radio; first only „Zentrale“ (PO, 18.12.2026). */
export const RADIO_CHANNELS = { central: 'Zentrale' } as const;
type ChannelId = keyof typeof RADIO_CHANNELS;

const channelParams = z.object({ channelId: z.enum(['central'], 'Unbekannter Funkkanal.') });
const PUSH_TOKEN = /^[0-9a-f]{32,256}$/;
const listenerInput = z
  .object({ pushToken: z.string().regex(PUSH_TOKEN, 'Bitte einen Push-Token angeben.') })
  .strict();
const listenerParams = z.object({
  channelId: z.enum(['central'], 'Unbekannter Funkkanal.'),
  pushToken: z.string().regex(PUSH_TOKEN, 'Unbekannter Push-Token.'),
});

/**
 * Funk (ADR 0027): access to the media server, devices switching the radio on and off, and waking
 * them through Apple's Push-to-Talk when someone speaks. Nothing about who spoke when is kept;
 * logs carry counts only.
 */
export function registerRadioRoutes(
  app: FastifyInstance,
  deps: {
    db: Kysely<Database>;
    clock: () => Date;
    server: RadioServer | undefined;
    push: PushToTalkSender | undefined;
  },
): void {
  const { db, clock, server, push } = deps;

  async function listeners(channelId: ChannelId) {
    const rows = await db
      .selectFrom('radio_listener as l')
      .innerJoin('app_user as u', 'u.id', 'l.user_id')
      .select(['u.id', 'u.name', 'u.username', (eb) => eb.fn.countAll<string>().as('devices')])
      .where('l.channel_id', '=', channelId)
      .groupBy(['u.id', 'u.name', 'u.username'])
      .execute();
    return rows
      .map((row) => ({
        user: technicianRef({ id: row.id, name: row.name, username: row.username }),
        devices: Number(row.devices),
      }))
      .sort((a, b) => a.user.displayName.localeCompare(b.user.displayName, 'de'));
  }

  app.get<{ Reply: RadioStatus }>(
    '/radio',
    { config: { roles: ['dispatcher', 'technician'] } },
    async () => ({
      enabled: server !== undefined,
      pushEnabled: push !== undefined,
      ...(server ? { url: server.url } : {}),
      channels: await Promise.all(
        (Object.keys(RADIO_CHANNELS) as ChannelId[]).map(async (id) => ({
          id,
          name: RADIO_CHANNELS[id],
          listeners: await listeners(id),
        })),
      ),
    }),
  );

  app.post<{ Reply: RadioToken | Problem }>(
    '/radio/channels/:channelId/token',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(channelParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (!server) {
        return sendProblem(
          reply,
          503,
          'Kein Funk',
          'Der Medienserver für den Funk ist nicht eingerichtet.',
        );
      }
      const account = await db
        .selectFrom('app_user')
        .select(['id', 'name', 'username'])
        .where('id', '=', user.id)
        .executeTakeFirstOrThrow();
      const { token, expiresAt } = await radioToken(server, {
        channelId: params.channelId,
        userId: user.id,
        name: technicianRef(account).displayName,
        now: clock(),
      });
      return reply.code(201).send({ token, url: server.url, expiresAt: expiresAt.toISOString() });
    },
  );

  app.post(
    '/radio/channels/:channelId/listeners',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(channelParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(listenerInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // A token belongs to one device; if it moved to another person, it is theirs now.
      await db
        .insertInto('radio_listener')
        .values({
          push_token: input.pushToken,
          user_id: user.id,
          channel_id: params.channelId,
          joined_at: clock(),
        })
        .onConflict((oc) =>
          oc.column('push_token').doUpdateSet({ user_id: user.id, channel_id: params.channelId }),
        )
        .execute();
      return reply.code(204).send();
    },
  );

  app.delete(
    '/radio/channels/:channelId/listeners/:pushToken',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(listenerParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      await db
        .deleteFrom('radio_listener')
        .where('push_token', '=', params.pushToken)
        .where('channel_id', '=', params.channelId)
        .where('user_id', '=', user.id)
        .execute();
      return reply.code(204).send();
    },
  );

  app.post<{ Reply: RadioWakeResult | Problem }>(
    '/radio/channels/:channelId/wake',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(channelParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (!server) {
        return sendProblem(
          reply,
          503,
          'Kein Funk',
          'Der Medienserver für den Funk ist nicht eingerichtet.',
        );
      }
      if (!push) return { woken: 0 };
      const speaker = await db
        .selectFrom('app_user')
        .select(['id', 'name', 'username'])
        .where('id', '=', user.id)
        .executeTakeFirstOrThrow();
      // Everyone else with the radio on; the speaker's own devices stay quiet.
      const tokens = (
        await db
          .selectFrom('radio_listener')
          .select('push_token')
          .where('channel_id', '=', params.channelId)
          .where('user_id', '<>', user.id)
          .execute()
      ).map((row) => row.push_token);
      try {
        // Only the speaker's name: no data of customers or jobs (rule 12).
        const { sent, gone } = await push.send(tokens, {
          aps: {},
          channel: params.channelId,
          activeSpeaker: technicianRef(speaker).displayName,
        });
        if (gone.length > 0) {
          await db.deleteFrom('radio_listener').where('push_token', 'in', gone).execute();
        }
        request.log.info({ devices: tokens.length, sent, gone: gone.length }, 'radio woken');
        return { woken: sent };
      } catch (error) {
        request.log.warn({ error: { name: (error as Error).name } }, 'radio not woken');
        return { woken: 0 };
      }
    },
  );
}
