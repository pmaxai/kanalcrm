import { z } from 'zod';
import { address, email, optionalText, phones, requiredText } from '../fields.js';

export const CUSTOMER_TYPES = [
  'private',
  'company',
  'property_manager',
  'owners_association',
] as const;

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
