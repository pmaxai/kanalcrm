import type { components } from '@kanalcrm/contracts';

export type AccountingExport = components['schemas']['AccountingExport'];
export type AccountingExportPending = components['schemas']['AccountingExportPending'];
export type ExportSettings = components['schemas']['ExportSettings'];

const MONTHS = [
  'Jänner',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** "2027-01" → "Jänner 2027" */
export function monthLabel(month: string): string {
  const [year, number] = month.split('-');
  return `${MONTHS[Number(number) - 1] ?? month} ${year}`;
}

/** The month of a date and the months before it, newest first: "2027-01-12" → "2027-01", "2026-12", … */
export function monthsUpTo(date: string, count: number): string[] {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return Array.from({ length: count }, (_, back) => {
    const index = year * 12 + (month - 1) - back;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  });
}

/** File name the server gives the ZIP of an export. */
export function exportFileName(month: string): string {
  return `Export-Steuerberater-${month}.zip`;
}

export const EXPORT_ACCOUNT_FIELDS: [keyof ExportSettings, string, string][] = [
  ['customerAccount', 'Sammelkonto Kunden', 'Debitor für alle Kunden'],
  ['revenueAccount', 'Erlöskonto mit Umsatzsteuer', 'Rechnungen mit 20 %'],
  ['revenueAccountExempt', 'Erlöskonto steuerfrei', 'Rechnungen als Kleinunternehmer'],
  ['bankAccount', 'Bankkonto', 'Zahlungseingänge'],
  ['taxCode', 'Steuercode mit Umsatzsteuer', 'BMD-Steuercode für 20 %'],
  ['taxCodeExempt', 'Steuercode steuerfrei', 'BMD-Steuercode als Kleinunternehmer'],
];
