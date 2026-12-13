import type { components } from '@kanalcrm/contracts';

export type Role = components['schemas']['Role'];

/** Order of the contract; the API returns roles in this order. */
export const ROLES: readonly Role[] = [
  'admin',
  'dispatcher',
  'technician',
  'accounting',
  'management',
];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  dispatcher: 'Dispatcher',
  technician: 'Techniker',
  accounting: 'Buchhaltung',
  management: 'Geschäftsführung',
};

/** Only for showing or hiding; the server checks every request itself. */
export function hasRole(roles: readonly Role[], ...allowed: Role[]): boolean {
  return allowed.some((role) => roles.includes(role));
}

/** Adds or removes a role and keeps the order of ROLES. */
export function withRole(roles: readonly Role[], role: Role, enabled: boolean): Role[] {
  return ROLES.filter((r) => (r === role ? enabled : roles.includes(r)));
}
