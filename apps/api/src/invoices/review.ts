import type { FastifyInstance } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { formatEuro } from '../format.js';
import { present } from '../records.js';
import { parseOrReject, sendInvalid } from '../validation.js';

type ReviewRule = components['schemas']['ReviewRule'];
type ReviewRuleList = components['schemas']['ReviewRuleList'];
type ReviewReason = components['schemas']['ReviewReason'];
type Db = Kysely<Database> | Transaction<Database>;

export const RULE_KEYS = [
  'amount_threshold',
  'custom_items',
  'collective_invoice',
  'purchase_order_missing',
  'no_success_with_items',
] as const;

export async function loadRules(db: Db): Promise<ReviewRule[]> {
  const rows = await db.selectFrom('review_rule').selectAll().execute();
  return RULE_KEYS.map((key) => {
    const row = rows.find((candidate) => candidate.key === key);
    return present({
      key,
      enabled: row?.enabled ?? true,
      thresholdCents: key === 'amount_threshold' ? (row?.threshold_cents ?? 40000) : undefined,
    }) as ReviewRule;
  });
}

export interface ReviewFacts {
  grossTotalCents: number;
  lineKinds: string[];
  collectiveInvoice: boolean;
  purchaseOrderRequired: boolean;
  purchaseOrderNumber: string | null;
}

/** The rules of the concept that hold an invoice back for the office (Prüfregeln). */
export function reviewReasons(rules: ReviewRule[], facts: ReviewFacts): ReviewReason[] {
  const on = (key: (typeof RULE_KEYS)[number]) =>
    rules.find((rule) => rule.key === key && rule.enabled);
  const reasons: ReviewReason[] = [];
  const amount = on('amount_threshold');
  if (amount && facts.grossTotalCents >= (amount.thresholdCents ?? 0)) {
    reasons.push({
      rule: 'amount_threshold',
      text: `Gesamtbetrag ${formatEuro(facts.grossTotalCents)} ab ${formatEuro(amount.thresholdCents ?? 0)}`,
    });
  }
  const custom = facts.lineKinds.includes('custom');
  if (on('custom_items') && custom) {
    reasons.push({ rule: 'custom_items', text: 'Freie Positionen mit Preis von Hand' });
  }
  if (on('collective_invoice') && facts.collectiveInvoice) {
    reasons.push({ rule: 'collective_invoice', text: 'Kunde mit Sammelrechnung' });
  }
  if (on('purchase_order_missing') && facts.purchaseOrderRequired && !facts.purchaseOrderNumber) {
    reasons.push({ rule: 'purchase_order_missing', text: 'Verpflichtende Bestellnummer fehlt' });
  }
  if (on('no_success_with_items') && facts.lineKinds.includes('no_success') && custom) {
    reasons.push({
      rule: 'no_success_with_items',
      text: '„Kein Erfolg“ zusammen mit freien Positionen',
    });
  }
  return reasons;
}

const rulesInput = z
  .object({
    items: z
      .array(
        z
          .object({
            key: z.enum(RULE_KEYS),
            enabled: z.boolean(),
            thresholdCents: z
              .number()
              .int('Bitte in ganzen Cent.')
              .min(0, 'Der Schwellwert darf nicht negativ sein.')
              .max(100_000_000)
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

export function registerReviewRuleRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database> },
): void {
  const { db } = deps;

  app.get<{ Reply: ReviewRuleList }>(
    '/review-rules',
    { config: { roles: ['admin'] } },
    async () => ({ items: await loadRules(db) }),
  );

  app.put<{ Reply: ReviewRuleList | components['schemas']['Problem'] }>(
    '/review-rules',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const input = parseOrReject(rulesInput, request.body, reply);
      if (!input) return reply;
      const keys = input.items.map((item) => item.key);
      const duplicate = keys.findIndex((key, index) => keys.indexOf(key) !== index);
      if (duplicate >= 0) {
        return sendInvalid(reply, [
          { pointer: `/items/${duplicate}/key`, detail: 'Diese Regel kommt schon vor.' },
        ]);
      }
      const amount = input.items.findIndex(
        (item) => item.key === 'amount_threshold' && item.thresholdCents === undefined,
      );
      if (amount >= 0) {
        return sendInvalid(reply, [
          {
            pointer: `/items/${amount}/thresholdCents`,
            detail: 'Bitte einen Schwellwert angeben.',
          },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const rules = await db.transaction().execute(async (trx) => {
        const before = await loadRules(trx);
        for (const item of input.items) {
          await trx
            .insertInto('review_rule')
            .values({
              key: item.key,
              enabled: item.enabled,
              threshold_cents:
                item.key === 'amount_threshold' ? (item.thresholdCents ?? null) : null,
            })
            .onConflict((conflict) =>
              conflict.column('key').doUpdateSet({
                enabled: item.enabled,
                threshold_cents:
                  item.key === 'amount_threshold' ? (item.thresholdCents ?? null) : null,
                updated_at: new Date(),
              }),
            )
            .execute();
        }
        const after = await loadRules(trx);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'review_rules.updated',
          entityType: 'review_rules',
          entityId: 'review_rules',
          changes: { before, after },
        });
        return after;
      });
      return reply.send({ items: rules });
    },
  );
}
