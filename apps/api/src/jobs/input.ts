import { z } from 'zod';
import { email, optionalPhone, optionalText, requiredText } from '../fields.js';

export const JOB_STATUSES = [
  'open',
  'scheduled',
  'in_progress',
  'done',
  'invoiced',
  'cancelled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * Allowed manual status changes. "invoiced" is set only by the invoice; visits will later set
 * "scheduled" and "in_progress" on their own.
 */
export const TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  open: ['scheduled', 'in_progress', 'done', 'cancelled'],
  scheduled: ['open', 'in_progress', 'done', 'cancelled'],
  in_progress: ['scheduled', 'done', 'cancelled'],
  done: ['in_progress', 'cancelled'],
  invoiced: [],
  cancelled: ['open'],
};

/** Changes to the content are possible until the job is invoiced or cancelled. */
export const EDITABLE: readonly JobStatus[] = ['open', 'scheduled', 'in_progress', 'done'];

const fields = {
  legalEntityId: z.uuid().optional(),
  clientId: z.uuid(),
  billToId: z.uuid(),
  propertyId: z.uuid(),
  unitId: z.uuid().optional(),
  siteContact: z
    .object({ name: requiredText(200), phone: optionalPhone, email })
    .strict()
    .optional(),
  problemArea: z.enum(['kitchen', 'bathroom', 'toilet', 'garden', 'other']),
  description: requiredText(2000),
  urgency: z.enum(['emergency', 'today', 'normal']),
  channel: z.enum(['phone', 'email', 'website', 'on_site']),
  purchaseOrderNumber: optionalText(50),
  notes: optionalText(2000),
};

export const jobInput = z.object(fields).strict();
export const jobUpdate = z.object({ ...fields, version: z.number().int().min(1) }).strict();
export type JobInput = z.infer<typeof jobInput>;

export const statusChange = z
  .object({
    status: z.enum(['open', 'scheduled', 'in_progress', 'done', 'cancelled']),
    reason: optionalText(500),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status === 'cancelled' && !value.reason) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Bitte einen Grund angeben.' });
    }
  });
