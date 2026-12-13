import type { components } from '@kanalcrm/contracts';
import { holidayOn } from '../holidays.js';

type PriceListPeriod = components['schemas']['PriceListPeriod'];
type LineItem = components['schemas']['LineItem'];
type CustomLineItem = components['schemas']['CustomLineItem'];
type SurchargeReason = components['schemas']['SurchargeReason'];

export interface BillingFacts {
  workStartedAt: Date;
  workEndedAt: Date;
  outcome: 'success' | 'no_success';
  distanceKm: number;
  customItems: CustomLineItem[];
}

export interface Calculation {
  workMinutes: number;
  lineItems: LineItem[];
  netTotalCents: number;
  surcharge?: { percent: number; reasons: SurchargeReason[]; holiday?: string };
}

const MINUTE = 60_000;

const wallClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});

/** Day, time and weekday in Vienna (CLAUDE.md, rule 9). */
function inVienna(instant: Date) {
  const parts = Object.fromEntries(wallClock.formatToParts(instant).map((p) => [p.type, p.value]));
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    sunday: parts.weekday === 'Sun',
  };
}

/** Whether a time "HH:MM" lies in the night window; a window may run over midnight. */
export function atNight(time: string, start: string, end: string): boolean {
  if (start === end) return false;
  return start < end ? time >= start && time < end : time >= start || time < end;
}

/** Percentage of an amount in cents, rounded half up to whole cents (CLAUDE.md, rule 8). */
export function percentOf(cents: number, percent: number): number {
  return Math.floor((cents * percent + 50) / 100);
}

/**
 * Line items of a visit, in the order they appear on the invoice. Only the start of work on site
 * decides the surcharge (PO decision, 13.12.2026).
 */
export function calculate(
  period: PriceListPeriod,
  facts: BillingFacts,
  discountPercent?: number,
): Calculation {
  const workMinutes = Math.max(
    0,
    Math.ceil((facts.workEndedAt.getTime() - facts.workStartedAt.getTime()) / MINUTE),
  );
  const items: LineItem[] = [];
  const add = (kind: LineItem['kind'], description: string, quantity: number, unit: number) =>
    items.push({ kind, description, quantity, unitPriceCents: unit, amountCents: quantity * unit });

  if (facts.outcome === 'success') {
    add(
      'flat_rate',
      `Einsatz zum Fixpreis (inkl. ${period.includedMinutes} Minuten Arbeitszeit und Anfahrt bis ${period.includedKilometers} km)`,
      1,
      period.flatRateCents,
    );
    const quarters = Math.ceil(Math.max(0, workMinutes - period.includedMinutes) / 15);
    if (quarters > 0) {
      add(
        'extra_quarter_hours',
        'Jede weitere angefangene Viertelstunde',
        quarters,
        period.extraQuarterHourCents,
      );
    }
  } else {
    add(
      'no_success',
      `Kein Erfolg (Anfahrt bis ${period.includedKilometers} km)`,
      1,
      period.noSuccessCents,
    );
  }
  const extraKm = Math.max(0, facts.distanceKm - period.includedKilometers);
  if (extraKm > 0) {
    add(
      'mileage',
      `Anfahrt über ${period.includedKilometers} km, je km einfache Strecke`,
      extraKm,
      period.perKilometerCents,
    );
  }
  for (const item of facts.customItems)
    add('custom', item.description, item.quantity, item.unitPriceCents);

  const net = items.reduce((sum, item) => sum + item.amountCents, 0);
  const start = inVienna(facts.workStartedAt);
  const holiday = holidayOn(start.day);
  const reasons: SurchargeReason[] = [];
  if (atNight(start.time, period.nightStart, period.nightEnd)) reasons.push('night');
  if (start.sunday) reasons.push('sunday');
  if (holiday) reasons.push('public_holiday');

  let total = net;
  let surcharge: Calculation['surcharge'];
  if (reasons.length > 0 && period.surchargePercent > 0) {
    const labels = reasons.map((reason) =>
      reason === 'night' ? 'nachts' : reason === 'sunday' ? 'Sonntag' : `Feiertag ${holiday}`,
    );
    const amount = percentOf(net, period.surchargePercent);
    add('surcharge', `Zuschlag ${period.surchargePercent} % (${labels.join(', ')})`, 1, amount);
    total += amount;
    surcharge = { percent: period.surchargePercent, reasons, ...(holiday ? { holiday } : {}) };
  }
  // A customer's discount applies last, on everything including the surcharge.
  if (discountPercent) {
    const amount = percentOf(total, discountPercent);
    add('discount', `Abschlag ${discountPercent} %`, 1, -amount);
    total -= amount;
  }
  return {
    workMinutes,
    lineItems: items,
    netTotalCents: total,
    ...(surcharge ? { surcharge } : {}),
  };
}
