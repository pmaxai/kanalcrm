import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Kysely } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { InvalidTokenError, type Identity, type TokenVerifier } from './auth.js';
import { isDatabaseReachable } from './db/database.js';
import type { Database } from './db/schema.js';
import { sendProblem, type Problem } from './problem.js';

type Health = components['schemas']['Health'];
type Me = components['schemas']['Me'];

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Routes are protected by default; only routes marked public skip the token check. */
    public?: boolean;
  }
  interface FastifyRequest {
    identity: Identity | null;
  }
}

export interface AppDependencies {
  db: Kysely<Database>;
  verifyToken: TokenVerifier;
  logger?: FastifyServerOptions['logger'];
}

/** Log options that keep tokens and cookies out of the logs. */
export const redactedLogging: { redact: { paths: string[]; censor: string } } = {
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie'],
    censor: '[entfernt]',
  },
};

export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? false,
    // Only Caddy in the private network talks to the API.
    trustProxy: true,
  });

  app.decorateRequest('identity', null);

  // Default deny: every request needs a valid access token unless the route is public.
  app.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.config.public === true) return;

    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
    if (!token) {
      return sendProblem(reply, 401, 'Nicht angemeldet', 'Es fehlt ein Zugriffstoken.');
    }
    try {
      request.identity = await deps.verifyToken(token);
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        request.log.info({ reason: error.message }, 'token rejected');
        return sendProblem(reply, 401, 'Nicht angemeldet', 'Das Zugriffstoken ist ungültig.');
      }
      throw error;
    }
    return undefined;
  });

  app.setNotFoundHandler((_request, reply) => sendProblem(reply, 404, 'Nicht gefunden'));

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'request failed');
    return sendProblem(reply, 500, 'Interner Fehler');
  });

  app.get<{ Reply: Health }>('/health', { config: { public: true } }, async (_request, reply) => {
    const reachable = await isDatabaseReachable(deps.db);
    return reply.code(reachable ? 200 : 503).send({ status: reachable ? 'ok' : 'degraded' });
  });

  app.get<{ Reply: Me | Problem }>('/me', async (request, reply) => {
    const identity = request.identity;
    if (!identity) return sendProblem(reply, 401, 'Nicht angemeldet');
    const me: Me = { subject: identity.subject, username: identity.username };
    if (identity.name !== undefined) me.name = identity.name;
    if (identity.email !== undefined) me.email = identity.email;
    return reply.send(me);
  });

  return app;
}
