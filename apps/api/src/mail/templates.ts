import type { components } from '@kanalcrm/contracts';
import { formatPhone } from '../phone.js';

type Seller = components['schemas']['InvoiceSeller'];

export const MAIL_KINDS = [
  'invoice',
  'collective_invoice',
  'cancellation_invoice',
  'visit_planned',
  'visit_changed',
  'visit_cancelled',
  'reminder',
  'first_dunning',
  'second_dunning',
  'damage_report',
  'video_share',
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

const DUNNING: Record<string, string> = {
  anrede: 'Anrede, z. B. „Sehr geehrte Frau Mag. Musterfrau“',
  rechnungsnummer: 'Rechnungsnummer, z. B. 2026-0001',
  rechnungsdatum: 'Rechnungsdatum',
  faellig: 'Fälligkeitsdatum der Rechnung',
  offen: 'Offener Rechnungsbetrag',
  zinsen: 'Verzugszinsen',
  pauschale: 'Pauschale für Betreibungskosten',
  gesamt: 'Gesamtbetrag der Mahnung',
  frist: 'Neue Zahlungsfrist',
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
    versicherung:
      'Bei einem Versicherungsfall ein Absatz mit Versicherer, Polizzen- und Schadennummer zum Einreichen, sonst leer',
  },
  collective_invoice: {
    anrede: 'Anrede, z. B. „Sehr geehrte Damen und Herren“',
    rechnungsnummer: 'Rechnungsnummer, z. B. 2026-0001',
    rechnungsdatum: 'Rechnungsdatum',
    betrag: 'Gesamtbetrag, z. B. 1.234,50 €',
    faellig: 'Fälligkeitsdatum',
    abrechnungsmonat: 'Abrechnungsmonat, z. B. Dezember 2026',
    einsaetze: 'Anzahl der Einsätze, z. B. 3',
    leistungsort: 'Adresse des Objekts',
    auftragsnummern: 'Auftragsnummern der Einsätze, z. B. A-2026-0001, A-2026-0004',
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
  reminder: DUNNING,
  first_dunning: DUNNING,
  second_dunning: DUNNING,
  damage_report: {
    anrede: 'Anrede; beim Versicherer „Sehr geehrte Damen und Herren“',
    auftragsnummer: 'Auftragsnummer, z. B. A-2026-0001',
    leistungsdatum: 'Datum des Einsatzes',
    leistungsort: 'Adresse des Einsatzes',
    schaden: 'Bei einem Versicherungsfall „ – Schadennummer …“ für den Betreff, sonst leer',
    versicherung:
      'Bei einem Versicherungsfall ein Absatz mit Versicherer, Polizzen- und Schadennummer, sonst leer',
    fassung: 'Fassung des Schadensberichts, z. B. 2',
  },
  video_share: {
    anrede:
      'Anrede; beim Versicherer und bei einer anderen Adresse „Sehr geehrte Damen und Herren“',
    auftragsnummer: 'Auftragsnummer, z. B. A-2026-0001',
    leistungsdatum: 'Datum des Einsatzes',
    leistungsort: 'Adresse des Einsatzes',
    link: 'Adresse der Seite mit den Videos',
    gueltig_bis: 'Letzter Tag, an dem der Link geht, z. B. 13.01.2027',
    videos: 'Anzahl, z. B. „2 Videos“',
  },
};

/** Short standard texts; the signature of the legal entity follows below the text. */
export const DEFAULT_TEMPLATES: Record<MailKind, MailTemplate> = {
  video_share: {
    subject: 'Videos zu Auftrag {auftragsnummer}',
    body: [
      '{anrede},',
      '',
      'unter folgendem Link finden Sie {videos} der Kanalkamera vom Einsatz am {leistungsdatum} in {leistungsort}:',
      '',
      '{link}',
      '',
      'Der Link gilt bis {gueltig_bis}. Sie können die Videos dort ansehen und herunterladen.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  damage_report: {
    subject: 'Schadensbericht zu Auftrag {auftragsnummer}{schaden}',
    body: [
      '{anrede},',
      '',
      'anbei erhalten Sie den Schadensbericht zum Einsatz am {leistungsdatum} in {leistungsort} (Fassung {fassung}).{versicherung}',
      '',
      'Die Fotos im Bericht sind verkleinert. Die Originale mit Prüfsumme bewahren wir auf und senden sie Ihnen auf Anfrage.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  invoice: {
    subject: 'Rechnung {rechnungsnummer}',
    body: [
      '{anrede},',
      '',
      'anbei erhalten Sie unsere Rechnung {rechnungsnummer} über {betrag} für den Einsatz am {leistungsdatum} in {leistungsort}.{versicherung}',
      '',
      'Bitte überweisen Sie den Betrag bis {faellig}. Am einfachsten geht das mit dem QR-Code auf der Rechnung in Ihrer Banking-App.',
      '',
      'Vielen Dank für Ihren Auftrag!',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  collective_invoice: {
    subject: 'Sammelrechnung {rechnungsnummer} für {abrechnungsmonat}',
    body: [
      '{anrede},',
      '',
      'anbei erhalten Sie unsere Sammelrechnung {rechnungsnummer} über {betrag} für {einsaetze} Einsätze im {abrechnungsmonat} in {leistungsort}.',
      '',
      'Bitte überweisen Sie den Betrag bis {faellig}. Am einfachsten geht das mit dem QR-Code auf der Rechnung in Ihrer Banking-App.',
      '',
      'Vielen Dank für Ihre Aufträge!',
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
  reminder: {
    subject: 'Zahlungserinnerung zu Rechnung {rechnungsnummer}',
    body: [
      '{anrede},',
      '',
      'sicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung {rechnungsnummer} vom {rechnungsdatum} war am {faellig} fällig und ist mit {offen} noch offen. Bitte überweisen Sie den Betrag bis {frist}. Die Zahlungserinnerung und die Rechnung finden Sie im Anhang.',
      '',
      'Hat sich Ihre Zahlung mit dieser E-Mail überschnitten, betrachten Sie sie bitte als gegenstandslos.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  first_dunning: {
    subject: '1. Mahnung zu Rechnung {rechnungsnummer}',
    body: [
      '{anrede},',
      '',
      'unsere Rechnung {rechnungsnummer} vom {rechnungsdatum} ist trotz Zahlungserinnerung noch offen. Mit Verzugszinsen und Kosten sind jetzt {gesamt} zu zahlen. Bitte überweisen Sie den Betrag bis {frist}. Die Mahnung mit allen Beträgen und die Rechnung finden Sie im Anhang.',
      '',
      'Mit freundlichen Grüßen',
    ].join('\n'),
  },
  second_dunning: {
    subject: '2. Mahnung zu Rechnung {rechnungsnummer}',
    body: [
      '{anrede},',
      '',
      'unsere Rechnung {rechnungsnummer} vom {rechnungsdatum} ist trotz Zahlungserinnerung und 1. Mahnung noch offen. Bitte überweisen Sie {gesamt} bis spätestens {frist}. Danach müssen wir die Forderung an ein Inkassobüro oder einen Anwalt übergeben, wodurch weitere Kosten entstehen können. Die Mahnung und die Rechnung finden Sie im Anhang.',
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
