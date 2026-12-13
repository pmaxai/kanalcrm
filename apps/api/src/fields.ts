import { z } from 'zod';
import { normalizePhone } from './phone.js';
import './validation.js';

/** Building blocks for request bodies, with German messages that never repeat the entered value. */

export const REQUIRED = 'Bitte ausfüllen.';

/** Trimmed text; empty counts as not given. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Höchstens ${max} Zeichen.`)
    .optional()
    .transform((value) => (value ? value : undefined));

export const requiredText = (max: number) =>
  z.string(REQUIRED).trim().min(1, REQUIRED).max(max, `Höchstens ${max} Zeichen.`);

export const phone = z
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

/** UID-Nummer: spaces removed, upper case. */
export const vatId = z
  .string()
  .optional()
  .transform((value) => value?.replace(/\s+/g, '').toUpperCase() || undefined)
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{2}[A-Z0-9]{2,13}$/, 'Bitte eine UID-Nummer wie ATU12345678 eingeben.')
      .optional(),
  );

/** One optional phone number in E.164. */
export const optionalPhone = optionalText(40).pipe(phone.optional());

/** Calendar day "2026-01-01" (local to Vienna, no time). */
export const localDate = z.iso.date('Bitte ein Datum angeben.');
