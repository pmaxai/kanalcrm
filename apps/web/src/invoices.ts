import type { components } from '@kanalcrm/contracts';

export type Invoice = components['schemas']['Invoice'];
export type InvoiceSummary = components['schemas']['InvoiceSummary'];
export type InvoiceStatus = components['schemas']['InvoiceStatus'];
export type InvoiceKind = components['schemas']['InvoiceKind'];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  issued: 'Ausgestellt',
  cancelled: 'Storniert',
};

export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = {
  invoice: 'Rechnung',
  cancellation: 'Stornorechnung',
};

/** "AT611904300234573201" → "AT61 1904 3002 3457 3201" */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})/g, '$1 ').trim();
}
