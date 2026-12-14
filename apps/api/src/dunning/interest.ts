import { addDays, validOn } from '../time.js';

/** Statutory delay interest between a business and a consumer: 4 % a year. */
export const CONSUMER_RATE_BASIS_POINTS = 400;
/** Between businesses: base rate plus 9.2 percentage points (§ 456 UGB). */
export const BUSINESS_MARGIN_BASIS_POINTS = 920;
/** Lump sum for recovery costs between businesses (§ 458 UGB). */
export const LUMP_SUM_CENTS = 4000;

const DAYS_PER_YEAR = 365;

export interface InterestSegment {
  /** First and last day of the segment, "YYYY-MM-DD", both counted */
  from: string;
  until: string;
  days: number;
  principalCents: number;
  rateBasisPoints: number;
  cents: number;
}

export interface BaseRate {
  validFrom: string;
  basisPoints: number;
}

/** Half and round half up; integers only (CLAUDE.md, rule 8). */
function divideRounded(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** For a business the base rate of the first day of the half-year counts (§ 456 UGB). */
export function rateOn(day: string, consumer: boolean, baseRates: readonly BaseRate[]): number {
  if (consumer) return CONSUMER_RATE_BASIS_POINTS;
  const halfYear = `${day.slice(0, 4)}-${Number(day.slice(5, 7)) <= 6 ? '01-01' : '07-01'}`;
  return (validOn(baseRates, halfYear)?.basisPoints ?? 0) + BUSINESS_MARGIN_BASIS_POINTS;
}

/**
 * Delay interest from the day after the due date until `until`, both counted, on what was still
 * open at the start of each day. A payment counts from its day on. Days with the same amount and
 * rate form one segment, each rounded to whole cents; the total is the sum of the segments, so a
 * letter adds up. One day is a 365th of a year.
 */
export function delayInterest(input: {
  grossCents: number;
  dueDate: string;
  until: string;
  payments: readonly { paidOn: string; amountCents: number }[];
  consumer: boolean;
  baseRates: readonly BaseRate[];
}): { segments: InterestSegment[]; cents: number } {
  const segments: InterestSegment[] = [];
  for (let day = addDays(input.dueDate, 1); day <= input.until; day = addDays(day, 1)) {
    const paid = input.payments
      .filter((payment) => payment.paidOn <= day)
      .reduce((sum, payment) => sum + payment.amountCents, 0);
    const principalCents = input.grossCents - paid;
    if (principalCents <= 0) break;
    const rateBasisPoints = rateOn(day, input.consumer, input.baseRates);
    const last = segments.at(-1);
    if (
      last &&
      last.principalCents === principalCents &&
      last.rateBasisPoints === rateBasisPoints &&
      addDays(last.until, 1) === day
    ) {
      last.until = day;
      last.days += 1;
    } else {
      segments.push({ from: day, until: day, days: 1, principalCents, rateBasisPoints, cents: 0 });
    }
  }
  for (const segment of segments) {
    segment.cents = divideRounded(
      segment.principalCents * segment.rateBasisPoints * segment.days,
      10_000 * DAYS_PER_YEAR,
    );
  }
  const kept = segments.filter((segment) => segment.rateBasisPoints > 0);
  return { segments: kept, cents: kept.reduce((sum, segment) => sum + segment.cents, 0) };
}
