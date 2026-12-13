import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { SYSTEM_ACTOR, writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { normalizeRoles } from '../roles.js';

type Me = components['schemas']['Me'];

export interface MeDependencies {
  db: Kysely<Database>;
  initialAdmins: ReadonlySet<string>;
}

export function registerMeRoutes(app: FastifyInstance, deps: MeDependencies): void {
  app.get<{ Reply: Me | Problem }>('/me', { config: { roles: 'any' } }, async (request, reply) => {
    const identity = request.identity;
    if (!identity) return sendProblem(reply, 401, 'Nicht angemeldet');

    const roles = await deps.db.transaction().execute(async (trx) => {
      // Created on first sign-in; name and email follow the login service.
      const user = await trx
        .insertInto('app_user')
        .values({
          subject: identity.subject,
          username: identity.username,
          name: identity.name ?? null,
          email: identity.email ?? null,
        })
        .onConflict((conflict) =>
          conflict.column('subject').doUpdateSet({
            username: identity.username,
            name: identity.name ?? null,
            email: identity.email ?? null,
            last_sign_in_at: new Date(),
          }),
        )
        .returning(['id', 'roles'])
        .executeTakeFirstOrThrow();

      if (!deps.initialAdmins.has(identity.username) || user.roles.includes('admin')) {
        return normalizeRoles(user.roles);
      }

      // First admin from the operating configuration, but only while nobody is admin yet.
      const after = normalizeRoles([...user.roles, 'admin']);
      const promoted = await trx
        .updateTable('app_user')
        .set({ roles: after })
        .where('id', '=', user.id)
        .where(({ not, exists, selectFrom, lit }) =>
          not(
            exists(
              selectFrom('app_user')
                .select(lit(1).as('one'))
                .where(({ eb, val, fn }) => eb(val('admin'), '=', fn.any('roles'))),
            ),
          ),
        )
        .returning('roles')
        .executeTakeFirst();
      if (!promoted) return normalizeRoles(user.roles);

      await writeAudit(trx, {
        actorSubject: SYSTEM_ACTOR,
        action: 'user.roles_changed',
        entityType: 'user',
        entityId: user.id,
        changes: {
          roles: { before: normalizeRoles(user.roles), after },
          reason: 'CRM_INITIAL_ADMINS',
        },
      });
      return after;
    });

    const me: Me = { subject: identity.subject, username: identity.username, roles };
    if (identity.name !== undefined) me.name = identity.name;
    if (identity.email !== undefined) me.email = identity.email;
    return reply.send(me);
  });
}
