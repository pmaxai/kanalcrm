import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { Database } from '../db/schema.js';
import { validOn } from '../time.js';

type InvoiceVat = components['schemas']['InvoiceVat'];
type Db = Kysely<Database> | Transaction<Database>;

/** Austrian standard rate; reduced rates do not apply to drain cleaning. */
export const STANDARD_VAT_PERCENT = 20;
/** Wording of the WKO template for small businesses (Stand Mai 2025). */
export const SMALL_BUSINESS_NOTE =
  'Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG';

/** VAT as the invoice shows it, by the legal entity's status on the service date. */
export function vatOf(status: string): InvoiceVat {
  return (
    status === 'small_business'
      ? { status, ratePercent: 0, note: SMALL_BUSINESS_NOTE }
      : { status, ratePercent: STANDARD_VAT_PERCENT }
  ) as InvoiceVat;
}

/** VAT status of a legal entity on a day, if one is recorded. */
export async function vatStatusOn(db: Db, legalEntityId: string, day: string) {
  const periods = await db
    .selectFrom('vat_period')
    .select(['valid_from as validFrom', 'status'])
    .where('legal_entity_id', '=', legalEntityId)
    .execute();
  return validOn(periods, day)?.status;
}
