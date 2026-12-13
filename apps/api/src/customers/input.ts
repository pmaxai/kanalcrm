import { z } from 'zod';
import { address, email, optionalText, phones, requiredText, vatId } from '../fields.js';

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
  priceListId: z.uuid('Bitte eine Preisliste wählen.').optional(),
  discountPercent: z
    .number()
    .int('Bitte ganze Prozent angeben.')
    .min(1, 'Mindestens 1 %.')
    .max(100, 'Höchstens 100 %.')
    .optional(),
  notes: optionalText(2000),
  contacts: z.array(contact).max(50, 'Höchstens 50 Kontaktpersonen.'),
};

type Fields = z.infer<z.ZodObject<typeof fields>>;

/**
 * Private customers need a last name, all others a company name. Fields of the other kind are
 * dropped, so switching the type in a form leaves no hidden leftovers.
 */
function byType<T extends Fields>(value: T, ctx: z.RefinementCtx): T {
  if (value.priceListId && value.discountPercent) {
    ctx.addIssue({
      code: 'custom',
      path: ['discountPercent'],
      message: 'Entweder eine eigene Preisliste oder ein Abschlag, nicht beides.',
    });
  }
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
