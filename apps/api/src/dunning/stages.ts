import { addDays } from '../time.js';

export const DUNNING_LEVELS = ['reminder', 'first_dunning', 'second_dunning'] as const;
export type DunningLevel = (typeof DUNNING_LEVELS)[number];
/** What comes next: a letter, or handing over to a collection agency or lawyer. */
export type DunningStage = DunningLevel | 'collection';

export interface DunningSettings {
  reminderDays: number;
  firstDunningDays: number;
  secondDunningDays: number;
  collectionDays: number;
  interestEnabled: boolean;
  lumpSumEnabled: boolean;
}

export const LEVEL_TITLES: Record<DunningLevel, string> = {
  reminder: 'Zahlungserinnerung',
  first_dunning: '1. Mahnung',
  second_dunning: '2. Mahnung',
};

/** Days from one stage to the next: after the due date, after the reminder, … */
function waitBefore(stage: DunningStage, settings: DunningSettings): number {
  return {
    reminder: settings.reminderDays,
    first_dunning: settings.firstDunningDays,
    second_dunning: settings.secondDunningDays,
    collection: settings.collectionDays,
  }[stage];
}

const ORDER: DunningStage[] = [...DUNNING_LEVELS, 'collection'];

/** The next stage of an invoice and the day it is due on. */
export function nextStage(
  dueDate: string,
  sent: readonly { level: DunningLevel; issueDate: string }[],
  settings: DunningSettings,
): { stage: DunningStage; dueOn: string } {
  const last = [...sent].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level)).at(-1);
  const stage = ORDER[last ? ORDER.indexOf(last.level) + 1 : 0] ?? 'collection';
  return { stage, dueOn: addDays(last?.issueDate ?? dueDate, waitBefore(stage, settings)) };
}

/** The new payment deadline a letter names: the day the stage after it is due. */
export function deadlineOf(level: DunningLevel, issueDate: string, settings: DunningSettings) {
  const following = ORDER[ORDER.indexOf(level) + 1] ?? 'collection';
  return addDays(issueDate, waitBefore(following, settings));
}

/** Private customers and owners' associations count as consumers: 4 % and no lump sum. */
export function isConsumer(customerType: string): boolean {
  return customerType === 'private' || customerType === 'owners_association';
}
