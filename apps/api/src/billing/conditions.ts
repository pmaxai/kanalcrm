import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { defaultPricesOn, pricesOn } from '../price-lists/routes.js';
import { viennaDate } from '../time.js';

type Db = Kysely<Database> | Transaction<Database>;

/** What decides the prices of a visit. */
export interface ConditionFacts {
  /** Price list held at the visit since billing was first recorded. */
  priceListId: string | null;
  discountPercent: number | null;
  billToId: string;
  jobCreatedAt: Date;
}

/**
 * Price list, period and discount of a visit. Once billing is recorded, those held at the visit;
 * before, the bill-to customer's own price list (unless archived) or else the default, and the
 * customer's discount. The period always follows the day the job was created (in Vienna).
 */
export async function visitConditions(db: Db, facts: ConditionFacts) {
  const day = viennaDate(facts.jobCreatedAt);
  if (facts.priceListId) {
    const prices = await pricesOn(db, facts.priceListId, day);
    return prices && { ...prices, discountPercent: facts.discountPercent };
  }
  const customer = await db
    .selectFrom('customer as c')
    .leftJoin('price_list as p', (join) =>
      join.onRef('p.id', '=', 'c.price_list_id').on('p.archived_at', 'is', null),
    )
    .select(['p.id as price_list_id', 'c.discount_percent'])
    .where('c.id', '=', facts.billToId)
    .executeTakeFirst();
  const prices = customer?.price_list_id
    ? await pricesOn(db, customer.price_list_id, day)
    : await defaultPricesOn(db, day);
  return prices && { ...prices, discountPercent: customer?.discount_percent ?? null };
}
