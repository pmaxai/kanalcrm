/** Calendar in Vienna: stored instants are UTC, days and years count in Europe/Vienna (CLAUDE.md, rule 9). */

const viennaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Instant → calendar day in Vienna, "2026-12-31". */
export function viennaDate(instant: Date): string {
  return viennaDay.format(instant);
}

/** Instant → calendar year in Vienna. */
export function viennaYear(instant: Date): number {
  return Number(viennaDate(instant).slice(0, 4));
}

/** The entry in force on a day: the last one with validFrom on or before it. */
export function validOn<T extends { validFrom: string }>(
  periods: readonly T[],
  day: string,
): T | undefined {
  return [...periods]
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    .filter((period) => period.validFrom <= day)
    .at(-1);
}

/** Calendar days: "2026-12-14", 14 → "2026-12-28". */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
