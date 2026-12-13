/** Termine im Wiener Kalender, unabhängig von der Zeitzone des Browsers (CLAUDE.md, Regel 9). */

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "2026-12-14T07:00:00Z" → { date: "2026-12-14", time: "08:00" } in Wien. */
export function isoToVienna(iso: string): { date: string; time: string } {
  const values = Object.fromEntries(
    parts.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function wallClock(instant: number): number {
  const { date, time } = isoToVienna(new Date(instant).toISOString());
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return Date.UTC(year, month - 1, day, hour, minute);
}

/** Tag und Uhrzeit in Wien → Zeitpunkt in UTC, auch über die Sommerzeit hinweg. */
export function viennaToIso(date: string, time: string): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let instant = wanted - (wallClock(wanted) - wanted);
  instant = wanted - (wallClock(instant) - instant);
  return new Date(instant).toISOString();
}

/** Heute in Wien, "2026-12-13". */
export function viennaToday(now = new Date()): string {
  return isoToVienna(now.toISOString()).date;
}

const dayFormat = new Intl.DateTimeFormat('de-AT', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Europe/Vienna',
});

/** "Mo., 14.12.2026, 08:00–09:30" */
export function formatVisitRange(startIso: string, endIso: string): string {
  return `${dayFormat.format(new Date(startIso))}, ${isoToVienna(startIso).time}–${isoToVienna(endIso).time}`;
}

/** "Mo., 14.12.2026, 08:00" */
export function formatVisitStart(startIso: string): string {
  return `${dayFormat.format(new Date(startIso))}, ${isoToVienna(startIso).time}`;
}

/** Uhrzeiten im 15-Minuten-Raster: "00:00" … "23:45". */
export const QUARTER_TIMES = Array.from({ length: 96 }, (_, index) => {
  const hours = String(Math.floor(index / 4)).padStart(2, '0');
  const minutes = String((index % 4) * 15).padStart(2, '0');
  return `${hours}:${minutes}`;
});

/** 90 → "1:30 h" */
export function formatDuration(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`;
}
