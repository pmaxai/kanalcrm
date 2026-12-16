import type { components } from '@kanalcrm/contracts';
import { isoToVienna } from './viennaTime';

export type Visit = components['schemas']['Visit'];
export type VisitInput = components['schemas']['VisitInput'];
export type Team = components['schemas']['Team'];
export type TeamInput = components['schemas']['TeamInput'];
export type TechnicianRef = components['schemas']['TechnicianRef'];
export type VisitProgress = components['schemas']['VisitProgress'];
export type VisitProgressStep = components['schemas']['VisitProgressStepName'];
export type VisitRoute = components['schemas']['VisitRoute'];

const NOT_POSSIBLE: Record<NonNullable<VisitRoute['reason']>, string> = {
  property_not_located: 'Das Objekt ist nicht im Adressregister.',
  start_not_located: 'Der Startpunkt ist nicht im Adressregister.',
  no_route: 'Keine Straßenverbindung gefunden.',
};

/** Kilometer laut Routendienst, z. B. „24 km ab Firmensitz Moosbrunn“, sonst was fehlt. */
export function routeText(route: VisitRoute): string {
  if (route.status === 'calculated') return `${route.distanceKm ?? 0} km ab ${route.from}`;
  if (route.status === 'pending') return `Kilometer ab ${route.from} werden berechnet.`;
  return `Kilometer ab ${route.from} lassen sich nicht berechnen. ${NOT_POSSIBLE[route.reason ?? 'no_route']}`;
}

export const PROGRESS_LABELS: Record<VisitProgressStep, string> = {
  en_route: 'unterwegs',
  on_site: 'vor Ort',
  completed: 'abgeschlossen',
};

/** Letzte Statusmeldung der Techniker, z. B. „Vor Ort seit 08:05 (Anna Technikerin)“. */
export function progressText(progress: VisitProgress): string | undefined {
  const step = (
    { en_route: progress.enRoute, on_site: progress.onSite, completed: progress.completed } as const
  )[progress.state as VisitProgressStep];
  if (!step) return undefined;
  const time = isoToVienna(step.at).time;
  const who = step.reportedBy.displayName;
  if (progress.state === 'en_route') return `Unterwegs seit ${time} (${who})`;
  if (progress.state === 'on_site') return `Vor Ort seit ${time} (${who})`;
  return `Abgeschlossen um ${time} (${who})`;
}

export const VISIT_FIELD_LABELS: Record<string, string> = {
  plannedStart: 'Beginn',
  durationMinutes: 'Dauer',
  crew: 'Besetzung',
  leadTechnician: 'Einsatzleiter',
  notes: 'Hinweis',
  startSite: 'Startpunkt',
};

export type VisitBilling = components['schemas']['VisitBilling'];
export type VisitBillingInput = components['schemas']['VisitBillingInput'];
export type CustomLineItem = components['schemas']['CustomLineItem'];

export const OUTCOME_LABELS: Record<NonNullable<VisitBilling['outcome']>, string> = {
  success: 'Erfolg',
  no_success: 'Kein Erfolg',
};
