import type { components } from '@kanalcrm/contracts';

export type Invoice = components['schemas']['Invoice'];
export type InvoiceSummary = components['schemas']['InvoiceSummary'];
export type InvoiceStatus = components['schemas']['InvoiceStatus'];
export type InvoiceKind = components['schemas']['InvoiceKind'];

export type Payment = components['schemas']['Payment'];
export type PaymentStatus = components['schemas']['PaymentStatus'];

export type ReviewRule = components['schemas']['ReviewRule'];
export type ReviewRuleKey = components['schemas']['ReviewRuleKey'];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  in_review: 'Im Prüfkorb',
  issued: 'Ausgestellt',
  cancelled: 'Storniert',
  discarded: 'Verworfen',
};

export const REVIEW_RULE_LABELS: Record<ReviewRuleKey, string> = {
  amount_threshold: 'Gesamtbetrag ab Schwellwert',
  custom_items: 'Freie Positionen mit Preis von Hand',
  collective_invoice: 'Kunde mit Sammelrechnung',
  purchase_order_missing: 'Verpflichtende Bestellnummer fehlt',
  no_success_with_items: '„Kein Erfolg“ zusammen mit freien Positionen',
};

/** "Rechnung 2026-0001", "Stornorechnung 2026-0002" or "Rechnungsentwurf" without a number. */
export function invoiceTitle(invoice: {
  kind: InvoiceKind;
  number?: string;
  billingMonth?: string;
}): string {
  if (!invoice.number) return 'Rechnungsentwurf';
  const label =
    invoice.kind === 'invoice' && invoice.billingMonth
      ? 'Sammelrechnung'
      : INVOICE_KIND_LABELS[invoice.kind];
  return `${label} ${invoice.number}`;
}

export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = {
  invoice: 'Rechnung',
  cancellation: 'Stornorechnung',
};

/** "AT611904300234573201" → "AT61 1904 3002 3457 3201" */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})/g, '$1 ').trim();
}

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  open: 'Offen',
  partially_paid: 'Teilweise bezahlt',
  paid: 'Bezahlt',
  overpaid: 'Überzahlt',
};
