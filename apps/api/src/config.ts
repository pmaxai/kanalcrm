import type { ApnsConfig } from './radio/apns.js';
import type { RadioServer } from './radio/token.js';
import { shareBucket, type ShareBucket, type ShareStorageConfig } from './video-shares/bucket.js';
import { DEFAULT_REGISTER_DIR } from './addresses/register.js';
import { DEFAULT_MEDIA_DIR } from './media/store.js';
import { z } from 'zod';

/** Empty values in .env count as not set. */
const optional = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined));

const databaseEnv = {
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1),
  PGUSER: z.string().min(1),
  PGPASSWORD: z.string().min(1),
};

const logLevel = z
  .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
  .default('info');

/** Routing service in the private network (ADR 0021); empty switches calculated distances off. */
const routingUrl = optional.pipe(z.url('keine gültige Adresse').optional());

/** Mailbox the CRM sends from; empty switches mail sending off. */
const mailSender = optional.pipe(z.email('keine gültige E-Mail-Adresse').optional());

/** Bucket for share links, e.g. https://sos-at-vie-1.exo.io/kanalmax-freigaben; empty = none (ADR 0026). */
const shareBucketUrl = optional.pipe(z.url('keine gültige Adresse').optional());

/** Key and secret of the media server for the radio; the secret at least 32 characters (LiveKit). */
const radioSecret = optional.pipe(z.string().min(32, 'mindestens 32 Zeichen').optional());

const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: logLevel,
    CRM_HOST: z.string().min(1),
    ...databaseEnv,
    OIDC_ISSUER: z.url().optional(),
    OIDC_JWKS_URL: z.url(),
    OIDC_AUDIENCE: z.string().min(1).default('crm-api'),
    /** Comma-separated usernames that become admin on sign-in while there is no admin yet */
    CRM_INITIAL_ADMINS: z.string().default(''),
    MAIL_SENDER: mailSender,
    ROUTING_URL: routingUrl,
    /** Originals of photos, a volume of their own */
    MEDIA_DIR: z.string().min(1).default(DEFAULT_MEDIA_DIR),
    SHARE_BUCKET_URL: shareBucketUrl,
    /** Media server for the radio (ADR 0027); empty = no radio */
    RADIO_API_KEY: optional,
    RADIO_API_SECRET: radioSecret,
    /** Apple's Push-to-Talk: key of the developer account (.p8, base64 of the file) */
    APNS_KEY_ID: optional,
    APNS_TEAM_ID: optional,
    APNS_PRIVATE_KEY: optional,
    APNS_TOPIC: z.string().min(1).default('com.antalyse.kanalcrm.voip-ptt'),
    APNS_URL: z.url().default('https://api.push.apple.com'),
  })
  .superRefine((env, ctx) => {
    const together = (names: readonly (keyof typeof env)[], why: string) => {
      if (names.some((name) => env[name]) && !names.every((name) => env[name])) {
        for (const name of names.filter((name) => !env[name])) {
          ctx.addIssue({ code: 'custom', path: [name], message: why });
        }
      }
    };
    together(['RADIO_API_KEY', 'RADIO_API_SECRET'], 'nötig, wenn der Funk eingerichtet ist');
    together(['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY'], 'nötig für Apples Push-to-Talk');
  });

const workerEnvSchema = z
  .object({
    LOG_LEVEL: logLevel,
    ...databaseEnv,
    MAIL_SENDER: mailSender,
    /** App registration in Entra ID: directory (tenant) ID, application (client) ID, secret */
    MAIL_TENANT_ID: optional,
    MAIL_CLIENT_ID: optional,
    MAIL_CLIENT_SECRET: optional,
    /** Only for tests against a stand-in; production uses Microsoft's addresses. */
    MAIL_LOGIN_URL: z.url().default('https://login.microsoftonline.com'),
    MAIL_GRAPH_URL: z.url().default('https://graph.microsoft.com/v1.0'),
    WORKER_POLL_SECONDS: z.coerce.number().int().min(1).max(300).default(5),
    ADDRESS_REGISTER_DIR: z.string().min(1).default(DEFAULT_REGISTER_DIR),
    ROUTING_URL: routingUrl,
    MEDIA_DIR: z.string().min(1).default(DEFAULT_MEDIA_DIR),
    SHARE_BUCKET_URL: shareBucketUrl,
    /** Zone of the object storage at Exoscale */
    SHARE_REGION: z.string().min(1).default('at-vie-1'),
    /** Key of the object storage; only the worker has it */
    SHARE_ACCESS_KEY: optional,
    SHARE_SECRET_KEY: optional,
  })
  .superRefine((env, ctx) => {
    if (env.SHARE_BUCKET_URL) {
      for (const name of ['SHARE_ACCESS_KEY', 'SHARE_SECRET_KEY'] as const) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'nötig, wenn SHARE_BUCKET_URL gesetzt ist',
          });
        }
      }
    }
    if (!env.MAIL_SENDER) return;
    for (const name of ['MAIL_TENANT_ID', 'MAIL_CLIENT_ID', 'MAIL_CLIENT_SECRET'] as const) {
      if (!env[name]) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'nötig, wenn MAIL_SENDER gesetzt ist',
        });
      }
    }
  });

