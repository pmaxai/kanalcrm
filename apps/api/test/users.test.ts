import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented staff; the API sees them only through their tokens. */
const people = {
  chefin: { sub: 'sub-chefin', preferred_username: 'chefin', name: 'Clara Chefin' },
  zweite: { sub: 'sub-zweite', preferred_username: 'zweite', name: 'Zora Zweite' },
  disponent: { sub: 'sub-disponent', preferred_username: 'disponent', name: 'Dieter Disponent' },
} as const;
type Person = keyof typeof people;

describe('users and roles', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      initialAdmins: new Set(['chefin', 'zweite']),
    });
    return async () => {
      await app.close();
      await database.drop();
    };
  });

  async function call(
    person: Person,
    method: 'GET' | 'PUT',
    url: string,
    payload?: unknown,
    claims: Record<string, unknown> = {},
  ) {
    const token = await signer.sign({ ...people[person], ...claims });
    return app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  }

  const signIn = (person: Person, claims: Record<string, unknown> = {}) =>
    call(person, 'GET', '/me', undefined, claims);

  async function userId(person: Person): Promise<string> {
    const row = await database.db
      .selectFrom('app_user')
      .select('id')
      .where('subject', '=', people[person].sub)
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const auditEntries = () =>
    database.db
      .selectFrom('audit_log')
      .select(['actor_subject', 'action', 'entity_type', 'entity_id', 'changes'])
      .orderBy('id')
      .execute();

  describe('sign-in', () => {
    it('creates a user without roles on the first sign-in', async () => {
      const response = await signIn('disponent');

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ username: 'disponent', roles: [] });
      expectMatchesContract('/me', 'get', response);
      const rows = await database.db.selectFrom('app_user').selectAll().execute();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ subject: 'sub-disponent', name: 'Dieter Disponent' });
    });

    it('takes name and email from the login service on every sign-in', async () => {
      await signIn('disponent');
      await signIn('disponent', { name: 'Dieter Neu', email: 'neu@example.test' });

      const row = await database.db.selectFrom('app_user').selectAll().executeTakeFirstOrThrow();
      expect(row).toMatchObject({ name: 'Dieter Neu', email: 'neu@example.test' });
    });

    it('makes the first initial admin an admin and logs it', async () => {
      const response = await signIn('chefin');

      expect(response.json()).toMatchObject({ roles: ['admin'] });
      expect(await auditEntries()).toEqual([
        {
          actor_subject: 'system',
          action: 'user.roles_changed',
          entity_type: 'user',
          entity_id: await userId('chefin'),
          changes: { roles: { before: [], after: ['admin'] }, reason: 'CRM_INITIAL_ADMINS' },
        },
      ]);
    });

    it('grants no further admin once an admin exists', async () => {
      await signIn('chefin');
      const response = await signIn('zweite');

      expect(response.json()).toMatchObject({ roles: [] });
    });

    it('never grants admin to users outside the initial list', async () => {
      const response = await signIn('disponent');
      expect(response.json()).toMatchObject({ roles: [] });
    });
  });

  describe('GET /users', () => {
    it('lists all users with their roles for admins', async () => {
      await signIn('chefin');
      await signIn('disponent');

      const response = await call('chefin', 'GET', '/users');

      expect(response.statusCode).toBe(200);
      expectMatchesContract('/users', 'get', response);
      const { items } = response.json() as { items: { username: string; roles: string[] }[] };
      expect(items.map(({ username, roles }) => ({ username, roles }))).toEqual([
        { username: 'chefin', roles: ['admin'] },
        { username: 'disponent', roles: [] },
      ]);
    });

    it('refuses users without the admin role', async () => {
      await signIn('chefin');
      await signIn('disponent');

      const response = await call('disponent', 'GET', '/users');

      expect(response.statusCode).toBe(403);
      expectMatchesContract('/users', 'get', response);
    });

    it('refuses a valid token of someone who never signed in to the CRM', async () => {
      const response = await call('disponent', 'GET', '/users');
      expect(response.statusCode).toBe(403);
    });
  });

  describe('PUT /users/{userId}/roles', () => {
    const putRoles = async (person: Person, target: string, roles: unknown) =>
      call(person, 'PUT', `/users/${target}/roles`, { roles });

    beforeEach(async () => {
      await signIn('chefin');
      await signIn('disponent');
    });

    it('sets roles in a fixed order without duplicates and logs before and after', async () => {
      const target = await userId('disponent');

      const response = await putRoles('chefin', target, ['technician', 'dispatcher', 'dispatcher']);

      expect(response.statusCode).toBe(200);
      expectMatchesContract('/users/{userId}/roles', 'put', response);
      expect(response.json()).toMatchObject({ id: target, roles: ['dispatcher', 'technician'] });
      const entries = await auditEntries();
      expect(entries.at(-1)).toEqual({
        actor_subject: 'sub-chefin',
        action: 'user.roles_changed',
        entity_type: 'user',
        entity_id: target,
        changes: { roles: { before: [], after: ['dispatcher', 'technician'] } },
      });
    });

    it('writes no audit entry when nothing changes', async () => {
      const target = await userId('disponent');
      await putRoles('chefin', target, ['dispatcher']);
      const before = (await auditEntries()).length;

      await putRoles('chefin', target, ['dispatcher']);

      expect(await auditEntries()).toHaveLength(before);
    });

    it('applies new roles to the very next request', async () => {
      const target = await userId('disponent');
      await putRoles('chefin', target, ['admin']);
      expect((await call('disponent', 'GET', '/users')).statusCode).toBe(200);

      await putRoles('chefin', target, []);
      expect((await call('disponent', 'GET', '/users')).statusCode).toBe(403);
    });

    it('keeps the last admin', async () => {
      const response = await putRoles('chefin', await userId('chefin'), ['dispatcher']);

      expect(response.statusCode).toBe(409);
      expectMatchesContract('/users/{userId}/roles', 'put', response);
      expect(response.json()).toMatchObject({
        detail: 'Der letzte Admin kann die Rolle Admin nicht abgeben.',
      });
      const { roles } = await database.db
        .selectFrom('app_user')
        .select('roles')
        .where('subject', '=', 'sub-chefin')
        .executeTakeFirstOrThrow();
      expect(roles).toEqual(['admin']);
    });

    it('lets an admin step down while another admin remains', async () => {
      await putRoles('chefin', await userId('disponent'), ['admin']);

      const response = await putRoles('chefin', await userId('chefin'), ['dispatcher']);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ roles: ['dispatcher'] });
    });

    it('refuses non-admins', async () => {
      const response = await putRoles('disponent', await userId('disponent'), ['admin']);

      expect(response.statusCode).toBe(403);
      expectMatchesContract('/users/{userId}/roles', 'put', response);
    });

    it.each([
      ['an unknown role', ['chef']],
      ['no list', 'admin'],
      ['a missing list', undefined],
    ])('rejects %s', async (_, roles) => {
      const response = await call('chefin', 'PUT', `/users/${await userId('disponent')}/roles`, {
        ...(roles === undefined ? {} : { roles }),
      });

      expect(response.statusCode).toBe(400);
      expectMatchesContract('/users/{userId}/roles', 'put', response);
    });

    it('rejects an id that is no UUID', async () => {
      const response = await putRoles('chefin', 'nicht-uuid', ['admin']);
      expect(response.statusCode).toBe(400);
    });

    it('answers 404 for an unknown user', async () => {
      const response = await putRoles('chefin', '00000000-0000-4000-8000-000000000000', []);

      expect(response.statusCode).toBe(404);
      expectMatchesContract('/users/{userId}/roles', 'put', response);
    });

    it('rejects roles the database does not know, even past the API', async () => {
      await expect(
        sql`update app_user set roles = array['chef'] where subject = 'sub-disponent'`.execute(
          database.db,
        ),
      ).rejects.toThrow(/app_user_roles_known/);
    });
  });
});
