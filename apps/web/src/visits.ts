import type { components } from '@kanalcrm/contracts';

export type Visit = components['schemas']['Visit'];
export type VisitInput = components['schemas']['VisitInput'];
export type Team = components['schemas']['Team'];
export type TeamInput = components['schemas']['TeamInput'];
export type TechnicianRef = components['schemas']['TechnicianRef'];

export const VISIT_FIELD_LABELS: Record<string, string> = {
  plannedStart: 'Beginn',
  durationMinutes: 'Dauer',
  crew: 'Besetzung',
  leadTechnician: 'Einsatzleiter',
  notes: 'Hinweis',
};

export type VisitBilling = components['schemas']['VisitBilling'];
export type VisitBillingInput = components['schemas']['VisitBillingInput'];
export type CustomLineItem = components['schemas']['CustomLineItem'];

export const OUTCOME_LABELS: Record<NonNullable<VisitBilling['outcome']>, string> = {
  success: 'Erfolg',
  no_success: 'Kein Erfolg',
};