export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export interface OidcConfig {
  issuer: string;
  jwksUrl: string;
  audience: string;
}

/** What the API knows about mail: whether it is on, and from which mailbox. No credentials. */
export interface MailSettings {
  sender: string | undefined;
}

export interface Config {
  port: number;
  host: string;
  logLevel: z.infer<typeof logLevel>;
  database: DatabaseConfig;
  oidc: OidcConfig;
  initialAdmins: ReadonlySet<string>;
  mail: MailSettings;
  /** Undefined when no routing service is set up */
  routingUrl: string | undefined;
  /** Where the originals of photos lie */
  mediaDir: string;
  /** Undefined when no object storage for share links is set up */
  shareBucket: ShareBucket | undefined;
  /** Media server for the radio; undefined = no radio (ADR 0027) */
  radio: RadioServer | undefined;
  /** Apple's Push-to-Talk; undefined = devices are not woken */
  apns: ApnsConfig | undefined;
}

export interface GraphConfig {
  sender: string;
  tenantId: string;
  clientId: string;
  clientSecret: string;
  loginUrl: string;
  graphUrl: string;
}

export interface WorkerConfig {
  logLevel: z.infer<typeof logLevel>;
  database: DatabaseConfig;
  /** Undefined when mail sending is not set up */
  graph: GraphConfig | undefined;
  pollSeconds: number;
  /** Where the image address-register puts the releases of the BEV address register */
  addressRegisterDir: string;
  /** Undefined when no routing service is set up */
  routingUrl: string | undefined;
  /** Originals of photos for damage reports; the worker only reads them */
  mediaDir: string;
  /** Undefined when no object storage for share links is set up */
  shareStorage: ShareStorageConfig | undefined;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** The message names the variables but never contains their values. */
function parse<T>(schema: z.ZodType<T>, env: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new ConfigError(`Ungültige Konfiguration: ${problems.join('; ')}`);
  }
  return result.data;
}

function database(e: z.infer<z.ZodObject<typeof databaseEnv>>): DatabaseConfig {
  return {
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.PGUSER,
    password: e.PGPASSWORD,
  };
}

/** Reads the configuration of the API from environment variables and fails fast with a readable message. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = parse(envSchema, env);
  return {
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    database: database(e),
    oidc: {
      issuer: e.OIDC_ISSUER ?? `https://${e.CRM_HOST}/auth/realms/kanalcrm`,
      jwksUrl: e.OIDC_JWKS_URL,
      audience: e.OIDC_AUDIENCE,
    },
    initialAdmins: new Set(
      e.CRM_INITIAL_ADMINS.split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0),
    ),
    mail: { sender: e.MAIL_SENDER },
    routingUrl: e.ROUTING_URL,
    mediaDir: e.MEDIA_DIR,
    shareBucket: e.SHARE_BUCKET_URL ? shareBucket(e.SHARE_BUCKET_URL) : undefined,
    radio:
      e.RADIO_API_KEY && e.RADIO_API_SECRET
        ? {
            url: `wss://${e.CRM_HOST}/funk`,
            apiKey: e.RADIO_API_KEY,
            apiSecret: e.RADIO_API_SECRET,
          }
        : undefined,
    apns:
      e.APNS_KEY_ID && e.APNS_TEAM_ID && e.APNS_PRIVATE_KEY
        ? {
            keyId: e.APNS_KEY_ID,
            teamId: e.APNS_TEAM_ID,
            privateKey: Buffer.from(e.APNS_PRIVATE_KEY, 'base64').toString('utf8'),
            topic: e.APNS_TOPIC,
            url: e.APNS_URL,
          }
        : undefined,
  };
}

/** Reads the configuration of the worker; credentials for Microsoft 365 only it gets. */
export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const e = parse(workerEnvSchema, env);
  return {
    logLevel: e.LOG_LEVEL,
    database: database(e),
    graph: e.MAIL_SENDER
      ? {
          sender: e.MAIL_SENDER,
          tenantId: e.MAIL_TENANT_ID ?? '',
          clientId: e.MAIL_CLIENT_ID ?? '',
          clientSecret: e.MAIL_CLIENT_SECRET ?? '',
          loginUrl: e.MAIL_LOGIN_URL.replace(/\/+$/, ''),
          graphUrl: e.MAIL_GRAPH_URL.replace(/\/+$/, ''),
        }
      : undefined,
    pollSeconds: e.WORKER_POLL_SECONDS,
    addressRegisterDir: e.ADDRESS_REGISTER_DIR,
    routingUrl: e.ROUTING_URL,
    mediaDir: e.MEDIA_DIR,
    shareStorage: e.SHARE_BUCKET_URL
      ? {
          ...shareBucket(e.SHARE_BUCKET_URL),
          region: e.SHARE_REGION,
          accessKey: e.SHARE_ACCESS_KEY ?? '',
          secretKey: e.SHARE_SECRET_KEY ?? '',
        }
      : undefined,
  };
}
