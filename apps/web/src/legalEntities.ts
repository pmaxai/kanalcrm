import type { components } from '@kanalcrm/contracts';

export type LegalEntity = components['schemas']['LegalEntity'];
export type LegalEntityInput = components['schemas']['LegalEntityInput'];
export type LegalForm = components['schemas']['LegalForm'];
export type VatStatus = components['schemas']['VatStatus'];

export const LEGAL_FORMS: readonly LegalForm[] = [
  'sole_proprietorship',
  'registered_sole_proprietorship',
  'limited_company',
  'general_partnership',
  'limited_partnership',
];

export const LEGAL_FORM_LABELS: Record<LegalForm, string> = {
  sole_proprietorship: 'Einzelunternehmen',
  registered_sole_proprietorship: 'Eingetragenes Einzelunternehmen (e.U.)',
  limited_company: 'GmbH',
  general_partnership: 'OG',
  limited_partnership: 'KG',
};

export const VAT_STATUS_LABELS: Record<VatStatus | 'none', string> = {
  small_business: 'Kleinunternehmer',
  standard: 'Regelbesteuerung',
  none: 'Noch kein Status gültig',
};

/** "AT611904300234573201" → "AT61 1904 3002 3457 3201" */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}

/** "2026-01-01" → "01.01.2026" */
export function formatDate(day: string): string {
  const [year, month, date] = day.split('-');
  return `${date}.${month}.${year}`;
}
