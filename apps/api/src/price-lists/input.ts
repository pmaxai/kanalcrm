import { z } from 'zod';
import { localDate, requiredText } from '../fields.js';

const cents = z
  .number('Bitte einen Betrag angeben.')
  .int('Bitte in ganzen Cent angeben.')
  .min(0, 'Der Betrag darf nicht negativ sein.')
  .max(10_000_000, 'Höchstens 100.000,00 €.');

const clockTime = z
  .string('Bitte eine Uhrzeit angeben.')
  .regex(
    /^([01][0-9]|2[0-3]):(00|15|30|45)$/,
    'Bitte eine Uhrzeit im Viertelstundenraster, z. B. 18:00.',
  );

export const pricePeriod = z
  .object({
    validFrom: localDate,
    flatRateCents: cents,
    includedMinutes: z
      .number()
      .int()
      .min(0, 'Mindestens 0 Minuten.')
      .max(600, 'Höchstens 600 Minuten.')
      .refine((minutes) => minutes % 15 === 0, 'Bitte in Viertelstunden angeben.'),
    includedKilometers: z.number().int().min(0, 'Mindestens 0 km.').max(500, 'Höchstens 500 km.'),
    noSuccessCents: cents,
    extraQuarterHourCents: cents,
    perKilometerCents: cents,
    surchargePercent: z.number().int('Bitte ganze Prozent.').min(0).max(300, 'Höchstens 300 %.'),
    nightStart: clockTime,
    nightEnd: clockTime,
  })
  .strict();
export type PricePeriod = z.infer<typeof pricePeriod>;

const fields = {
  name: requiredText(200),
  isDefault: z.boolean(),
  periods: z.array(pricePeriod).min(1, 'Bitte mindestens einen Preisstand angeben.').max(50),
};
type Fields = z.infer<z.ZodObject<typeof fields>>;

/** Each "gültig ab" only once; periods sorted oldest first. */
function normalize<T extends Fields>(value: T, ctx: z.RefinementCtx): T {
  const seen = new Set<string>();
  value.periods.forEach((period, index) => {
    if (seen.has(period.validFrom)) {
      ctx.addIssue({
        code: 'custom',
        path: ['periods', index, 'validFrom'],
        message: 'Dieses Datum kommt schon vor.',
      });
    }
    seen.add(period.validFrom);
  });
  return {
    ...value,
    periods: [...value.periods].sort((a, b) => a.validFrom.localeCompare(b.validFrom)),
  };
}

export const priceListInput = z.object(fields).strict().transform(normalize);
export const priceListUpdate = z
  .object({ ...fields, version: z.number().int().min(1) })
  .strict()
  .transform(normalize);
export type PriceListInput = z.infer<typeof priceListInput>;
