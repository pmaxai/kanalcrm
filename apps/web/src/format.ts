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
