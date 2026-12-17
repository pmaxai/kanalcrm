import { addDays, viennaDate } from '../time.js';

export const VALIDITIES = ['P7D', 'P14D', 'P30D', 'P6M', 'P1Y'] as const;
export type Validity = (typeof VALIDITIES)[number];

/** „30 Tage“, „6 Monate“, for mails and pages. */
export const VALIDITY_LABELS: Record<Validity, string> = {
  P7D: '7 Tage',
  P14D: '14 Tage',
  P30D: '30 Tage',
  P6M: '6 Monate',
  P1Y: '1 Jahr',
};

/** Calendar months: "2026-08-31", 6 → "2027-02-28"; the day stays unless the month is shorter. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const last = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${targetYear}-${pad(targetMonth)}-${pad(Math.min(date, last))}`;
}

/** The last day a link holds, counted in Vienna from the day it is made. */
export function lastDay(validity: Validity, now: Date): string {
  const today = viennaDate(now);
  switch (validity) {
    case 'P7D':
      return addDays(today, 7);
    case 'P14D':
      return addDays(today, 14);
    case 'P30D':
      return addDays(today, 30);
    case 'P6M':
      return addMonths(today, 6);
    case 'P1Y':
      return addMonths(today, 12);
  }
}

const viennaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Vienna',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Midnight at the start of a day in Vienna as an instant; Vienna is UTC+1 or, in summer, UTC+2. */
export function viennaMidnight(day: string): Date {
  for (const offset of ['+01:00', '+02:00']) {
    const candidate = new Date(`${day}T00:00:00${offset}`);
    if (viennaDate(candidate) === day && viennaClock.format(candidate) === '00:00')
      return candidate;
  }
  throw new Error(`Kein Mitternacht in Wien für ${day}`);
}

/** When a link stops working: at the end of its last day in Vienna. */
export function expiryOf(validity: Validity, now: Date): Date {
  return viennaMidnight(addDays(lastDay(validity, now), 1));
}
