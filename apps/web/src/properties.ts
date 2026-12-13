import type { components } from '@kanalcrm/contracts';

export type Property = components['schemas']['Property'];
export type PropertyInput = components['schemas']['PropertyInput'];
export type PropertySummary = components['schemas']['PropertySummary'];
export type CustomerRef = components['schemas']['CustomerRef'];

/** "Beispiel Hausverwaltung GmbH (10001)" */
export function formatCustomerRef(ref: CustomerRef): string {
  return `${ref.displayName} (${ref.number})`;
}
