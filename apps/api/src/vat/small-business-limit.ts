import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { Database } from '../db/schema.js';
import { formatDate, formatEuro } from '../format.js';
import { validOn } from '../time.js';

type SmallBusinessLimit = components['schemas']['SmallBusinessLimit'];
type Level = SmallBusinessLimit['level'];
type Db = Kysely<Database> | Transaction<Database>;

/**
 * Small business limit (§ 6 Abs. 1 Z 27 UStG) since 1.1.2025: 55.000 € gross revenue a calendar
 * year. Up to 10 % above (60.500 €) the exemption holds until the end of the year; beyond that,
 * revenue is taxable from that moment on. Revenue counts when the service was performed, not when
 * it was paid. Not legal advice; the tax adviser confirms.
 */
export const LIMIT_CENTS = 5_500_000;
export const TOLERANCE_CENTS = 6_050_000;
/** Decision of the product owner: a first notice at 80 % of the limit */
export const NOTICE_CENTS = 4_400_000;

export interface AnnualRevenue {
  /** Issued invoices and cancellation invoices of the year by service date, gross */
  crmCents: number;
  externalCents: number;
  totalCents: number;
}

export async function annualRevenue(
  db: Db,
  legalEntityId: string,
  year: number,
): Promise<AnnualRevenue> {
  const crm = await db
    .selectFrom('invoice')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('gross_total_cents'), eb.lit(0)).as('cents'))
    .where('legal_entity_id', '=', legalEntityId)
    .where('number', 'is not', null)
    .where('service_date', '>=', `${year}-01-01`)
    .where('service_date', '<=', `${year}-12-31`)
    .executeTakeFirstOrThrow();
  const external = await db
    .selectFrom('external_revenue')
    .select('amount_cents')
    .where('legal_entity_id', '=', legalEntityId)
    .where('year', '=', year)
    .executeTakeFirst();
  const crmCents = Number(crm.cents);
  const externalCents = external?.amount_cents ?? 0;
  return { crmCents, externalCents, totalCents: crmCents + externalCents };
}

export function levelOf(totalCents: number, previousYearTotalCents: number): Level {
  if (previousYearTotalCents > LIMIT_CENTS) return 'previous_year_over';
  if (totalCents > TOLERANCE_CENTS) return 'over_tolerance';
  if (totalCents > LIMIT_CENTS) return 'over_limit';
  if (totalCents >= NOTICE_CENTS) return 'notice';
  return 'below';
}

/** Small business on at least one day of the year. */
function smallBusinessIn(periods: { validFrom: string; status: string }[], year: number) {
  const atStart = validOn(periods, `${year}-01-01`)?.status === 'small_business';
  return (
    atStart ||
    periods.some(
      (period) => period.validFrom.startsWith(`${year}-`) && period.status === 'small_business',
    )
  );
}

/** Revenue against the limit for every active legal entity that is a small business in the year. */
export async function limitsFor(db: Db, year: number): Promise<SmallBusinessLimit[]> {
  const entities = await db
    .selectFrom('legal_entity')
    .select(['id', 'name'])
    .where('archived_at', 'is', null)
    .orderBy('name')
    .execute();
  const periods = await db
    .selectFrom('vat_period')
    .select(['legal_entity_id', 'valid_from as validFrom', 'status'])
    .execute();
  const items: SmallBusinessLimit[] = [];
  for (const entity of entities) {
    const own = periods.filter((period) => period.legal_entity_id === entity.id);
    if (!smallBusinessIn(own, year)) continue;
    const revenue = await annualRevenue(db, entity.id, year);
    const previous = await annualRevenue(db, entity.id, year - 1);
    items.push({
      legalEntityId: entity.id,
      legalEntityName: entity.name,
      year,
      revenueCents: revenue.crmCents,
      externalRevenueCents: revenue.externalCents,
      totalCents: revenue.totalCents,
      previousYearTotalCents: previous.totalCents,
      noticeCents: NOTICE_CENTS,
      limitCents: LIMIT_CENTS,
      toleranceCents: TOLERANCE_CENTS,
      level: levelOf(revenue.totalCents, previous.totalCents),
    });
  }
  return items;
}

/**
 * Before an invoice without VAT gets its number: refuses it if the previous year was above the
 * limit, or if the invoice takes this year above the tolerance (decision of the product owner:
 * issuing stops until the admin records standard taxation). Locks the legal entity, so two
 * invoices issued at the same time cannot both slip under the limit.
 */
export async function checkSmallBusinessLimit(
  trx: Transaction<Database>,
  invoice: {
    legalEntityId: string;
    serviceDate: string;
    grossCents: number;
    vatStatus: string;
    /** From the review queue: the held draft keeps its VAT and must be created again */
    held?: boolean;
  },
): Promise<{ conflict: string; detail: string } | undefined> {
  if (invoice.vatStatus !== 'small_business') return undefined;
  await trx
    .selectFrom('legal_entity')
    .select('id')
    .where('id', '=', invoice.legalEntityId)
    .forNoKeyUpdate()
    .executeTakeFirstOrThrow();
  const year = Number(invoice.serviceDate.slice(0, 4));
  const again = invoice.held
    ? ' Diese Rechnung bitte danach im Prüfkorb verwerfen und aus der Abrechnung neu erstellen.'
    : '';
  const previous = await annualRevenue(trx, invoice.legalEntityId, year - 1);
  if (previous.totalCents > LIMIT_CENTS) {
    return {
      conflict: 'Keine Kleinunternehmerregelung',
      detail:
        `${year - 1} lag der Jahresumsatz bei ${formatEuro(previous.totalCents)} und damit über ` +
        `${formatEuro(LIMIT_CENTS)}. ${year} gilt deshalb Umsatzsteuerpflicht. Bitte den Admin, ` +
        `beim Rechtsträger die Regelbesteuerung ab 01.01.${year} einzutragen; dann geht die ` +
        `Rechnung mit 20 % hinaus.${again}`,
    };
  }
  const current = await annualRevenue(trx, invoice.legalEntityId, year);
  const total = current.totalCents + invoice.grossCents;
  if (total > TOLERANCE_CENTS) {
    return {
      conflict: 'Kleinunternehmergrenze überschritten',
      detail:
        `Mit dieser Rechnung läge der Jahresumsatz ${year} bei ${formatEuro(total)} und damit ` +
        `über ${formatEuro(TOLERANCE_CENTS)}. Ab dieser Rechnung gilt Umsatzsteuerpflicht. Bitte ` +
        `den Admin, beim Rechtsträger die Regelbesteuerung ab dem Leistungsdatum ` +
        `${formatDate(invoice.serviceDate)} einzutragen; dann geht die Rechnung mit 20 % hinaus.${again}`,
    };
  }
  return undefined;
}
