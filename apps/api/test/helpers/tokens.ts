import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload } from 'jose';
import { createTokenVerifier, type TokenVerifier } from '../../src/auth.js';

export const TEST_ISSUER = 'https://crm.test/auth/realms/kanalcrm';
export const TEST_AUDIENCE = 'crm-api';
const KEY_ID = 'test-key';

type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

export interface TestSigner {
  /** Verifier that trusts only this signer's key, like the API trusts Keycloak's keys. */
  verifier: TokenVerifier;
  /** Signs a Keycloak-like access token; claims and options override the defaults. */
  sign: (
    claims?: JWTPayload,
    options?: { expiresIn?: string; issuer?: string; audience?: string },
  ) => Promise<string>;
}

async function signWith(
  key: PrivateKey,
  claims: JWTPayload,
  options: { expiresIn?: string; issuer?: string; audience?: string },
): Promise<string> {
  return new SignJWT({
    typ: 'Bearer',
    preferred_username: 'technikerin.test',
    name: 'Test Technikerin',
    email: 'technikerin@example.test',
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
    .setSubject(typeof claims.sub === 'string' ? claims.sub : 'user-123')
    .setIssuer(options.issuer ?? TEST_ISSUER)
    .setAudience(options.audience ?? TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '5m')
    .sign(key);
}

export async function createTestSigner(): Promise<TestSigner> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: 'RS256', use: 'sig' };
  const verifier = createTokenVerifier({
    issuer: TEST_ISSUER,
    audience: TEST_AUDIENCE,
    keys: createLocalJWKSet({ keys: [jwk] }),
  });
  return {
    verifier,
    sign: (claims = {}, options = {}) => signWith(privateKey, claims, options),
  };
}

/** A second signer with a different key, to test that foreign signatures are rejected. */
export async function createForeignSigner(): Promise<TestSigner['sign']> {
  const { privateKey } = await generateKeyPair('RS256');
  return (claims = {}, options = {}) => signWith(privateKey, claims, options);
}
