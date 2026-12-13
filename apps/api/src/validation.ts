import type { FastifyReply } from 'fastify';
import type { z } from 'zod';
import { sendProblem } from './problem.js';

/**
 * Parses request input with a Zod schema. On failure it answers 400 and returns undefined.
 * The detail names the fields, never their values, so no personal data ends up in responses or logs.
 */
export function parseOrReject<T extends z.ZodType>(
  schema: T,
  input: unknown,
  reply: FastifyReply,
): z.infer<T> | undefined {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = [
    ...new Set(result.error.issues.map((issue) => issue.path.join('.') || '(Inhalt)')),
  ];
  void sendProblem(reply, 400, 'Ungültige Anfrage', `Bitte prüfen: ${fields.join(', ')}`);
  return undefined;
}
