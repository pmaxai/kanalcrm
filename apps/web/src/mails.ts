import type { components } from '@kanalcrm/contracts';

export type Mail = components['schemas']['Mail'];
export type MailKind = components['schemas']['MailKind'];
export type MailStatus = components['schemas']['MailStatus'];

export const MAIL_KIND_LABELS: Record<MailKind, string> = {
  invoice: 'Rechnung',
  collective_invoice: 'Sammelrechnung',
  cancellation_invoice: 'Stornorechnung',
  visit_planned: 'Terminbestätigung',
  visit_changed: 'Terminänderung',
  visit_cancelled: 'Terminabsage',
  reminder: 'Zahlungserinnerung',
  first_dunning: '1. Mahnung',
  second_dunning: '2. Mahnung',
  damage_report: 'Schadensbericht',
  video_share: 'Freigabelink auf Videos',
};

export const MAIL_STATUS_LABELS: Record<MailStatus, string> = {
  queued: 'Wartet auf Versand',
  sending: 'Wird gesendet',
  sent: 'Gesendet',
  failed: 'Fehlgeschlagen',
  expired: 'Nicht gesendet',
  superseded: 'Ersetzt',
};

/** Still on its way: the list asks again until it is sent or has failed. */
export const isPending = (mail: Mail) => mail.status === 'queued' || mail.status === 'sending';
