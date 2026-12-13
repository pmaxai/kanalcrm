import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const minimalEnv = {
  CRM_HOST: 'crm.test',
  PGHOST: 'postgres',
  PGDATABASE: 'crm',
  PGUSER: 'crm',
  PGPASSWORD: 'geheim-nur-fuer-den-test',
  OIDC_JWKS_URL: 'http://keycloak:8080/auth/realms/kanalcrm/protocol/openid-connect/certs',
};

describe('loadConfig', () => {
  it('derives issuer, audience and port from the minimal settings', () => {
    const config = loadConfig(minimalEnv);
    expect(config.oidc.issuer).toBe('https://crm.test/auth/realms/kanalcrm');
    expect(config.oidc.audience).toBe('crm-api');
    expect(config.port).toBe(3000);
    expect(config.database).toEqual({
      host: 'postgres',
      port: 5432,
      database: 'crm',
      user: 'crm',
      password: 'geheim-nur-fuer-den-test',
    });
  });

  it('fails fast and names the missing variable without leaking values', () => {
    const env: Record<string, string> = { ...minimalEnv };
    delete env['OIDC_JWKS_URL'];
    expect(() => loadConfig(env)).toThrow(ConfigError);
    try {
      loadConfig(env);
    } catch (error) {
      expect(String(error)).toContain('OIDC_JWKS_URL');
      expect(String(error)).not.toContain('geheim-nur-fuer-den-test');
    }
  });
});
