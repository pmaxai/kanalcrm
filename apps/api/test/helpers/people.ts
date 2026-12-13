import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../../src/db/schema.js';
import type { Role } from '../../src/roles.js';
import type { TestSigner } from './tokens.js';

/** Invented staff with one role each; tests sign tokens for them. */
export const STAFF = {
  dispatcher: { sub: 'sub-dispatcher', preferred_username: 'disponentin', roles: ['dispatcher'] },
  technician: { sub: 'sub-technician', preferred_username: 'techniker', roles: ['technician'] },
  accounting: { sub: 'sub-accounting', preferred_username: 'buchhaltung', roles: ['accounting'] },
  management: { sub: 'sub-management', preferred_username: 'chefin', roles: ['management'] },
  admin: { sub: 'sub-admin', preferred_username: 'admin', roles: ['admin'] },
  nobody: { sub: 'sub-nobody', preferred_username: 'neu', roles: [] },
} as const satisfies Record<string, { sub: string; preferred_username: string; roles: Role[] }>;

export type StaffMember = keyof typeof STAFF;

/** Puts all staff into the user table, as if they had signed in and an admin had given roles. */
export async function addStaff(db: Kysely<Database>): Promise<void> {
  await db
    .insertInto('app_user')
    .values(
      Object.values(STAFF).map(({ sub, preferred_username, roles }) => ({
        subject: sub,
        username: preferred_username,
        roles: [...roles],
      })),
    )
    .execute();
}

/** Sends a request as a staff member. */
export function requestAs(app: FastifyInstance, signer: TestSigner) {
  return async (
    who: StaffMember,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    payload?: unknown,
  ) => {
    const { sub, preferred_username } = STAFF[who];
    const token = await signer.sign({ sub, preferred_username });
    const options: InjectOptions = { method, url, headers: { authorization: `Bearer ${token}` } };
    if (payload !== undefined) options.payload = payload as InjectOptions['payload'];
    return app.inject(options);
  };
}
