import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

/** The signed-in user as stated by the access token. */
export interface Identity {
  subject: string;
  username: string;
  name?: string;
  email?: string;
}

export type TokenVerifier = (token: string) => Promise<Identity>;

/** Carries only an error code, never token content, so it is safe to log. */
export class InvalidTokenError extends Error {
  override name = 'InvalidTokenError';
}

export interface TokenVerifierOptions {
  issuer: string;
  audience: string;
  keys: JWTVerifyGetKey;
}

/**
 * Verifies Keycloak access tokens: signature, issuer, audience, expiry and token type.
 * ID tokens and tokens from other realms are rejected.
 */
export function createTokenVerifier(options: TokenVerifierOptions): TokenVerifier {
  return async (token) => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, options.keys, {
        issuer: options.issuer,
        audience: options.audience,
        algorithms: ['RS256'],
        clockTolerance: 30,
      }));
    } catch (error) {
      throw new InvalidTokenError(error instanceof errors.JOSEError ? error.code : 'ERR_UNKNOWN');
    }

    if (payload['typ'] !== 'Bearer') {
      throw new InvalidTokenError('ERR_NOT_AN_ACCESS_TOKEN');
    }
    const subject = payload.sub;
    const username = payload['preferred_username'];
    if (typeof subject !== 'string' || typeof username !== 'string') {
      throw new InvalidTokenError('ERR_MISSING_CLAIMS');
    }

    const identity: Identity = { subject, username };
    if (typeof payload['name'] === 'string') identity.name = payload['name'];
    if (typeof payload['email'] === 'string') identity.email = payload['email'];
    return identity;
  };
}

/** Signing keys of the login service, fetched on demand and cached. */
export function remoteSigningKeys(jwksUrl: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(jwksUrl));
}
