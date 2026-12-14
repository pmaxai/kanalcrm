import type { components } from '@kanalcrm/contracts';
import { formatPhone } from '../phone.js';

type Seller = components['schemas']['InvoiceSeller'];

export const MAIL_KINDS = [
  'invoice',
  'cancellation_invoice',
  'visit_planned',
  'visit_changed',
  'visit_cancelled',
] as const;
export type MailKind = (typeof MAIL_KINDS)[number];

export interface MailTemplate {
  subject: string;
  body: string;
}

const APPOINTMENT: Record<string, string> = {
  anrede: 'Anrede, z. B. „Sehr geehrte Frau Mag. Musterfrau“ oder „Guten Tag …“',
  termin: 'Termin, z. B. „Dienstag, 15.12.2026, 08:00 bis 09:00 Uhr“',
  datum: 'Tag des Termins, z. B. 15.12.2026',
  leistungsort: 'Adresse des Einsatzes',
  auftragsnummer: 'Auftragsnummer, z. B. A-2026-0001',
};

/** Placeholders each kind of mail knows, with what they stand for. */
export const PLACEHOLDERS: Record<MailKind, Record<string, string>> = {
  invoice: {
    anrede: 'Anrede, z. B. „Sehr geehrte Frau Mag. Musterfrau“',
    rechnungsnummer: 'Rechnungsnummer, z. B. 2026-0001',
    rechnungsdatum: 'Rechnungsdatum',
    betrag: 'Gesamtbetrag, z. B. 310,90 €',
    faellig: 'Fälligkeitsdatum',
    leistungsdatum: 'Datum des Einsatzes',
    leistungsort: 'Adresse des Einsatzes',
    auftragsnummer: 'Auftragsnummer, z. B. A-2026-0001',
  },
  cancellation_invoice: {
    anrede: 'Anrede, z. B. „Sehr geehrte Frau Mag. Musterfrau“',
    rechnungsnummer: 'Nummer der Stornorechnung',
    stornierte_rechnung: 'Nummer der aufgehobenen Rechnung',
    rechnungsdatum: 'Datum der Stornorechnung',
    auftragsnummer: 'Auftragsnummer, z. B. A-2026-0001',
  },
  visit_planned: APPOINTMENT,
  visit_changed: {
    ...APPOINTMENT,
    termin: 'Neuer Termin, z. B. „Dienstag, 15.12.2026, 08:00 bis 09:00 Uhr“',
    alter_termin: 'Bisheriger Termin, wie zuletzt mitgeteilt',
  },
  visit_cancelled: { ...APPOINTMENT, termin: 'Abgesagter Termin' },
};

/** Short standard texts; the signature of the legal entity follows below the text. */
export const DEFAULT_TEMPLATES: Record<MailKind, MailTemplate> = {
  invoice: {
    subject: 'Rechnung {rechnungsnummer}',
    body: [
      '{anrede},',
      '',
      'anbei erhalten Sie unsere Rechnung {rechnungsnummer} über {betrag} für den Einsatz am {leistungsdatum} in {leistungsort}.',
      '',
      'Bitte überweisen Sie den Betrag bis {faellig}. Am einfachsten geht das mit dem QR-Code auf der Rechnung in Ihrer Banking-App.',
      '',
      'Vielen Dank für Ihren Auftrag!',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  cancellation_invoice: {
    subject: 'Stornorechnung {rechnungsnummer} zu Rechnung {stornierte_rechnung}',
    body: [
      '{anrede},',
      '',
      'anbei erhalten Sie die Stornorechnung {rechnungsnummer}. Sie hebt unsere Rechnung {stornierte_rechnung} vollständig auf.',
      '',
      'Bei Fragen antworten Sie einfach auf diese E-Mail.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  visit_planned: {
    subject: 'Terminbestätigung für {datum} – Auftrag {auftragsnummer}',
    body: [
      '{anrede},',
      '',
      'wir bestätigen Ihren Termin:',
      '',
      '{termin}',
      '{leistungsort}',
      '',
      'Falls der Termin nicht passt, rufen Sie uns bitte an oder antworten Sie auf diese E-Mail.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  visit_changed: {
    subject: 'Neuer Termin am {datum} – Auftrag {auftragsnummer}',
    body: [
      '{anrede},',
      '',
      'Ihr Termin hat sich geändert. Statt {alter_termin} kommen wir:',
      '',
      '{termin}',
      '{leistungsort}',
      '',
      'Falls der neue Termin nicht passt, rufen Sie uns bitte an oder antworten Sie auf diese E-Mail.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  visit_cancelled: {
    subject: 'Termin am {datum} abgesagt – Auftrag {auftragsnummer}',
    body: [
      '{anrede},',
      '',
      'der Termin {termin} in {leistungsort} ist abgesagt.',
      '',
      'Für einen neuen Termin rufen Sie uns bitte an oder antworten Sie auf diese E-Mail.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
};

/** Replaces {placeholder} with its value; anything unknown stays as written. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{([a-z_]+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? (values[key] ?? match) : match,
  );
}

/** Placeholders a text uses that the kind does not know. */
export function unknownPlaceholders(kind: MailKind, text: string): string[] {
  const known = PLACEHOLDERS[kind];
  const used = [...text.matchAll(/\{([^{}\s]*)\}/g)].map((match) => match[1] ?? '');
  return [...new Set(used.filter((key) => !Object.hasOwn(known, key)))];
}

const SALUTATIONS: Record<string, string> = {
  ms: 'Sehr geehrte Frau',
  mr: 'Sehr geehrter Herr',
};

/** "Sehr geehrte Frau Mag. Musterfrau"; companies and associations get the plural form. */
export function greeting(customer: {
  type: string;
  salutation: string | null;
  title: string | null;
  first_name: string | null;
  last_name: string | null;
}): string {
  if (customer.type !== 'private') return 'Sehr geehrte Damen und Herren';
  const formal = customer.salutation ? SALUTATIONS[customer.salutation] : undefined;
  if (formal && customer.last_name) {
    return [formal, customer.title, customer.last_name].filter(Boolean).join(' ');
  }
  const name = [customer.first_name, customer.last_name].filter(Boolean).join(' ');
  return name ? `Guten Tag ${name}` : 'Guten Tag';
}

/**
 * Signature below every mail, from the legal entity: name, address, how to reach it and, where
 * registered, the company register details that business mail must carry (§ 14 UGB).
 */
export function signature(seller: Seller): string {
  const { address } = seller;
  const register = seller.companyRegisterNumber
    ? [seller.companyRegisterNumber, seller.companyRegisterCourt].filter(Boolean).join(', ')
    : undefined;
  return [
    seller.name,
    `${address.street}, ${address.postalCode} ${address.city}`,
    seller.phone ? `Tel. ${formatPhone(seller.phone)}` : undefined,
    [seller.email, seller.website].filter(Boolean).join(' · ') || undefined,
    [register, seller.vatId ? `UID ${seller.vatId}` : undefined].filter(Boolean).join(' · ') ||
      undefined,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Subject and text of one mail: the template filled in, the signature below. */
export function compose(
  template: MailTemplate,
  values: Readonly<Record<string, string>>,
  seller: Seller,
): MailTemplate {
  return {
    subject: fill(template.subject, values).replace(/\s+/g, ' ').trim(),
    body: `${fill(template.body, values).trimEnd()}\n\n${signature(seller)}\n`,
  };
}
