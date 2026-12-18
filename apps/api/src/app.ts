import type { Router } from './distances/osrm.js';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Kysely } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { InvalidTokenError, type Identity, type TokenVerifier } from './auth.js';
import type { MailSettings } from './config.js';
import { registerCustomerRoutes } from './customers/routes.js';
import { registerDamageReportRoutes } from './damage-reports/routes.js';
import { registerLegalTextRoutes } from './legal-texts/routes.js';
import { MAX_DOCUMENT_BYTES, registerSignedDocumentRoutes } from './signed-documents/routes.js';
import { isDatabaseReachable } from './db/database.js';
import { registerDunningRoutes } from './dunning/routes.js';
import { registerExportRoutes } from './export/routes.js';
import { registerVatRoutes } from './vat/routes.js';
import { registerInsurerRoutes } from './insurers/routes.js';
import { registerJobRoutes } from './jobs/routes.js';
import { registerPaymentRoutes } from './payments/routes.js';
import { hideTickets } from './media/tickets.js';
import type { ShareBucket } from './video-shares/bucket.js';
import { registerVideoShareRoutes } from './video-shares/routes.js';
import type { PushToTalkSender } from './radio/apns.js';
import { registerRadioRoutes } from './radio/routes.js';
import type { RadioServer } from './radio/token.js';
import { MAX_MEDIA_BYTES, registerMediaRoutes } from './media/routes.js';
import { registerReportRoutes } from './reports/routes.js';
import { registerMailRoutes } from './mail/routes.js';
import { registerMailTemplateRoutes } from './mail/template-routes.js';
import { registerLegalEntityRoutes } from './legal-entities/routes.js';
import { registerPriceListRoutes } from './price-lists/routes.js';
import { registerBillingRoutes } from './billing/routes.js';
import { registerInvoiceRoutes } from './invoices/routes.js';
import { registerReviewRuleRoutes } from './invoices/review.js';
import type { Database } from './db/schema.js';
import { sendProblem } from './problem.js';
import { registerPropertyRoutes } from './properties/routes.js';
import { registerTeamRoutes } from './teams/routes.js';
import { registerMyVisitRoutes } from './visits/mine.js';
import { registerVisitProgressRoutes } from './visits/progress.js';
import { registerVisitRoutes } from './visits/routes.js';
import { hasAnyRole, normalizeRoles, type Access, type Role } from './roles.js';
import { registerMeRoutes } from './routes/me.js';
import { registerUserRoutes } from './routes/users.js';

type Health = components['schemas']['Health'];

/** The signed-in user as stored in the CRM, loaded for every route that needs a role. */
export interface CurrentUser {
  id: string;
  subject: string;
  roles: Role[];
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Routes need a token by default; only routes marked public skip the check. */
    public?: boolean;
    /** Who may call the route. Every non-public route must declare it (contract: x-roles). */
    roles?: Access;
  }
  interface FastifyRequest {
    identity: Identity | null;
    currentUser: CurrentUser | null;
  }
  interface FastifyInstance {
    /** Declared access per route, "GET /users" → ['admin'], to compare with the contract. */
    routeAccess: Map<string, Access | 'public'>;
  }
}

export interface AppDependencies {
  db: Kysely<Database>;
  verifyToken: TokenVerifier;
  /** Usernames that become admin on sign-in while there is no admin yet */
  initialAdmins?: ReadonlySet<string>;
  /** Current time; tests pass a fixed one */
  clock?: () => Date;
  /** Mail sending over Microsoft 365; off when no sender is set */
  mail?: MailSettings;
  /** Routing service for the distance of visits (ADR 0021); off when not set */
  router?: Router;
  /** Directory for the originals of photos; without it uploads answer 503 */
  mediaDir?: string;
  /** Object storage for share links (ADR 0026); without it there are none */
  shareBucket?: ShareBucket;
  /** Media server for the radio (ADR 0027); without it there is no radio */
  radio?: RadioServer;
  /** Apple's Push-to-Talk; without it devices are not woken */
  pushToTalk?: PushToTalkSender;
  logger?: FastifyServerOptions['logger'];
}

/** Log options that keep tokens, cookies and media tickets out of the logs. */
export const redactedLogging: {
  redact: { paths: string[]; censor: string };
  serializers: {
    req: (request: { method: string; url: string }) => { [key: string]: unknown; url?: string };
  };
} = {
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie'],
    censor: '[entfernt]',
  },
  serializers: {
    req: (request) => ({ method: request.method, url: hideTickets(request.url) }),
  },
};

