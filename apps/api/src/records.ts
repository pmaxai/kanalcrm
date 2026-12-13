/** Helpers shared by all record types (customers, properties, later jobs). */

/** Copies only given values, so optional fields stay absent instead of null. */
export function present<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== null && entry !== undefined),
  ) as T;
}

/** What the audit log keeps of a record: the data, not the bookkeeping. */
export function snapshot(record: object): Record<string, unknown> {
  const {
    version: _version,
    updatedAt: _updatedAt,
    createdAt: _createdAt,
    ...data
  } = record as Record<string, unknown>;
  return data;
}

/** Changed top-level fields with before and after, for the audit log. */
export function differences(before: object, after: object): Record<string, unknown> {
  const old = snapshot(before);
  const now = snapshot(after);
  const changes: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(old), ...Object.keys(now)])) {
    if (JSON.stringify(old[key]) !== JSON.stringify(now[key])) {
      changes[key] = { before: old[key] ?? null, after: now[key] ?? null };
    }
  }
  return changes;
}

/** Escapes % and _ so search terms match literally. */
export const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** Search input → up to ten lower-case words; separators and stray punctuation are dropped. */
export function searchTerms(q: string | undefined): string[] {
  return (q ?? '')
    .toLowerCase()
    .split(/[\s,;/]+/)
    .map((term) => term.replace(/^[-().]+|[-().]+$/g, ''))
    .filter((term) => term.length > 0)
    .slice(0, 10);
}
