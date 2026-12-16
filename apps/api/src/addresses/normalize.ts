/**
 * Spelling-tolerant keys for the address register (ADR 0020). The import of the register and the
 * lookup of a property use the same functions, so both sides always agree.
 */

/**
 * A street name as a key: lower case, umlauts and ß spelled out, other accents dropped, "Str." as
 * "Straße", "Sankt" as "St.", and without spaces, dots or hyphens.
 * "Dr.-Karl-Renner-Str." and "Dr. Karl Renner Straße" give the same key.
 */
export function streetKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\bsankt\b/g, 'st')
    .replace(/str\.?(?=[\s-]|$)/g, 'strasse')
    .replace(/[^a-z0-9]/g, '');
}

export interface StreetCandidate {
  /** Street as written, without the house number */
  street: string;
  houseNumber: number;
  /** Lower-case letter right after the number ("12a"), empty if none */
  houseLetter: string;
}

/**
 * Ways to read "street and number" from one line such as "Hauptstraße 12a/3/5". Street names may
 * contain numbers themselves ("Straße des 1. Mai 5"), so every number after a space is a
 * candidate, the last one first. Stiege and Top after the number are ignored.
 */
export function streetCandidates(line: string): StreetCandidate[] {
  const candidates: StreetCandidate[] = [];
  for (const match of line.matchAll(/\s(\d{1,5})\s*([a-zA-Z])?(?![a-zA-Z])/g)) {
    const street = line.slice(0, match.index).trim().replace(/,$/, '').trim();
    if (!street) continue;
    candidates.push({
      street,
      houseNumber: Number(match[1]),
      houseLetter: (match[2] ?? '').toLowerCase(),
    });
  }
  return candidates.reverse();
}