export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? false,
    // Only Caddy in the private network talks to the API.
    trustProxy: true,
  });

  // Originals of photos come as they are; the route checks size and checksum.
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: MAX_MEDIA_BYTES },
    (_request, body, done) => done(null, body),
  );

  // Originals with a ticket come as a stream, videos of up to 2 GB: the route checks as they arrive.
  app.addContentTypeParser(
    ['video/mp4', 'video/quicktime', 'image/jpeg'],
    (_request, payload, done) => done(null, payload),
  );

  // Signed PDFs from the iPhone, likewise checked by the route.
  app.addContentTypeParser(
    'application/pdf',
    { parseAs: 'buffer', bodyLimit: MAX_DOCUMENT_BYTES },
    (_request, body, done) => done(null, body),
  );

  app.decorateRequest('identity', null);
  app.decorateRequest('currentUser', null);
  app.decorate('routeAccess', new Map());

  // Every route states who may call it; a forgotten declaration stops the API from starting.
  app.addHook('onRoute', (route) => {
    const config = route.config ?? {};
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    const access = config.public === true ? 'public' : config.roles;
    if (access === undefined) {
      throw new Error(`Route ${methods.join(',')} ${route.url} legt keine Rollen fest.`);
    }
    for (const method of methods) app.routeAccess.set(`${method} ${route.url}`, access);
  });

  // Default deny: a valid access token, and for most routes one of the declared roles.
  app.addHook('onRequest', async (request, reply) => {
    const config = request.routeOptions.config;
    if (config.public === true) return;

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

    // Unknown paths have no declaration and end in the not-found handler.
    const access = config.roles;
    if (access === undefined || access === 'any') return;

    const user = await deps.db
      .selectFrom('app_user')
      .select(['id', 'subject', 'roles'])
      .where('subject', '=', request.identity.subject)
      .executeTakeFirst();
    if (!user || !hasAnyRole(user.roles, access)) {
      return sendProblem(
        reply,
        403,
        'Keine Berechtigung',
        'Für diese Aktion fehlt die passende Rolle.',
      );
    }
    request.currentUser = { ...user, roles: normalizeRoles(user.roles) };
    return undefined;
  });

  app.setNotFoundHandler((_request, reply) => sendProblem(reply, 404, 'Nicht gefunden'));

  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode;
    if (status !== undefined && status >= 400 && status < 500) {
      // Malformed JSON, wrong content type and the like: the client's mistake, not ours.
      return sendProblem(reply, status, 'Ungültige Anfrage');
    }
    // Only name, code and message: database errors carry values in other fields (e.g. detail).
    const { name, message } = error as Error;
    const code = (error as { code?: unknown }).code;
    request.log.error({ error: { name, code, message } }, 'request failed');
    return sendProblem(reply, 500, 'Interner Fehler');
  });

  app.get<{ Reply: Health }>('/health', { config: { public: true } }, async (_request, reply) => {
    const reachable = await isDatabaseReachable(deps.db);
    return reply.code(reachable ? 200 : 503).send({ status: reachable ? 'ok' : 'degraded' });
  });

  registerMeRoutes(app, { db: deps.db, initialAdmins: deps.initialAdmins ?? new Set() });
  registerUserRoutes(app, { db: deps.db });
  registerCustomerRoutes(app, { db: deps.db });
  registerPropertyRoutes(app, { db: deps.db });
  const clock = deps.clock ?? (() => new Date());
  registerLegalEntityRoutes(app, { db: deps.db, clock });
  registerPriceListRoutes(app, { db: deps.db, clock });
  registerJobRoutes(app, { db: deps.db, clock });
  registerTeamRoutes(app, { db: deps.db });
  const mail = deps.mail ?? { sender: undefined };
  registerVisitRoutes(app, { db: deps.db, clock, mail, router: deps.router });
  registerMyVisitRoutes(app, { db: deps.db, shareLinks: deps.shareBucket !== undefined });
  registerVisitProgressRoutes(app, { db: deps.db, clock, mail });
  registerBillingRoutes(app, { db: deps.db });
  registerReportRoutes(app, { db: deps.db, clock });
  registerMediaRoutes(app, { db: deps.db, clock, mediaDir: deps.mediaDir });
  registerVideoShareRoutes(app, { db: deps.db, clock, mail, shareBucket: deps.shareBucket });
  registerRadioRoutes(app, { db: deps.db, clock, server: deps.radio, push: deps.pushToTalk });
  registerDamageReportRoutes(app, { db: deps.db, clock, mail, mediaDir: deps.mediaDir });
  registerSignedDocumentRoutes(app, { db: deps.db, clock, mediaDir: deps.mediaDir });
  registerLegalTextRoutes(app, { db: deps.db, clock });
  registerInvoiceRoutes(app, { db: deps.db, clock, mail });
  registerMailRoutes(app, { db: deps.db, clock, mail });
  registerPaymentRoutes(app, { db: deps.db, clock });
  registerDunningRoutes(app, { db: deps.db, clock, mail });
  registerExportRoutes(app, { db: deps.db, clock });
  registerVatRoutes(app, { db: deps.db, clock });
  registerInsurerRoutes(app, { db: deps.db });
  registerMailTemplateRoutes(app, { db: deps.db, mail });
  registerReviewRuleRoutes(app, { db: deps.db });

  return app;
}
