import type { components } from '@kanalcrm/contracts';
import { formatDate } from './legalEntities';

export type Insurer = components['schemas']['Insurer'];
export type InsurerInput = components['schemas']['InsurerInput'];
export type InsuranceClaim = components['schemas']['InsuranceClaim'];
export type InsuranceClaimInput = components['schemas']['InsuranceClaimInput'];
export type InvoiceInsurance = components['schemas']['InvoiceInsurance'];

/** "Beispiel Versicherung AG, Polizzennummer P-1, Schadennummer S-2, Schadendatum 10.12.2026" */
export function claimText(claim: {
  insurerName: string;
  policyNumber?: string;
  claimNumber?: string;
  damageDate?: string;
}): string {
  return [
    claim.insurerName,
    claim.policyNumber && `Polizzennummer ${claim.policyNumber}`,
    claim.claimNumber && `Schadennummer ${claim.claimNumber}`,
    claim.damageDate && `Schadendatum ${formatDate(claim.damageDate)}`,
  ]
    .filter(Boolean)
    .join(', ');
}
