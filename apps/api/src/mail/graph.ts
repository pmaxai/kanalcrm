import type { GraphConfig } from '../config.js';

export interface Attachment {
  name: string;
  contentType: string;
  content: Buffer;
}

export interface OutgoingMessage {
  to: string;
  subject: string;
  body: string;
  attachments: Attachment[];
}

/**
 * What became of one try. `error` is for the office and the logs: HTTP status and Microsoft's
 * error code only, never addresses or text of the mail (CLAUDE.md, "Niemals").
 */
export type SendResult =
  { ok: true } | { ok: false; retry: boolean; error: string; retryAfterSeconds?: number };

export interface MailTransport {
  send(message: OutgoingMessage): Promise<SendResult>;
}

const TIMEOUT_MS = 30_000;
/** Renew the token this long before it runs out. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** Microsoft's error codes are identifiers; anything else is dropped rather than passed on. */
function errorCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : undefined;
}

async function readCode(response: Response, pick: (body: Record<string, unknown>) => unknown) {
  try {
    return errorCode(pick((await response.json()) as Record<string, unknown>));
  } catch {
    return undefined;
  }
}

function retryAfter(response: Response): number | undefined {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : undefined;
}

const detail = (status: number, code: string | undefined) =>
  code ? `${status} ${code}` : String(status);

/**
 * Sends mail as the office mailbox over Microsoft Graph (`POST /users/{sender}/sendMail`), signed in
 * as the app registration with client credentials. Which mailboxes the app may use is limited in
 * Exchange Online (RBAC for Applications), not here.
 */
export function createGraphTransport(
  config: GraphConfig,
  deps: { fetch?: typeof fetch; clock?: () => Date } = {},
): MailTransport {
  const fetchFn = deps.fetch ?? fetch;
  const clock = deps.clock ?? (() => new Date());
  let token: { value: string; renewAt: number } | undefined;

  async function accessToken(): Promise<string | SendResult> {
    if (token && token.renewAt > clock().getTime()) return token.value;
    let response: Response;
    try {
      response = await fetchFn(
        `${config.loginUrl}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            scope: 'https://graph.microsoft.com/.default',
            grant_type: 'client_credentials',
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    } catch {
      return { ok: false, retry: true, error: 'Anmeldung bei Microsoft 365 nicht erreichbar' };
    }
    if (!response.ok) {
      const code = await readCode(response, (body) => body.error);
      return {
        ok: false,
        retry: true,
        error: `Anmeldung bei Microsoft 365 fehlgeschlagen (${detail(response.status, code)})`,
        retryAfterSeconds: retryAfter(response),
      };
    }
    const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== 'string') {
      return { ok: false, retry: true, error: 'Anmeldung bei Microsoft 365 ohne Token' };
    }
    const lifetime = typeof body.expires_in === 'number' ? body.expires_in * 1000 : 0;
    token = {
      value: body.access_token,
      renewAt: clock().getTime() + Math.max(0, lifetime - TOKEN_MARGIN_MS),
    };
    return token.value;
  }

  return {
    async send(message) {
      const bearer = await accessToken();
      if (typeof bearer !== 'string') return bearer;
      let response: Response;
      try {
        response = await fetchFn(
          `${config.graphUrl}/users/${encodeURIComponent(config.sender)}/sendMail`,
          {
            method: 'POST',
            headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              message: {
                subject: message.subject,
                body: { contentType: 'Text', content: message.body },
                toRecipients: [{ emailAddress: { address: message.to } }],
                attachments: message.attachments.map((attachment) => ({
                  '@odata.type': '#microsoft.graph.fileAttachment',
                  name: attachment.name,
                  contentType: attachment.contentType,
                  contentBytes: attachment.content.toString('base64'),
                })),
              },
              saveToSentItems: true,
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
      } catch {
        return { ok: false, retry: true, error: 'Microsoft 365 nicht erreichbar' };
      }
      if (response.status === 202) return { ok: true };

      const code = await readCode(
        response,
        (body) => (body.error as { code?: unknown } | undefined)?.code,
      );
      const status = response.status;
      if (status === 401) token = undefined;
      // The message itself is wrong (e.g. an invalid address): trying again will not help.
      if (status === 400 || status === 413 || status === 422) {
        return {
          ok: false,
          retry: false,
          error: `Microsoft 365 hat die E-Mail abgelehnt (${detail(status, code)})`,
        };
      }
      return {
        ok: false,
        retry: true,
        error:
          status === 403 || status === 404
            ? `Kein Zugriff auf das Postfach (${detail(status, code)})`
            : `Microsoft 365 hat nicht angenommen (${detail(status, code)})`,
        retryAfterSeconds: retryAfter(response),
      };
    },
  };
}
