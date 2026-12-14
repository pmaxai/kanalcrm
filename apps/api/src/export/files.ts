import { formatDate } from '../format.js';

/**
 * Files for the tax adviser. CSV as BMD and Excel in Austria read it: semicolon, decimal comma,
 * dates as TT.MM.JJJJ, UTF-8 with byte order mark, lines ending in CR LF.
 */

export interface ExportSettings {
  customerAccount: string;
  revenueAccount: string;
  revenueAccountExempt: string;
  bankAccount: string;
  taxCode: string;
  taxCodeExempt: string;
}

export interface ExportedInvoice {
  number: string;
  kind: 'invoice' | 'cancellation';
  /** Sammelrechnung over several visits */
  collective: boolean;
  issueDate: string;
  serviceDate: string;
  dueDate: string | null;
  customerNumber: number | undefined;
  customerName: string;
  jobNumber: string;
  netCents: number;
  vatCents: number;
  grossCents: number;
  vatPercent: number;
  /** Small business without VAT */
  exempt: boolean;
  cancelsNumber: string | undefined;
}

export interface ExportedPayment {
  paidOn: string;
  invoiceNumber: string;
  customerNumber: number | undefined;
  customerName: string;
  amountCents: number;
  note: string | null;
}

/** 31090 → "310,90", -31090 → "-310,90"; no thousands separator. */
export function amount(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)},${String(absolute % 100).padStart(2, '0')}`;
}

function field(value: string | number | undefined | null): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A CSV file: header, rows, byte order mark, CR LF. */
export function csv(header: string[], rows: (string | number | undefined | null)[][]): string {
  return `\uFEFF${[header, ...rows].map((row) => row.map(field).join(';')).join('\r\n')}\r\n`;
}

const BMD_HEADER = [
  'satzart',
  'konto',
  'gkonto',
  'belegnr',
  'belegdatum',
  'buchdatum',
  'buchsymbol',
  'buchcode',
  'prozent',
  'steuercode',
  'betrag',
  'steuer',
  'text',
  'extbelegnr',
];

/**
 * Booking file in the BMD import format, one line per invoice and per payment, all customers on
 * one collective account:
 * - invoice and cancellation: symbol AR, debit (buchcode 1) on the customer account, gross amount
 *   positive for an invoice and negative for a cancellation, tax with the opposite sign;
 * - payment: symbol BK, credit (buchcode 2) on the customer account against the bank, amount
 *   negative.
 */
export function bmdBookings(
  invoices: readonly ExportedInvoice[],
  payments: readonly ExportedPayment[],
  settings: ExportSettings,
): string {
  const rows = [
    ...invoices.map((invoice) => [
      0,
      settings.customerAccount,
      invoice.exempt ? settings.revenueAccountExempt : settings.revenueAccount,
      invoice.number,
      formatDate(invoice.issueDate),
      formatDate(invoice.issueDate),
      'AR',
      1,
      invoice.vatPercent,
      invoice.exempt ? settings.taxCodeExempt : settings.taxCode,
      amount(invoice.grossCents),
      amount(-invoice.vatCents),
      `${invoice.kind === 'cancellation' ? 'Stornorechnung' : 'Rechnung'} ${invoice.number} ${invoice.customerName}`,
      invoice.number,
    ]),
    ...payments.map((payment) => [
      0,
      settings.customerAccount,
      settings.bankAccount,
      payment.invoiceNumber,
      formatDate(payment.paidOn),
      formatDate(payment.paidOn),
      'BK',
      2,
      '',
      '',
      amount(-payment.amountCents),
      '',
      `Zahlung Rechnung ${payment.invoiceNumber} ${payment.customerName}`,
      payment.invoiceNumber,
    ]),
  ];
  return csv(BMD_HEADER, rows);
}

/** Readable list of the invoices (Rechnungsausgangsbuch). */
export function invoiceBook(invoices: readonly ExportedInvoice[]): string {
  return csv(
    [
      'Rechnungsnummer',
      'Art',
      'Rechnungsdatum',
      'Leistungsdatum',
      'Fällig',
      'Kundennummer',
      'Kunde',
      'Auftrag',
      'Netto',
      'USt-Satz',
      'USt',
      'Brutto',
      'Storniert Rechnung',
    ],
    invoices.map((invoice) => [
      invoice.number,
      invoice.kind === 'cancellation'
        ? 'Stornorechnung'
        : invoice.collective
          ? 'Sammelrechnung'
          : 'Rechnung',
      formatDate(invoice.issueDate),
      formatDate(invoice.serviceDate),
      invoice.dueDate ? formatDate(invoice.dueDate) : '',
      invoice.customerNumber,
      invoice.customerName,
      invoice.jobNumber,
      amount(invoice.netCents),
      `${invoice.vatPercent} %`,
      amount(invoice.vatCents),
      amount(invoice.grossCents),
      invoice.cancelsNumber,
    ]),
  );
}

/** Readable list of the payments. */
export function paymentList(payments: readonly ExportedPayment[]): string {
  return csv(
    ['Zahlungsdatum', 'Rechnungsnummer', 'Kundennummer', 'Kunde', 'Betrag', 'Notiz'],
    payments.map((payment) => [
      formatDate(payment.paidOn),
      payment.invoiceNumber,
      payment.customerNumber,
      payment.customerName,
      amount(payment.amountCents),
      payment.note,
    ]),
  );
}
