/** Geldbeträge sind ganze Cent (CLAUDE.md, Regel 8); angezeigt wird österreichisch: „1.234,50 €“. */

function grouped(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** 123450 → "1.234,50 €" */
export function formatEuro(cents: number): string {
  const sign = cents < 0 ? '−' : '';
  const absolute = Math.abs(cents);
  return `${sign}${grouped(Math.floor(absolute / 100))},${String(absolute % 100).padStart(2, '0')} €`;
}

/** 18500 → "185,00" für Eingabefelder. */
export function centsToInput(cents: number): string {
  return formatEuro(cents).replace(' €', '');
}

/**
 * "185", "185,5", "1.234,50", "1234,50 €" → Cent. Komma trennt die Cent, Punkte nur Tausender;
 * alles andere (z. B. "12.50") ergibt undefined, damit kein Betrag still falsch gelesen wird.
 */
export function parseEuro(text: string): number | undefined {
  const value = text.replace(/\s|€/g, '');
  const match = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(value);
  if (!match) return undefined;
  const euros = Number((match[1] ?? '').replace(/\./g, ''));
  const cents = Number((match[2] ?? '').padEnd(2, '0'));
  return euros * 100 + cents;
}
