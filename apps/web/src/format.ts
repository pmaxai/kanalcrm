/** Formatting for the interface: German (Austria), times in Europe/Vienna (CLAUDE.md, rule 9). */

const dateTime = new Intl.DateTimeFormat('de-AT', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Vienna',
});

/** "2026-12-13T19:15:00Z" → "13.12.2026, 20:15" */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

/** Full name if known, otherwise the username. */
export function displayName(person: { name?: string; username: string }): string {
  return person.name?.trim() || person.username;
}

/** 754 → "12:34", 3725 → "1:02:05" */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** 412345678 → "412,3 MB", decimal megabytes as on the iPhone */
export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toLocaleString('de-AT', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} MB`;
}
