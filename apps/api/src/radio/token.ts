import { SignJWT } from 'jose';

/** Media server for the radio (ADR 0027): key and secret it shares with the API. */
export interface RadioServer {
  /** Address clients connect to, e.g. wss://<host>/funk */
  url: string;
  apiKey: string;
  apiSecret: string;
}

/** A token is only needed to connect; the media server keeps the connection alive after. */
export const RADIO_TOKEN_SECONDS = 10 * 60;

/**
 * Access to one room of the media server: listen and speak with the microphone, nothing else; in
 * an inbox only one of the two (ADR 0029). The format is LiveKit's: an HS256 JWT with the grants
 * under `video`.
 */
export async function radioToken(
  server: RadioServer,
  input: {
    room: string;
    userId: string;
    name: string;
    now: Date;
    canSubscribe?: boolean;
    canPublish?: boolean;
  },
): Promise<{ token: string; expiresAt: Date }> {
  const issuedAt = Math.floor(input.now.getTime() / 1000);
  const expiresAt = new Date((issuedAt + RADIO_TOKEN_SECONDS) * 1000);
  const token = await new SignJWT({
    name: input.name,
    video: {
      room: input.room,
      roomJoin: true,
      canSubscribe: input.canSubscribe ?? true,
      canPublish: input.canPublish ?? true,
      canPublishData: false,
      canPublishSources: ['microphone'],
    },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(server.apiKey)
    .setSubject(input.userId)
    .setIssuedAt(issuedAt)
    .setNotBefore(issuedAt)
    .setExpirationTime(issuedAt + RADIO_TOKEN_SECONDS)
    .sign(new TextEncoder().encode(server.apiSecret));
  return { token, expiresAt };
}
