import type { components } from '@kanalcrm/contracts';

export type Mail = components['schemas']['Mail'];
export type MailKind = components['schemas']['MailKind'];
export type MailStatus = components['schemas']['MailStatus'];

export const MAIL_KIND_LABELS: Record<MailKind, string> = {
  invoice: 'Rechnung',
  cancellation_invoice: 'Stornorechnung',
};

export const MAIL_STATUS_LABELS: Record<MailStatus, string> = {
  queued: 'Wartet auf Versand',
  sending: 'Wird gesendet',
  sent: 'Gesendet',
  failed: 'Fehlgeschlagen',
};

/** Still on its way: the list asks again until it is sent or has failed. */
export const isPending = (mail: Mail) => mail.status === 'queued' || mail.status === 'sending';
