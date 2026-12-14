import type { components } from '@kanalcrm/contracts';
import { formatEuro } from './money';
import type { Role } from './roles';

export type SmallBusinessLimit = components['schemas']['SmallBusinessLimit'];
export type ExternalRevenue = components['schemas']['ExternalRevenue'];

/** Wer den Jahresumsatz sieht (Vertrag: x-roles von /small-business-limits). */
export const LIMIT_VIEWERS: Role[] = ['accounting', 'management', 'admin'];

/** Anteil an der Grenze in ganzen Prozent, abgerundet: 4.401.090 von 5.500.000 → 80. */
export function shareOfLimit(item: Pick<SmallBusinessLimit, 'totalCents' | 'limitCents'>): number {
  return Math.floor((item.totalCents * 100) / item.limitCents);
}

/** Ab „über der Grenze“ steht die Warnung auf jeder Seite. */
export function isUrgent(item: SmallBusinessLimit): boolean {
  return ['over_limit', 'over_tolerance', 'previous_year_over'].includes(item.level);
}

/** Was die Stufe für Rechnungen bedeutet; ohne Text unter dem Hinweis. */
export function limitMessage(item: SmallBusinessLimit): string | undefined {
  const { year } = item;
  switch (item.level) {
    case 'below':
      return undefined;
    case 'notice':
      return `Der Jahresumsatz ${year} liegt bei ${shareOfLimit(item)} % der Kleinunternehmergrenze von ${formatEuro(item.limitCents)}.`;
    case 'over_limit':
      return `Der Jahresumsatz ${year} liegt über ${formatEuro(item.limitCents)}: Ab ${year + 1} gilt Umsatzsteuerpflicht. Rechnungen ${year} bleiben bis ${formatEuro(item.toleranceCents)} steuerfrei, darüber stellt das CRM keine Rechnung ohne Umsatzsteuer aus. Bitte beim Rechtsträger die Regelbesteuerung ab 01.01.${year + 1} eintragen und mit dem Steuerberater abstimmen.`;
    case 'over_tolerance':
      return `Der Jahresumsatz ${year} liegt über ${formatEuro(item.toleranceCents)}: Jeder weitere Umsatz ist umsatzsteuerpflichtig, Rechnungen ohne Umsatzsteuer stellt das CRM nicht mehr aus. Bitte beim Rechtsträger die Regelbesteuerung eintragen und mit dem Steuerberater abstimmen.`;
    case 'previous_year_over':
      return `${year - 1} lag der Jahresumsatz über ${formatEuro(item.limitCents)}: ${year} gilt keine Kleinunternehmerregelung, Rechnungen ohne Umsatzsteuer stellt das CRM nicht aus. Bitte beim Rechtsträger die Regelbesteuerung ab 01.01.${year} eintragen und mit dem Steuerberater abstimmen.`;
  }
}
