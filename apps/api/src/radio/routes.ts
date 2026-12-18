import { createHash, randomBytes } from 'node:crypto';
import type { components } from '@kanalcrm/contracts';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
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
type RadioDevice = components['schemas']['RadioDevice'];

/** Channels of the radio; first only „Zentrale“ (PO, 18.12.2026). */
export const RADIO_CHANNELS = { central: 'Zentrale' } as const;
type ChannelId = keyof typeof RADIO_CHANNELS;

const channelParams = z.object({ channelId: z.enum(['central'], 'Unbekannter Funkkanal.') });
const PUSH_TOKEN = /^[0-9a-f]{32,256}$/;
const listenerInput = z
  .object({ pushToken: z.string().regex(PUSH_TOKEN, 'Bitte einen Push-Token angeben.') })
  .strict();
const deviceInput = z
  .object({ deviceKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Unbekannter Schlüssel.') })
  .strict();
const digest = (key: string) => createHash('sha256').update(key).digest('hex');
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

  const unavailable = (reply: FastifyReply) =>
    sendProblem(reply, 503, 'Kein Funk', 'Der Medienserver für den Funk ist nicht eingerichtet.');

  /** Access for one person; the name is what the others see while they speak. */
  async function accessFor(userId: string, channelId: ChannelId, radio: RadioServer) {
    const account = await db
      .selectFrom('app_user')
      .select(['id', 'name', 'username'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    const { token, expiresAt } = await radioToken(radio, {
      channelId,
      userId,
      name: technicianRef(account).displayName,
      now: clock(),
    });
    return { token, url: radio.url, expiresAt: expiresAt.toISOString() };
  }

  /** Wakes everyone else with the radio on; the speaker's own devices stay quiet. */
  async function wakeOthers(
    userId: string,
    channelId: ChannelId,
    log: FastifyBaseLogger,
  ): Promise<RadioWakeResult> {
    if (!push) return { woken: 0 };
    const speaker = await db
      .selectFrom('app_user')
      .select(['id', 'name', 'username'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    const tokens = (
      await db
        .selectFrom('radio_listener')
        .select('push_token')
        .where('channel_id', '=', channelId)
        .where('user_id', '<>', userId)
        .execute()
    ).map((row) => row.push_token);
    try {
      // Only the speaker's name: no data of customers or jobs (rule 12).
      const { sent, gone } = await push.send(tokens, {
        aps: {},
        channel: channelId,
        activeSpeaker: technicianRef(speaker).displayName,
      });
      if (gone.length > 0) {
        await db.deleteFrom('radio_listener').where('push_token', 'in', gone).execute();
      }
      log.info({ devices: tokens.length, sent, gone: gone.length }, 'radio woken');
      return { woken: sent };
    } catch (error) {
      log.warn({ error: { name: (error as Error).name } }, 'radio not woken');
      return { woken: 0 };
    }
  }

  /** The device of a key, if its person is still a technician (ADR 0028). */
  async function deviceOf(key: string) {
    const row = await db
      .selectFrom('radio_listener as l')
      .innerJoin('app_user as u', 'u.id', 'l.user_id')
      .select(['l.user_id', 'l.channel_id', 'u.roles'])
      .where('l.key_sha256', '=', digest(key))
      .executeTakeFirst();
    if (!row || !row.roles.includes('technician')) return undefined;
    return { userId: row.user_id, channelId: row.channel_id as ChannelId };
  }

  const unknownDevice = (reply: FastifyReply) =>
    sendProblem(
      reply,
      404,
      'Gerät unbekannt',
      'Der Funk ist auf diesem Gerät nicht eingeschaltet.',
    );

  app.post('/radio/device/leave', { config: { public: true } }, async (request, reply) => {
    const input = parseOrReject(deviceInput, request.body, reply);
    if (!input) return reply;
    await db
      .deleteFrom('radio_listener')
      .where('key_sha256', '=', digest(input.deviceKey))
      .execute();
    return reply.code(204).send();
  });

  app.post<{ Reply: RadioToken | Problem }>(
    '/radio/channels/:channelId/token',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const params = parseOrReject(channelParams, request.params, reply);
      if (!params) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      if (!server) return unavailable(reply);
      return reply.code(201).send(await accessFor(user.id, params.channelId, server));
    },
  );

  // A locked iPhone has no sign-in at hand; its device key stands in, for the radio only.
  app.post<{ Reply: RadioToken | Problem }>(
    '/radio/device/token',
    { config: { public: true } },
    async (request, reply) => {
      const input = parseOrReject(deviceInput, request.body, reply);
      if (!input) return reply;
      if (!server) return unavailable(reply);
      const device = await deviceOf(input.deviceKey);
      if (!device) return unknownDevice(reply);
      return reply.code(201).send(await accessFor(device.userId, device.channelId, server));
    },
  );

  app.post<{ Reply: RadioWakeResult | Problem }>(
    '/radio/device/wake',
    { config: { public: true } },
    async (request, reply) => {
      const input = parseOrReject(deviceInput, request.body, reply);
      if (!input) return reply;
      if (!server) return unavailable(reply);
      const device = await deviceOf(input.deviceKey);
      if (!device) return unknownDevice(reply);
      return wakeOthers(device.userId, device.channelId, request.log);
    },
  );

  app.post<{ Reply: RadioDevice | Problem }>(
    '/radio/channels/:channelId/listeners',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(channelParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(listenerInput, request.body, reply);
      if (!input) return reply;
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      // A token belongs to one device; if it moved to another person, it is theirs now. Each
      // joining gives a new key; the old one stops working.
      const deviceKey = randomBytes(32).toString('base64url');
      await db
        .insertInto('radio_listener')
        .values({
          push_token: input.pushToken,
          user_id: user.id,
          channel_id: params.channelId,
          joined_at: clock(),
          key_sha256: digest(deviceKey),
        })
        .onConflict((oc) =>
          oc.column('push_token').doUpdateSet({
            user_id: user.id,
            channel_id: params.channelId,
            key_sha256: digest(deviceKey),
          }),
        )
        .execute();
      return reply.code(201).send({ deviceKey });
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
      if (!server) return unavailable(reply);
      return wakeOthers(user.id, params.channelId, request.log);
    },
  );
}
