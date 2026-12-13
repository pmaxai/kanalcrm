import type { components } from '@kanalcrm/contracts';
import { viennaToday } from './viennaTime';

export type PriceList = components['schemas']['PriceList'];
export type PriceListInput = components['schemas']['PriceListInput'];
export type PriceListPeriod = components['schemas']['PriceListPeriod'];

/** Preise der Website (Konzept, Stand 13.12.2026) als Vorschlag für eine neue Preisliste. */
export function websitePrices(validFrom = viennaToday()): PriceListPeriod {
  return {
    validFrom,
    flatRateCents: 18500,
    includedMinutes: 30,
    includedKilometers: 20,
    noSuccessCents: 7500,
    extraQuarterHourCents: 3450,
    perKilometerCents: 280,
    surchargePercent: 70,
    nightStart: '18:00',
    nightEnd: '07:00',
  };
}

export const MONEY_FIELDS = [
  ['flatRateCents', 'Fixpreis'],
  ['noSuccessCents', 'Kein Erfolg'],
  ['extraQuarterHourCents', 'Weitere Viertelstunde'],
  ['perKilometerCents', 'Je Kilometer'],
] as const;
