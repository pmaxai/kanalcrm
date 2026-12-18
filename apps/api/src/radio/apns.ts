import { connect, constants, type ClientHttp2Session } from 'node:http2';
import { importPKCS8, SignJWT, type CryptoKey } from 'jose';

/** Wakes devices through Apple's Push-to-Talk (ADR 0027). */
export interface PushToTalkSender {
  /** Sends to every token; `gone` are tokens Apple no longer knows, to forget them. */
  send(
    tokens: string[],
    payload: Record<string, unknown>,
  ): Promise<{ sent: number; gone: string[] }>;
}

export interface ApnsConfig {
  /** Key of the Apple developer account for APNs (.p8, PEM) */
  privateKey: string;
  keyId: string;
  teamId: string;
  /** Bundle id of the app with `.voip-ptt`, e.g. com.antalyse.kanalcrm.voip-ptt */
  topic: string;
  /** https://api.push.apple.com; TestFlight and the App Store use production */
  url: string;
}

/** Apple wants a new provider token at most every 20 minutes and at least every hour. */
const TOKEN_MS = 40 * 60_000;
/** A push that has not gone out by then is of no use to someone speaking now. */
const TIMEOUT_MS = 5_000;

export function apnsSender(
  config: ApnsConfig,
  now: () => Date = () => new Date(),
): PushToTalkSender {
  let key: Promise<CryptoKey> | undefined;
  let cached: { token: string; at: number } | undefined;

  async function providerToken(): Promise<string> {
    const at = now().getTime();
    if (cached && at - cached.at < TOKEN_MS) return cached.token;
    key ??= importPKCS8(config.privateKey, 'ES256');
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: config.keyId })
      .setIssuer(config.teamId)
      .setIssuedAt(Math.floor(at / 1000))
      .sign(await key);
    cached = { token, at };
    return token;
  }

  function post(session: ClientHttp2Session, token: string, bearer: string, body: string) {
    return new Promise<{ status: number; reason?: string }>((resolve, reject) => {
      const request = session.request({
        [constants.HTTP2_HEADER_METHOD]: 'POST',
        [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
        authorization: `bearer ${bearer}`,
        'apns-push-type': 'pushtotalk',
        'apns-topic': config.topic,
        'apns-priority': '10',
        'apns-expiration': '0',
        'content-type': 'application/json',
      });
      let status = 0;
      const chunks: Buffer[] = [];
      request.setTimeout(TIMEOUT_MS, () => request.close(constants.NGHTTP2_CANCEL));
      request.on('response', (headers) => {
        status = Number(headers[constants.HTTP2_HEADER_STATUS]);
      });
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let reason: string | undefined;
        try {
          reason = (JSON.parse(Buffer.concat(chunks).toString() || '{}') as { reason?: string })
            .reason;
        } catch {
          reason = undefined;
        }
        resolve({ status, reason });
      });
      request.on('error', reject);
      request.end(body);
    });
  }

  return {
    async send(tokens, payload) {
      if (tokens.length === 0) return { sent: 0, gone: [] };
      const bearer = await providerToken();
      const body = JSON.stringify(payload);
      const session = connect(config.url);
      session.on('error', () => {});
      try {
        const results = await Promise.allSettled(
          tokens.map((token) => post(session, token, bearer, body)),
        );
        let sent = 0;
        const gone: string[] = [];
        results.forEach((result, index) => {
          if (result.status !== 'fulfilled') return;
          const { status, reason } = result.value;
          if (status === 200) sent += 1;
          else if (
            status === 410 ||
            (status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'))
          ) {
            gone.push(tokens[index]!);
          }
        });
        return { sent, gone };
      } finally {
        session.close();
      }
    },
  };
}
