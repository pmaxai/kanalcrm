import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { sendProblem } from './problem.js';

// Messages for the interface come out in German; they describe the rule, never the value.
z.config(z.locales.de());

/** "billingAddress.postalCode" → "/billingAddress/postalCode" (RFC 6901). */
function toPointer(path: readonly PropertyKey[]): string {
  return path.map((part) => `/${String(part).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');
}

/** Sends 400 with one entry per field, so forms can show the message next to the field. */
export function sendInvalid(reply: FastifyReply, errors: { pointer: string; detail: string }[]) {
  const fields = [...new Set(errors.map((error) => error.pointer || '(Inhalt)'))];
  return sendProblem(reply, 400, 'Ungültige Anfrage', `Bitte prüfen: ${fields.join(', ')}`, {
    errors,
  });
}

/**
 * Parses request input with a Zod schema. On failure it answers 400 and returns undefined.
 * Details name the fields and rules, never the values, so no personal data ends up in responses or logs.
 */
export function parseOrReject<T extends z.ZodType>(
  schema: T,
  input: unknown,
  reply: FastifyReply,
): z.infer<T> | undefined {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  void sendInvalid(
    reply,
    result.error.issues.map((issue) => ({ pointer: toPointer(issue.path), detail: issue.message })),
  );
  return undefined;
}
