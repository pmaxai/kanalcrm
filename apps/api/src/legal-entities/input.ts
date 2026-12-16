import { z } from 'zod';
import {
  address,
  email,
  localDate,
  optionalPhone,
  optionalText,
  requiredText,
  vatId,
} from '../fields.js';

export const LEGAL_FORMS = [
  'sole_proprietorship',
  'registered_sole_proprietorship',
  'limited_company',
  'general_partnership',
  'limited_partnership',
] as const;

/** IBAN check digits (ISO 13616, mod 97). */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith('AT') && iban.length !== 20) return false;
  const digits = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (char) =>
    String(char.charCodeAt(0) - 55),
  );
  let rest = 0;
  for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

const iban = z
  .string('Bitte die IBAN eingeben.')
  .transform((value) => value.replace(/\s+/g, '').toUpperCase())
  .refine(isValidIban, 'Bitte eine gültige IBAN eingeben, z. B. AT61 1904 3002 3457 3201.');

const bic = optionalText(11)
  .transform((value) => value?.replace(/\s+/g, '').toUpperCase())
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'Bitte einen gültigen BIC eingeben.')
      .optional(),
  );

const website = optionalText(200).pipe(
  z
    .url({ protocol: /^https?$/, error: 'Bitte eine Adresse wie https://example.at eingeben.' })
    .optional(),
);

/** Each start date only once; reports the second occurrence. */
function uniqueStarts(periods: { validFrom: string }[], ctx: z.RefinementCtx, field: string) {
  const seen = new Set<string>();
  periods.forEach((period, index) => {
    if (seen.has(period.validFrom)) {
      ctx.addIssue({
        code: 'custom',
        path: [field, index, 'validFrom'],
        message: 'Dieses Datum kommt schon vor.',
      });
    }
    seen.add(period.validFrom);
  });
}

const byStart = <T extends { validFrom: string }>(periods: T[]) =>
  [...periods].sort((a, b) => a.validFrom.localeCompare(b.validFrom));

const fields = {
  name: requiredText(200),
  legalForm: z.enum(LEGAL_FORMS),
  address,
  phone: optionalPhone,
  email,
  website,
  vatId,
  companyRegisterNumber: optionalText(20),
  companyRegisterCourt: optionalText(100),
  defaultPaymentTermDays: z
    .number()
    .int('Bitte ganze Tage angeben.')
    .min(0, 'Mindestens 0 Tage.')
    .max(120, 'Höchstens 120 Tage.'),
  isDefault: z.boolean(),
  vatPeriods: z
    .array(
      z.object({ validFrom: localDate, status: z.enum(['small_business', 'standard']) }).strict(),
    )
    .min(1, 'Bitte mindestens einen Umsatzsteuer-Status angeben.')
    .max(50),
  bankAccounts: z
    .array(z.object({ validFrom: localDate, iban, bic, bankName: optionalText(100) }).strict())
    .max(50),
  sites: z
    .array(
      z
        .object({
          id: z.uuid().optional(),
          name: requiredText(100),
          address,
          archived: z.boolean().optional(),
        })
        .strict(),
    )
    .max(50, 'Höchstens 50 Außenstellen.')
    .optional(),
  invoiceNumberStart: z
    .object({
      year: z.number().int().min(2020, 'Ab 2020.').max(2100, 'Bis 2100.'),
      number: z.number().int().min(1, 'Mindestens 1.').max(999999, 'Höchstens 999999.'),
    })
    .strict()
    .optional(),
};

type Fields = z.infer<z.ZodObject<typeof fields>>;

function normalize<T extends Fields>(value: T, ctx: z.RefinementCtx): T {
  uniqueStarts(value.vatPeriods, ctx, 'vatPeriods');
  uniqueStarts(value.bankAccounts, ctx, 'bankAccounts');
  return {
    ...value,
    vatPeriods: byStart(value.vatPeriods),
    bankAccounts: byStart(value.bankAccounts),
  };
}

export const legalEntityInput = z.object(fields).strict().transform(normalize);
export const legalEntityUpdate = z
  .object({ ...fields, version: z.number().int().min(1) })
  .strict()
  .transform(normalize);
export type LegalEntityInput = z.infer<typeof legalEntityInput>;
