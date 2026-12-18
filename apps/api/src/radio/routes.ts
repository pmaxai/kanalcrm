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
type RadioListener = components['schemas']['RadioListener'];

/** The channel every device registers with; Push-to-Talk knows one channel per iPhone (ADR 0029). */
export const CENTRAL = 'central';
const CENTRAL_NAME = 'Zentrale';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CHANNEL = new RegExp(`^(central|inbox|(team|direct)-${UUID})$`);
const channelId = z.string().regex(CHANNEL, 'Unbekannter Funkkanal.');

const centralParams = z.object({ channelId: z.enum([CENTRAL], 'Unbekannter Funkkanal.') });
const channelParams = z.object({ channelId });
const PUSH_TOKEN = /^[0-9a-f]{32,256}$/;
const listenerInput = z
  .object({ pushToken: z.string().regex(PUSH_TOKEN, 'Bitte einen Push-Token angeben.') })
  .strict();
const DEVICE_KEY = /^[A-Za-z0-9_-]{43}$/;
const deviceInput = z
  .object({ deviceKey: z.string().regex(DEVICE_KEY, 'Unbekannter Schlüssel.') })
  .strict();
const deviceChannelInput = z
  .object({
    deviceKey: z.string().regex(DEVICE_KEY, 'Unbekannter Schlüssel.'),
    channel: channelId.optional(),
  })
  .strict();
const digest = (key: string) => createHash('sha256').update(key).digest('hex');
const listenerParams = z.object({
  channelId: z.enum([CENTRAL], 'Unbekannter Funkkanal.'),
  pushToken: z.string().regex(PUSH_TOKEN, 'Unbekannter Push-Token.'),
});

/** Someone using the radio: signed in, or a locked iPhone with its device key. */
interface Caller {
  id: string;
  roles: readonly string[];
}

/** A channel as one caller may use it (ADR 0029). */
interface Access {
  /** Room on the media server */
  room: string;
  canSubscribe: boolean;
  canPublish: boolean;
  /** Devices to wake when the caller speaks; none for one's own inbox. */
  wake?: {
    /** Users whose iPhones are woken; `undefined` means everyone with the radio on. */
    users?: string[];
    /** Channel and its name as the woken person sees them */
    channel: string;
    channelName: string;
  };
}

type Refusal = { status: 400 | 403 | 404; title: string; detail: string };

const isRadioUser = (roles: readonly string[]) =>
  roles.includes('technician') || roles.includes('dispatcher');

