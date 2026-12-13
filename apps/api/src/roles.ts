import type { components } from '@kanalcrm/contracts';

export type Role = components['schemas']['Role'];

/** All roles in the order of the contract. Stored and returned in this order, without duplicates. */
export const ROLES = [
  'admin',
  'dispatcher',
  'technician',
  'accounting',
  'management',
] as const satisfies readonly Role[];

/** Who may call a route: every signed-in user, or at least one of the roles (contract: x-roles). */
export type Access = 'any' | readonly Role[];

export function normalizeRoles(roles: readonly string[]): Role[] {
  return ROLES.filter((role) => roles.includes(role));
}

export function hasAnyRole(roles: readonly string[], allowed: readonly Role[]): boolean {
  return allowed.some((role) => roles.includes(role));
}
