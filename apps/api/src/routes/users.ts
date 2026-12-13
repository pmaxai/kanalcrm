import type { FastifyInstance } from 'fastify';
import { sql, type Kysely, type Selectable } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { AppUserTable, Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { ROLES, normalizeRoles } from '../roles.js';
import { parseOrReject } from '../validation.js';

type User = components['schemas']['User'];
type UserList = components['schemas']['UserList'];

const params = z.object({ userId: z.uuid() });
const body = z.object({ roles: z.array(z.enum(ROLES)).max(ROLES.length * 2) }).strict();

function toUser(row: Selectable<AppUserTable>): User {
  const user: User = {
    id: row.id,
    username: row.username,
    roles: normalizeRoles(row.roles),
    lastSignInAt: row.last_sign_in_at.toISOString(),
  };
  if (row.name !== null) user.name = row.name;
  if (row.email !== null) user.email = row.email;
  return user;
}

const isAdmin = sql<boolean>`'admin' = any(roles)`;

export function registerUserRoutes(app: FastifyInstance, deps: { db: Kysely<Database> }): void {
  app.get<{ Reply: UserList }>('/users', { config: { roles: ['admin'] } }, async () => {
    const rows = await deps.db
      .selectFrom('app_user')
      .selectAll()
      .orderBy(sql`coalesce(name, username)`)
      .orderBy('username')
      .execute();
    return { items: rows.map(toUser) };
  });

  app.put<{ Reply: User | Problem }>(
    '/users/:userId/roles',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const path = parseOrReject(params, request.params, reply);
      if (!path) return reply;
      const input = parseOrReject(body, request.body, reply);
      if (!input) return reply;
      const actor = request.currentUser;
      if (!actor) return sendProblem(reply, 403, 'Keine Berechtigung');

      const roles = normalizeRoles(input.roles);
      const result = await deps.db.transaction().execute(async (trx) => {
        // Lock all admins so two admins cannot remove each other at the same time.
        const admins = await trx
          .selectFrom('app_user')
          .select('id')
          .where(isAdmin)
          .forUpdate()
          .execute();
        const target = await trx
          .selectFrom('app_user')
          .selectAll()
          .where('id', '=', path.userId)
          .forUpdate()
          .executeTakeFirst();
        if (!target) return 'not-found' as const;

        const before = normalizeRoles(target.roles);
        if (before.includes('admin') && !roles.includes('admin') && admins.length <= 1) {
          return 'last-admin' as const;
        }
        if (before.join() === roles.join()) return target;

        const updated = await trx
          .updateTable('app_user')
          .set({ roles })
          .where('id', '=', target.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorSubject: actor.subject,
          action: 'user.roles_changed',
          entityType: 'user',
          entityId: target.id,
          changes: { roles: { before, after: roles } },
        });
        return updated;
      });

      if (result === 'not-found') return sendProblem(reply, 404, 'Benutzer nicht gefunden');
      if (result === 'last-admin') {
        return sendProblem(
          reply,
          409,
          'Letzter Admin',
          'Der letzte Admin kann die Rolle Admin nicht abgeben.',
        );
      }
      return reply.send(toUser(result));
    },
  );
}
