import { z } from 'zod';
import { address, optionalText } from '../fields.js';

const unit = z
  .object({
    id: z.uuid().optional(),
    staircase: optionalText(20),
    door: optionalText(20),
    label: optionalText(100),
    notes: optionalText(1000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.staircase && !value.door && !value.label) {
      ctx.addIssue({
        code: 'custom',
        path: ['door'],
        message: 'Bitte Stiege, Top oder eine Bezeichnung angeben.',
      });
    }
  });

const fields = {
  label: optionalText(100),
  managerReference: optionalText(50),
  address,
  accessNotes: optionalText(2000),
  notes: optionalText(2000),
  managerId: z.uuid().optional(),
  ownerId: z.uuid().optional(),
  units: z.array(unit).max(500, 'Höchstens 500 Einheiten.'),
};

export const propertyInput = z.object(fields).strict();
export const propertyUpdate = z.object({ ...fields, version: z.number().int().min(1) }).strict();
export type PropertyInput = z.infer<typeof propertyInput>;
