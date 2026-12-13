/**
 * The 13 statutory public holidays in Austria (Arbeitsruhegesetz). 24 and 31 December are not
 * holidays. Easter Sunday and Whit Sunday are Sundays anyway.
 */

/** Easter Sunday in the Gregorian calendar (anonymous algorithm by Meeus, Jones, Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function plusDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const FIXED: [string, string][] = [
  ['01-01', 'Neujahr'],
  ['01-06', 'Heilige Drei Könige'],
  ['05-01', 'Staatsfeiertag'],
  ['08-15', 'Mariä Himmelfahrt'],
  ['10-26', 'Nationalfeiertag'],
  ['11-01', 'Allerheiligen'],
  ['12-08', 'Mariä Empfängnis'],
  ['12-25', 'Christtag'],
  ['12-26', 'Stefanitag'],
];
const AFTER_EASTER: [number, string][] = [
  [1, 'Ostermontag'],
  [39, 'Christi Himmelfahrt'],
  [50, 'Pfingstmontag'],
  [60, 'Fronleichnam'],
];

/** Holidays of a year: "2026-12-25" → "Christtag". */
export function austrianHolidays(year: number): Map<string, string> {
  const easter = easterSunday(year);
  return new Map([
    ...FIXED.map(([monthDay, name]): [string, string] => [`${year}-${monthDay}`, name]),
    ...AFTER_EASTER.map(([days, name]): [string, string] => [plusDays(easter, days), name]),
  ]);
}

/** Name of the holiday on a calendar day ("YYYY-MM-DD"), if it is one. */
export function holidayOn(day: string): string | undefined {
  return austrianHolidays(Number(day.slice(0, 4))).get(day);
}
