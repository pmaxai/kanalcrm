import { z } from 'zod';
import { normalizePhone } from '../phone.js';
import '../validation.js';

export const CUSTOMER_TYPES = [
  'private',
  'company',
  'property_manager',
  'owners_association',
] as const;

const REQUIRED = 'Bitte ausfüllen.';

/** Trimmed text; empty counts as not given. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Höchstens ${max} Zeichen.`)
    .optional()
    .transform((value) => (value ? value : undefined));

const requiredText = (max: number) =>
  z.string(REQUIRED).trim().min(1, REQUIRED).max(max, `Höchstens ${max} Zeichen.`);

const phone = z
  .string()
  .max(40, 'Höchstens 40 Zeichen.')
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({
        code: 'custom',
        message: 'Bitte eine gültige Telefonnummer eingeben, z. B. 0664 1234567.',
      });
      return z.NEVER;
    }
    return normalized;
  });

/** Up to five numbers, stored in E.164 without duplicates. */
export const phones = z
  .array(phone)
  .max(5, 'Höchstens 5 Telefonnummern.')
  .transform((numbers) => [...new Set(numbers)]);

export const email = optionalText(200).pipe(
  z.email('Bitte eine gültige E-Mail-Adresse eingeben.').optional(),
);

export const address = z
  .object({
    street: requiredText(200),
    postalCode: requiredText(10),
    city: requiredText(100),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'Bitte einen Ländercode wie AT angeben.'),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.country === 'AT' && !/^\d{4}$/.test(value.postalCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['postalCode'],
        message: 'Bitte eine vierstellige Postleitzahl eingeben.',
      });
    }
  });

const contact = z
  .object({
    id: z.uuid().optional(),
    name: requiredText(200),
    jobTitle: optionalText(100),
    phones,
    email,
  })
  .strict();

const vatId = z
  .string()
  .optional()
  .transform((value) => value?.replace(/\s+/g, '').toUpperCase() || undefined)
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{2}[A-Z0-9]{2,13}$/, 'Bitte eine UID-Nummer wie ATU12345678 eingeben.')
      .optional(),
  );

const fields = {
  type: z.enum(CUSTOMER_TYPES),
  salutation: z.enum(['ms', 'mr']).optional(),
  title: optionalText(50),
  firstName: optionalText(100),
  lastName: optionalText(100),
  companyName: optionalText(200),
  billingAddress: address,
  phones,
  email,
  vatId,
  paymentTermDays: z
    .number()
    .int('Bitte ganze Tage angeben.')
    .min(0, 'Mindestens 0 Tage.')
    .max(120, 'Höchstens 120 Tage.')
    .optional(),
  collectiveInvoice: z.boolean(),
  purchaseOrderRequired: z.boolean(),
  notes: optionalText(2000),
  contacts: z.array(contact).max(50, 'Höchstens 50 Kontaktpersonen.'),
};

type Fields = z.infer<z.ZodObject<typeof fields>>;

/**
 * Private customers need a last name, all others a company name. Fields of the other kind are
 * dropped, so switching the type in a form leaves no hidden leftovers.
 */
function byType<T extends Fields>(value: T, ctx: z.RefinementCtx): T {
  if (value.type === 'private') {
    if (!value.lastName) {
      ctx.addIssue({
        code: 'custom',
        path: ['lastName'],
        message: 'Bitte den Nachnamen eingeben.',
      });
    }
    return { ...value, companyName: undefined, vatId: undefined };
  }
  if (!value.companyName) {
    ctx.addIssue({ code: 'custom', path: ['companyName'], message: 'Bitte den Namen eingeben.' });
  }
  return {
    ...value,
    salutation: undefined,
    title: undefined,
    firstName: undefined,
    lastName: undefined,
  };
}

export const customerInput = z.object(fields).strict().transform(byType);

export const customerUpdate = z
  .object({ ...fields, version: z.number().int().min(1) })
  .strict()
  .transform(byType);

export type CustomerInput = z.infer<typeof customerInput>;
