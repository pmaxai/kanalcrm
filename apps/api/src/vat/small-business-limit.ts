import type { Kysely, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { percentOf } from '../billing/calculate.js';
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
  /**
   * Issued invoices and cancellation invoices of the year by service date, gross. A collective
   * invoice counts each visit on its own date, with VAT at the invoice's rate on its subtotal.
   */
  crmCents: number;
  externalCents: number;
  totalCents: number;
}

export async function annualRevenue(
  db: Db,
  legalEntityId: string,
  year: number,
): Promise<AnnualRevenue> {
  const single = await db
    .selectFrom('invoice')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('gross_total_cents'), eb.lit(0)).as('cents'))
    .where('legal_entity_id', '=', legalEntityId)
    .where('number', 'is not', null)
    .where('billing_month', 'is', null)
    .where('service_date', '>=', `${year}-01-01`)
    .where('service_date', '<=', `${year}-12-31`)
    .executeTakeFirstOrThrow();
  const sections = await db
    .selectFrom('invoice_section as s')
    .innerJoin('invoice as i', 'i.id', 's.invoice_id')
    .select(['s.net_cents', 'i.vat'])
    .where('i.legal_entity_id', '=', legalEntityId)
    .where('i.number', 'is not', null)
    .where('s.service_date', '>=', `${year}-01-01`)
    .where('s.service_date', '<=', `${year}-12-31`)
    .execute();
  // Cancellations carry negative subtotals; the same rounding with the sign keeps them exact.
  const collectiveCents = sections.reduce((sum, section) => {
    const rate = (section.vat as { ratePercent: number }).ratePercent;
    const net = Math.abs(section.net_cents);
    return sum + Math.sign(section.net_cents) * (net + percentOf(net, rate));
  }, 0);
  const external = await db
    .selectFrom('external_revenue')
    .select('amount_cents')
    .where('legal_entity_id', '=', legalEntityId)
    .where('year', '=', year)
    .executeTakeFirst();
  const crmCents = Number(single.cents) + collectiveCents;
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
    vatStatus: string;
    /** Gross amounts by service date; a collective invoice has one per visit */
    amounts: { serviceDate: string; grossCents: number }[];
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
  const again = invoice.held
    ? ' Diese Rechnung bitte danach im Prüfkorb verwerfen und aus der Abrechnung neu erstellen.'
    : '';
  const years = [
    ...new Set(invoice.amounts.map((amount) => Number(amount.serviceDate.slice(0, 4)))),
  ];
  for (const year of years.sort()) {
    const inYear = invoice.amounts.filter((amount) => amount.serviceDate.startsWith(`${year}-`));
    const refused = await checkYear(trx, invoice.legalEntityId, year, inYear, again);
    if (refused) return refused;
  }
  return undefined;
}

async function checkYear(
  trx: Transaction<Database>,
  legalEntityId: string,
  year: number,
  amounts: { serviceDate: string; grossCents: number }[],
  again: string,
): Promise<{ conflict: string; detail: string } | undefined> {
  const previous = await annualRevenue(trx, legalEntityId, year - 1);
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
  const current = await annualRevenue(trx, legalEntityId, year);
  const total = current.totalCents + amounts.reduce((sum, amount) => sum + amount.grossCents, 0);
  const firstDate = amounts.map((amount) => amount.serviceDate).sort()[0] ?? `${year}-01-01`;
  if (total > TOLERANCE_CENTS) {
    return {
      conflict: 'Kleinunternehmergrenze überschritten',
      detail:
        `Mit dieser Rechnung läge der Jahresumsatz ${year} bei ${formatEuro(total)} und damit ` +
        `über ${formatEuro(TOLERANCE_CENTS)}. Ab dieser Rechnung gilt Umsatzsteuerpflicht. Bitte ` +
        `den Admin, beim Rechtsträger die Regelbesteuerung ab dem Leistungsdatum ` +
        `${formatDate(firstDate)} einzutragen; dann geht die Rechnung mit 20 % hinaus.${again}`,
    };
  }
  return undefined;
}
