import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadWorkerConfig } from '../src/config.js';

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

describe('Mailversand', () => {
  const workerEnv = {
    PGHOST: 'postgres',
    PGDATABASE: 'crm',
    PGUSER: 'crm',
    PGPASSWORD: 'geheim-nur-fuer-den-test',
  };
  const graphEnv = {
    MAIL_SENDER: 'buero@example.test',
    MAIL_TENANT_ID: '11111111-2222-4333-8444-555555555555',
    MAIL_CLIENT_ID: '66666666-7777-4888-8999-000000000000',
    MAIL_CLIENT_SECRET: 'geheimnis-nur-fuer-den-test',
  };

  it('ist ohne MAIL_SENDER ausgeschaltet, auch wenn der Wert leer ist', () => {
    expect(loadConfig(minimalEnv).mail).toEqual({ sender: undefined });
    expect(loadConfig({ ...minimalEnv, MAIL_SENDER: ' ' }).mail).toEqual({ sender: undefined });
    expect(loadWorkerConfig({ ...workerEnv, MAIL_SENDER: '' }).graph).toBeUndefined();
  });

  it('gibt der API nur das Postfach, dem Worker auch die Zugangsdaten', () => {
    const api = loadConfig({ ...minimalEnv, ...graphEnv });
    expect(api.mail).toEqual({ sender: 'buero@example.test' });
    expect(JSON.stringify(api)).not.toContain('geheimnis-nur-fuer-den-test');

    const worker = loadWorkerConfig({ ...workerEnv, ...graphEnv });
    expect(worker.graph).toEqual({
      sender: 'buero@example.test',
      tenantId: graphEnv.MAIL_TENANT_ID,
      clientId: graphEnv.MAIL_CLIENT_ID,
      clientSecret: 'geheimnis-nur-fuer-den-test',
      loginUrl: 'https://login.microsoftonline.com',
      graphUrl: 'https://graph.microsoft.com/v1.0',
    });
    expect(worker.pollSeconds).toBe(5);
  });

  it('verlangt die Zugangsdaten, sobald ein Postfach gesetzt ist, und verrät keine Werte', () => {
    const env: Record<string, string> = { ...workerEnv, ...graphEnv };
    delete env['MAIL_CLIENT_SECRET'];
    expect(() => loadWorkerConfig(env)).toThrow(/MAIL_CLIENT_SECRET/);
    expect(() => loadConfig({ ...minimalEnv, MAIL_SENDER: 'kein-postfach' })).toThrow(ConfigError);
    try {
      loadConfig({ ...minimalEnv, MAIL_SENDER: 'kein-postfach' });
    } catch (error) {
      expect(String(error)).toContain('MAIL_SENDER');
      expect(String(error)).not.toContain('kein-postfach');
    }
  });
});

describe('Funk', () => {
  // Invented values only, made per run.
  const secret = randomBytes(24).toString('hex');
  const pem = '-----BEGIN PRIVATE KEY-----\nnur-ein-platzhalter\n-----END PRIVATE KEY-----\n';

  it('ist ohne Schlüssel aus und mit Schlüsseln unter /funk am CRM erreichbar', () => {
    expect(loadConfig(minimalEnv)).toMatchObject({ radio: undefined, apns: undefined });
    const config = loadConfig({
      ...minimalEnv,
      RADIO_API_KEY: 'kanalcrm',
      RADIO_API_SECRET: secret,
      APNS_KEY_ID: 'ABC123DEFG',
      APNS_TEAM_ID: 'TEAM123456',
      APNS_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
    });
    expect(config.radio).toEqual({
      url: 'wss://crm.test/funk',
      apiKey: 'kanalcrm',
      apiSecret: secret,
    });
    expect(config.apns).toEqual({
      keyId: 'ABC123DEFG',
      teamId: 'TEAM123456',
      privateKey: pem,
      topic: 'com.antalyse.kanalcrm.voip-ptt',
      url: 'https://api.push.apple.com',
    });
  });

  it('verlangt Schlüssel und Geheimnis zusammen, das Geheimnis lang genug, und den APNs-Schlüssel ganz', () => {
    expect(() => loadConfig({ ...minimalEnv, RADIO_API_KEY: 'kanalcrm' })).toThrow(
      /RADIO_API_SECRET/,
    );
    expect(() =>
      loadConfig({ ...minimalEnv, RADIO_API_KEY: 'kanalcrm', RADIO_API_SECRET: 'zu-kurz' }),
    ).toThrow(/RADIO_API_SECRET/);
    expect(() => loadConfig({ ...minimalEnv, APNS_KEY_ID: 'ABC123DEFG' })).toThrow(/APNS_TEAM_ID/);
  });
});
