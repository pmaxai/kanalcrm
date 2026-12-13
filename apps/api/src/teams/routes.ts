import type { FastifyInstance } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { loadTechnicians, notTechnicians, technicianRef } from '../technicians.js';
import { parseOrReject, sendInvalid } from '../validation.js';

type Team = components['schemas']['Team'];
type TeamList = components['schemas']['TeamList'];
type TechnicianList = components['schemas']['TechnicianList'];
type Db = Kysely<Database> | Transaction<Database>;

const idParams = z.object({ teamId: z.uuid() });
const fields = {
  name: requiredText(100),
  memberIds: z
    .array(z.uuid())
    .min(1, 'Bitte mindestens ein Mitglied wählen.')
    .max(20)
    .transform((ids) => [...new Set(ids)]),
  defaultLeadTechnicianId: z.uuid().optional(),
};
const teamInput = z.object(fields).strict();
const teamUpdate = z.object({ ...fields, version: z.number().int().min(1) }).strict();
type TeamInput = z.infer<typeof teamInput>;

async function loadTeams(db: Db, ids?: string[]): Promise<Team[]> {
  let select = db.selectFrom('team').selectAll().orderBy('name');
  if (ids) select = select.where('id', 'in', ids);
  const teams = await select.execute();
  if (teams.length === 0) return [];
  const members = await db
    .selectFrom('team_member as m')
    .innerJoin('app_user as u', 'u.id', 'm.user_id')
    .select(['m.team_id', 'u.id', 'u.name', 'u.username'])
    .where(
      'm.team_id',
      'in',
      teams.map((team) => team.id),
    )
    .orderBy(sql`coalesce(u.name, u.username)`)
    .execute();
  return teams.map((team) => {
    const own = members.filter((member) => member.team_id === team.id).map(technicianRef);
    const lead = own.find((member) => member.id === team.default_lead_technician_id);
    return {
      id: team.id,
      name: team.name,
      members: own,
      version: team.version,
      ...(lead ? { defaultLeadTechnician: lead } : {}),
    };
  });
}

async function checkMembers(db: Db, input: TeamInput) {
  const found = await loadTechnicians(db, input.memberIds);
  const errors = notTechnicians(input.memberIds, found, 'memberIds');
  if (input.defaultLeadTechnicianId && !input.memberIds.includes(input.defaultLeadTechnicianId)) {
    errors.push({
      pointer: '/defaultLeadTechnicianId',
      detail: 'Der Einsatzleiter muss zum Team gehören.',
    });
  }
  return errors;
}

async function saveMembers(trx: Transaction<Database>, teamId: string, memberIds: string[]) {
  await trx.deleteFrom('team_member').where('team_id', '=', teamId).execute();
  await trx
    .insertInto('team_member')
    .values(memberIds.map((user_id) => ({ team_id: teamId, user_id })))
    .execute();
}

export function registerTeamRoutes(app: FastifyInstance, deps: { db: Kysely<Database> }): void {
  const { db } = deps;

  app.get<{ Reply: TechnicianList }>(
    '/technicians',
    { config: { roles: ['admin', 'dispatcher', 'accounting', 'management'] } },
    async () => {
      const rows = await db
        .selectFrom('app_user')
        .select(['id', 'name', 'username'])
        .where((eb) => eb(eb.val('technician'), '=', eb.fn.any('roles')))
        .orderBy(sql`coalesce(name, username)`)
        .execute();
      return { items: rows.map(technicianRef) };
    },
  );

  app.get<{ Reply: TeamList }>(
    '/teams',
    { config: { roles: ['admin', 'dispatcher'] } },
    async () => ({ items: await loadTeams(db) }),
  );

  app.post<{ Reply: Team | Problem }>(
    '/teams',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const input = parseOrReject(teamInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const errors = await checkMembers(trx, input);
        if (errors.length > 0) return { invalid: errors };
        const { id } = await trx
          .insertInto('team')
          .values({
            name: input.name,
            default_lead_technician_id: input.defaultLeadTechnicianId ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await saveMembers(trx, id, input.memberIds);
        const [team] = await loadTeams(trx, [id]);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'team.created',
          entityType: 'team',
          entityId: id,
          changes: { after: team },
        });
        return team as Team;
      });
      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.code(201).send(result);
    },
  );

  app.put<{ Reply: Team | Problem }>(
    '/teams/:teamId',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(teamUpdate, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('team')
          .select(['id', 'version'])
          .where('id', '=', params.teamId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;
        const errors = await checkMembers(trx, input);
        if (errors.length > 0) return { invalid: errors };
        const [before] = await loadTeams(trx, [row.id]);
        await trx
          .updateTable('team')
          .set({
            name: input.name,
            default_lead_technician_id: input.defaultLeadTechnicianId ?? null,
            version: row.version + 1,
            updated_at: new Date(),
          })
          .where('id', '=', row.id)
          .execute();
        await saveMembers(trx, row.id, input.memberIds);
        const [after] = await loadTeams(trx, [row.id]);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'team.updated',
          entityType: 'team',
          entityId: row.id,
          changes: { before, after },
        });
        return after as Team;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Team nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Das Team wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      if ('invalid' in result) return sendInvalid(reply, result.invalid);
      return reply.send(result);
    },
  );

  app.delete<{ Reply: Problem | null }>(
    '/teams/:teamId',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const params = parseOrReject(idParams, request.params, reply);
      if (!params) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const deleted = await db.transaction().execute(async (trx) => {
        const [team] = await loadTeams(trx, [params.teamId]);
        if (!team) return false;
        await trx.deleteFrom('team').where('id', '=', params.teamId).execute();
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'team.deleted',
          entityType: 'team',
          entityId: params.teamId,
          changes: { before: team },
        });
        return true;
      });
      if (!deleted) return sendProblem(reply, 404, 'Team nicht gefunden');
      return reply.code(204).send(null);
    },
  );
}
