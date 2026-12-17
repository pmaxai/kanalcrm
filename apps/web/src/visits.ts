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
export type MediaAsset = components['schemas']['MediaAsset'];
export type VideoShare = components['schemas']['VideoShare'];
export type VideoShareInput = components['schemas']['VideoShareInput'];
export type VideoShareRecipient = components['schemas']['VideoShareRecipient'];
export type VideoShareValidity = components['schemas']['VideoShareValidity'];

/** Gültigkeit eines Freigabelinks, wie das Büro sie wählt. */
export const VIDEO_SHARE_VALIDITIES: Record<VideoShareValidity, string> = {
  P7D: '7 Tage',
  P14D: '14 Tage',
  P30D: '30 Tage',
  P6M: '6 Monate',
  P1Y: '1 Jahr',
};

export const VIDEO_SHARE_STATUS: Record<VideoShare['status'], string> = {
  preparing: 'Videos werden kopiert',
  ready: 'Link geht',
  failed: 'Kopieren fehlgeschlagen',
  revoked: 'Widerrufen',
  expired: 'Abgelaufen',
};
export type MediaPhase = components['schemas']['MediaPhase'];

export const MEDIA_PHASE_LABELS: Record<MediaPhase, string> = {
  before: 'Vorher',
  after: 'Nachher',
};
export type VisitReport = components['schemas']['VisitReport'];
export type DamageReport = components['schemas']['DamageReport'];
export type SignedDocument = components['schemas']['SignedDocument'];
export type LegalText = components['schemas']['LegalText'];
export type LegalTextKind = components['schemas']['LegalTextKind'];
export type LegalTextInput = components['schemas']['LegalTextInput'];

/** So heißen die unterschriebenen Dokumente in der Oberfläche. */
export const DOCUMENT_LABELS: Record<SignedDocument['kind'], string> = {
  work_report: 'Arbeitsbericht',
  order: 'Auftrag mit Preisinfo',
  assignment: 'Abtretungserklärung',
};
export type VisitReportInput = components['schemas']['VisitReportInput'];
export type ReportSide = components['schemas']['ReportSide'];
export type ReportResult = components['schemas']['ReportResult'];
export type ReportCatalog = components['schemas']['ReportCatalog'];
export type ReportCatalogInput = components['schemas']['ReportCatalogInput'];

export const REPORT_SIDE_LABELS: Record<ReportSide, string> = {
  inside: 'Innen',
  outside: 'Außen',
  both: 'Innen und außen',
};

export const REPORT_RESULT_LABELS: Record<ReportResult, string> = {
  resolved: 'Behoben',
  not_resolved: 'Nicht behoben',
  recommendation: 'Empfehlung für weitere Schritte',
};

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