/**
 * Funk (ADR 0027, 0029): access to the channels of the media server, devices switching the radio
 * on and off, and waking them through Apple's Push-to-Talk when someone speaks. Nothing about who
 * spoke when is kept; logs carry counts only.
 *
 * Channels: `central` for everyone; `team-<id>` for the members of a team template and the
 * dispatchers; `direct-<userId>` speaks into that person's inbox without hearing it; `inbox` hears
 * one's own inbox without speaking. So a one-to-one talk reaches only the person spoken to.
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

  /** Devices with the radio on, by user. */
  async function devicesByUser(): Promise<Map<string, number>> {
    const rows = await db
      .selectFrom('radio_listener')
      .select(['user_id', (eb) => eb.fn.countAll<string>().as('devices')])
      .where('channel_id', '=', CENTRAL)
      .groupBy('user_id')
      .execute();
    return new Map(rows.map((row) => [row.user_id, Number(row.devices)]));
  }

  const byName = (a: RadioListener, b: RadioListener) =>
    a.user.displayName.localeCompare(b.user.displayName, 'de');

  async function status(caller: Caller): Promise<RadioStatus> {
    const devices = await devicesByUser();
    const users = (
      await db.selectFrom('app_user').select(['id', 'name', 'username', 'roles']).execute()
    ).filter((user) => isRadioUser(user.roles));
    const reachable = (ids: Iterable<string>) =>
      [...ids]
        .flatMap((id) => {
          const user = users.find((entry) => entry.id === id);
          const count = devices.get(id) ?? 0;
          return user && count > 0 ? [{ user: technicianRef(user), devices: count }] : [];
        })
        .sort(byName);

    // Technicians see their own teams; the dispatch may open every team channel.
    let teamQuery = db.selectFrom('team').select(['id', 'name']).orderBy('name');
    if (!caller.roles.includes('dispatcher')) {
      teamQuery = teamQuery.where('id', 'in', (eb) =>
        eb.selectFrom('team_member').select('team_id').where('user_id', '=', caller.id),
      );
    }
    const teams = await teamQuery.execute();
    const members =
      teams.length === 0
        ? []
        : await db
            .selectFrom('team_member')
            .select(['team_id', 'user_id'])
            .where(
              'team_id',
              'in',
              teams.map((team) => team.id),
            )
            .execute();

    const technician = caller.roles.includes('technician');
    const people = users
      .filter((user) => user.id !== caller.id)
      // One-to-one talks always involve a technician.
      .filter((user) => technician || user.roles.includes('technician'))
      .map((user) => ({
        channelId: `direct-${user.id}`,
        user: technicianRef(user),
        dispatcher: user.roles.includes('dispatcher'),
        devices: devices.get(user.id) ?? 0,
      }))
      .sort((a, b) => a.user.displayName.localeCompare(b.user.displayName, 'de'));

    return {
      enabled: server !== undefined,
      pushEnabled: push !== undefined,
      ...(server ? { url: server.url } : {}),
      channels: [{ id: CENTRAL, name: CENTRAL_NAME, listeners: reachable(devices.keys()) }],
      teams: teams.map((team) => ({
        id: `team-${team.id}`,
        name: team.name,
        listeners: reachable(
          members.filter((member) => member.team_id === team.id).map((member) => member.user_id),
        ),
      })),
      people,
    };
  }

  app.get<{ Reply: RadioStatus | Problem }>(
    '/radio',
    { config: { roles: ['dispatcher', 'technician'] } },
    async (request, reply) => {
      const user = request.currentUser;
      if (!user) return sendProblem(reply, 403, 'Keine Berechtigung');
      return status(user);
    },
  );

  /** What the caller may do in a channel, or why not. */
  async function resolve(caller: Caller, id: string): Promise<Access | Refusal> {
    if (id === CENTRAL) {
      return {
        room: CENTRAL,
        canSubscribe: true,
        canPublish: true,
        wake: { channel: CENTRAL, channelName: CENTRAL_NAME },
      };
    }
    if (id === 'inbox') {
      return { room: `inbox-${caller.id}`, canSubscribe: true, canPublish: false };
    }
    const target = id.slice(id.indexOf('-') + 1);
    if (id.startsWith('team-')) {
      const team = await db
        .selectFrom('team')
        .select(['id', 'name'])
        .where('id', '=', target)
        .executeTakeFirst();
      if (!team) {
        return { status: 404, title: 'Team unbekannt', detail: 'Diesen Teamkanal gibt es nicht.' };
      }
      const members = (
        await db
          .selectFrom('team_member')
          .select('user_id')
          .where('team_id', '=', team.id)
          .execute()
      ).map((row) => row.user_id);
      if (!members.includes(caller.id) && !caller.roles.includes('dispatcher')) {
        return {
          status: 403,
          title: 'Keine Berechtigung',
          detail: 'Den Teamkanal hören nur die Mitglieder des Teams und die Disposition.',
        };
      }
      return {
        room: `team-${team.id}`,
        canSubscribe: true,
        canPublish: true,
        wake: { users: members, channel: `team-${team.id}`, channelName: team.name },
      };
    }
    const other = await db
      .selectFrom('app_user')
      .select(['id', 'roles'])
      .where('id', '=', target)
      .executeTakeFirst();
    if (!other || other.id === caller.id || !isRadioUser(other.roles)) {
      return { status: 404, title: 'Person unbekannt', detail: 'Diese Person funkt nicht.' };
    }
    if (!caller.roles.includes('technician') && !other.roles.includes('technician')) {
      return {
        status: 403,
        title: 'Keine Berechtigung',
        detail: 'Einzelgespräche gibt es nur mit Technikern.',
      };
    }
    // Speak into the other person's inbox, without hearing it: only they hear.
    const speaker = await displayName(caller.id);
    return {
      room: `inbox-${other.id}`,
      canSubscribe: false,
      canPublish: true,
      wake: { users: [other.id], channel: `direct-${caller.id}`, channelName: speaker },
    };
  }

  async function displayName(userId: string) {
    const account = await db
      .selectFrom('app_user')
      .select(['id', 'name', 'username'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    return technicianRef(account).displayName;
  }

  const refuse = (reply: FastifyReply, refusal: Refusal) =>
    sendProblem(reply, refusal.status, refusal.title, refusal.detail);
  const unavailable = (reply: FastifyReply) =>
    sendProblem(reply, 503, 'Kein Funk', 'Der Medienserver für den Funk ist nicht eingerichtet.');

  /** Access for one person; the name is what the others see while they speak. */
  async function accessFor(
    caller: Caller,
    id: string,
    radio: RadioServer,
  ): Promise<RadioToken | Refusal> {
    const access = await resolve(caller, id);
    if ('status' in access) return access;
    const { token, expiresAt } = await radioToken(radio, {
      room: access.room,
      userId: caller.id,
      name: await displayName(caller.id),
      now: clock(),
      canSubscribe: access.canSubscribe,
      canPublish: access.canPublish,
    });
    return { token, url: radio.url, expiresAt: expiresAt.toISOString() };
  }

  /** Wakes the others who hear the channel; the speaker's own devices stay quiet. */
  async function wakeOthers(
    caller: Caller,
    id: string,
    log: FastifyBaseLogger,
  ): Promise<RadioWakeResult | Refusal> {
    const access = await resolve(caller, id);
    if ('status' in access) return access;
    if (!access.wake) {
      return {
        status: 400,
        title: 'Ungültiger Kanal',
        detail: 'In das eigene Postfach spricht niemand.',
      };
    }
    if (!push) return { woken: 0 };
    const { users, channel, channelName } = access.wake;
    let query = db
      .selectFrom('radio_listener')
      .select('push_token')
      .where('channel_id', '=', CENTRAL)
      .where('user_id', '<>', caller.id);
    if (users) {
      if (users.length === 0) return { woken: 0 };
      query = query.where('user_id', 'in', users);
    }
    const tokens = (await query.execute()).map((row) => row.push_token);
    if (tokens.length === 0) return { woken: 0 };
    try {
      // Only names of the channel and the speaker: no data of customers or jobs (rule 12).
      const { sent, gone } = await push.send(tokens, {
        aps: {},
        channel,
        channelName,
        activeSpeaker: await displayName(caller.id),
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

  /** The person of a device key, if they are still a technician (ADR 0028). */
  async function deviceOf(key: string): Promise<Caller | undefined> {
    const row = await db
      .selectFrom('radio_listener as l')
      .innerJoin('app_user as u', 'u.id', 'l.user_id')
      .select(['l.user_id', 'u.roles'])
      .where('l.key_sha256', '=', digest(key))
      .executeTakeFirst();
    if (!row || !row.roles.includes('technician')) return undefined;
    return { id: row.user_id, roles: row.roles };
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
      const access = await accessFor(user, params.channelId, server);
      if ('status' in access) return refuse(reply, access);
      return reply.code(201).send(access);
    },
  );

  // A locked iPhone has no sign-in at hand; its device key stands in, for the radio only.
  app.post<{ Reply: RadioToken | Problem }>(
    '/radio/device/token',
    { config: { public: true } },
    async (request, reply) => {
      const input = parseOrReject(deviceChannelInput, request.body, reply);
      if (!input) return reply;
      if (!server) return unavailable(reply);
      const device = await deviceOf(input.deviceKey);
      if (!device) return unknownDevice(reply);
      const access = await accessFor(device, input.channel ?? CENTRAL, server);
      if ('status' in access) return refuse(reply, access);
      return reply.code(201).send(access);
    },
  );

  app.post<{ Reply: RadioWakeResult | Problem }>(
    '/radio/device/wake',
    { config: { public: true } },
    async (request, reply) => {
      const input = parseOrReject(deviceChannelInput, request.body, reply);
      if (!input) return reply;
      if (!server) return unavailable(reply);
      const device = await deviceOf(input.deviceKey);
      if (!device) return unknownDevice(reply);
      const result = await wakeOthers(device, input.channel ?? CENTRAL, request.log);
      if ('status' in result) return refuse(reply, result);
      return result;
    },
  );

  app.post<{ Reply: RadioDevice | Problem }>(
    '/radio/channels/:channelId/listeners',
    { config: { roles: ['technician'] } },
    async (request, reply) => {
      const params = parseOrReject(centralParams, request.params, reply);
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
      const result = await wakeOthers(user, params.channelId, request.log);
      if ('status' in result) return refuse(reply, result);
      return result;
    },
  );
}
