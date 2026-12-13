import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CRM_HOST: z.string().min(1),
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1),
  PGUSER: z.string().min(1),
  PGPASSWORD: z.string().min(1),
  OIDC_ISSUER: z.url().optional(),
  OIDC_JWKS_URL: z.url(),
  OIDC_AUDIENCE: z.string().min(1).default('crm-api'),
  /** Comma-separated usernames that become admin on sign-in while there is no admin yet */
  CRM_INITIAL_ADMINS: z.string().default(''),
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

export interface Config {
  port: number;
  host: string;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
  database: DatabaseConfig;
  oidc: OidcConfig;
  initialAdmins: ReadonlySet<string>;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Reads the configuration from environment variables and fails fast with a readable message.
 * The message names the variables but never contains their values.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new ConfigError(`Ungültige Konfiguration: ${problems.join('; ')}`);
  }
  const e = result.data;
  return {
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    database: {
      host: e.PGHOST,
      port: e.PGPORT,
      database: e.PGDATABASE,
      user: e.PGUSER,
      password: e.PGPASSWORD,
    },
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
  };
}
