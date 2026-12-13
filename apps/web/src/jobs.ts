import type { components } from '@kanalcrm/contracts';

export type Job = components['schemas']['Job'];
export type JobInput = components['schemas']['JobInput'];
export type JobSummary = components['schemas']['JobSummary'];
export type JobStatus = components['schemas']['JobStatus'];
export type Urgency = components['schemas']['Urgency'];
export type ProblemArea = components['schemas']['ProblemArea'];
export type JobChannel = components['schemas']['JobChannel'];
export type JobHistoryEntry = components['schemas']['JobHistoryEntry'];
export type PropertyRef = components['schemas']['PropertyRef'];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  open: 'Offen',
  scheduled: 'Geplant',
  in_progress: 'In Arbeit',
  done: 'Erledigt',
  invoiced: 'Verrechnet',
  cancelled: 'Storniert',
};

/** Aktive Aufträge: noch nicht verrechnet und nicht storniert. */
export const ACTIVE_STATUSES: JobStatus[] = ['open', 'scheduled', 'in_progress', 'done'];

export const URGENCY_LABELS: Record<Urgency, string> = {
  emergency: 'Notfall',
  today: 'Heute',
  normal: 'Normal',
};

export const PROBLEM_LABELS: Record<ProblemArea, string> = {
  kitchen: 'Küche',
  bathroom: 'Bad',
  toilet: 'WC',
  garden: 'Garten',
  other: 'Sonstiges',
};

export const CHANNEL_LABELS: Record<JobChannel, string> = {
  phone: 'Telefon',
  email: 'E-Mail',
  website: 'Website',
  on_site: 'Vor Ort',
};

/** Wie am Server; die Knöpfe zeigen nur, was der Server erlaubt. */
export const TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  open: ['scheduled', 'in_progress', 'done', 'cancelled'],
  scheduled: ['open', 'in_progress', 'done', 'cancelled'],
  in_progress: ['scheduled', 'done', 'cancelled'],
  done: ['in_progress', 'cancelled'],
  invoiced: [],
  cancelled: ['open'],
};

export const TRANSITION_LABELS: Record<JobStatus, string> = {
  open: 'Wieder öffnen',
  scheduled: 'Einplanen',
  in_progress: 'In Arbeit setzen',
  done: 'Als erledigt markieren',
  invoiced: 'Verrechnen',
  cancelled: 'Stornieren',
};

export const EDITABLE_STATUSES: JobStatus[] = ACTIVE_STATUSES;

/** Feldnamen im Verlauf. */
export const JOB_FIELD_LABELS: Record<string, string> = {
  legalEntity: 'Rechtsträger',
  client: 'Auftraggeber',
  billTo: 'Rechnungsempfänger',
  property: 'Objekt',
  unit: 'Einheit',
  siteContact: 'Ansprechpartner vor Ort',
  problemArea: 'Problem',
  description: 'Beschreibung',
  urgency: 'Dringlichkeit',
  channel: 'Herkunft',
  purchaseOrderNumber: 'Bestellnummer',
  notes: 'Notizen',
};
