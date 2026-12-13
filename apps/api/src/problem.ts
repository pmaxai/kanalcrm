import type { FastifyReply } from 'fastify';
import type { components } from '@kanalcrm/contracts';

export type Problem = components['schemas']['Problem'];

/** Sends an error as application/problem+json (RFC 9457). Detail texts must not contain personal data. */
export function sendProblem(
  reply: FastifyReply,
  status: number,
  title: string,
  detail?: string,
): FastifyReply {
  const problem: Problem = { type: 'about:blank', title, status };
  if (detail !== undefined) problem.detail = detail;
  return reply.code(status).type('application/problem+json').send(problem);
}
