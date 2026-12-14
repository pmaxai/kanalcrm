// Attrappe von Microsoft 365 für den Server-Stack der CI: Anmeldung mit Client Credentials und
// sendMail wie bei Microsoft Graph. Hält fest, was ankam; GET /sent zeigt es ohne Mailtext.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const secret = process.env.STUB_CLIENT_SECRET;
const tokens = new Set();
const sent = [];

async function read(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return body;
}

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://graph-stub');
  const answer = (status, body) => {
    response.writeHead(status, body ? { 'content-type': 'application/json' } : {});
    response.end(body ? JSON.stringify(body) : undefined);
  };

  if (request.method === 'POST' && /^\/login\/[^/]+\/oauth2\/v2\.0\/token$/.test(url.pathname)) {
    const form = new URLSearchParams(await read(request));
    const valid =
      form.get('grant_type') === 'client_credentials' &&
      form.get('scope') === 'https://graph.microsoft.com/.default' &&
      form.get('client_id') &&
      secret &&
      form.get('client_secret') === secret;
    if (!valid) return answer(401, { error: 'invalid_client' });
    const token = randomBytes(16).toString('hex');
    tokens.add(token);
    return answer(200, { token_type: 'Bearer', expires_in: 3599, access_token: token });
  }

  const sendMail = url.pathname.match(/^\/graph\/v1\.0\/users\/([^/]+)\/sendMail$/);
  if (request.method === 'POST' && sendMail) {
    const token = (request.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!tokens.has(token)) return answer(401, { error: { code: 'InvalidAuthenticationToken' } });
    const { message, saveToSentItems } = JSON.parse(await read(request));
    sent.push({
      from: decodeURIComponent(sendMail[1]),
      to: message.toRecipients.map((recipient) => recipient.emailAddress.address),
      subject: message.subject,
      contentType: message.body.contentType,
      saveToSentItems,
      attachments: (message.attachments ?? []).map((attachment) => ({
        name: attachment.name,
        contentType: attachment.contentType,
        start: Buffer.from(attachment.contentBytes, 'base64').subarray(0, 5).toString(),
      })),
    });
    return answer(202);
  }

  if (request.method === 'GET' && url.pathname === '/sent') return answer(200, sent);
  if (request.method === 'GET' && url.pathname === '/health') return answer(200, { status: 'ok' });
  return answer(404, { error: { code: 'NotFound' } });
}).listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
