import type { components } from '@kanalcrm/contracts';

export type DunningNotice = components['schemas']['DunningNotice'];
export type DunningDue = components['schemas']['DunningDue'];
export type DunningLevel = components['schemas']['DunningLevel'];
export type DunningStage = components['schemas']['DunningStage'];
export type DunningSettings = components['schemas']['DunningSettings'];

export const DUNNING_LEVEL_LABELS: Record<DunningLevel, string> = {
  reminder: 'Zahlungserinnerung',
  first_dunning: '1. Mahnung',
  second_dunning: '2. Mahnung',
};

export const DUNNING_STAGE_LABELS: Record<DunningStage, string> = {
  ...DUNNING_LEVEL_LABELS,
  collection: 'Inkasso oder Anwalt',
};

/** "1. Mahnung-2026-0001.pdf" → "1-Mahnung-2026-0001.pdf", like the server names it. */
export function noticeFileName(notice: Pick<DunningNotice, 'level' | 'invoiceNumber'>): string {
  return `${DUNNING_LEVEL_LABELS[notice.level].replace(/\.?\s+/g, '-')}-${notice.invoiceNumber}.pdf`;
}

/** 153 → "1,53" for input fields. */
export function basisPointsToInput(basisPoints: number): string {
  const sign = basisPoints < 0 ? '-' : '';
  const absolute = Math.abs(basisPoints);
  return `${sign}${Math.floor(absolute / 100)},${String(absolute % 100).padStart(2, '0')}`;
}

/** "1,53", "1,5", "-0,62", "2" → hundredths of a percent; anything else undefined. */
export function parsePercent(text: string): number | undefined {
  const match = /^(-|−)?(\d{1,2})(?:,(\d{1,2}))?$/.exec(text.replace(/\s|%/g, ''));
  if (!match) return undefined;
  const value = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -value : value;
}
