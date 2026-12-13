import type { components } from '@kanalcrm/contracts';

export type Problem = components['schemas']['Problem'];

/** An answer of the API other than success. Status and problem details stay out of the interface texts. */
export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    readonly problem?: Problem,
  ) {
    super(`API antwortet mit ${status}`);
  }
}

function isProblem(value: unknown): value is Problem {
  return typeof value === 'object' && value !== null && 'status' in value && 'title' in value;
}

/** Result of openapi-fetch → data, or an ApiError for every error answer. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.data !== undefined) return result.data;
  throw new ApiError(result.response.status, isProblem(result.error) ? result.error : undefined);
}

/** On 401 the API client already started a new sign-in. */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

/** Retry network and server errors twice, never mistakes of the request itself. */
export function retryUnlessClientError(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < 2;
}
