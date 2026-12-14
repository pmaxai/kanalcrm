import type { Kysely, Selectable, Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database, DunningNoticeTable } from '../db/schema.js';
import { party, sellerOf } from '../invoices/issue.js';
import { present } from '../records.js';
import { validOn, viennaDate } from '../time.js';
import { delayInterest, LUMP_SUM_CENTS, type BaseRate, type InterestSegment } from './interest.js';
import {
  deadlineOf,
  isConsumer,
  nextStage,
  type DunningLevel,
  type DunningSettings,
  type DunningStage,
} from './stages.js';

type DunningNotice = components['schemas']['DunningNotice'];
type DunningDue = components['schemas']['DunningDue'];
type Db = Kysely<Database> | Transaction<Database>;

export async function loadSettings(db: Db): Promise<DunningSettings & { baseRates: BaseRate[] }> {
  const row = await db.selectFrom('dunning_settings').selectAll().executeTakeFirstOrThrow();
  const rates = await db.selectFrom('base_rate').selectAll().orderBy('valid_from').execute();
  return {
    reminderDays: row.reminder_days,
    firstDunningDays: row.first_dunning_days,
    secondDunningDays: row.second_dunning_days,
    collectionDays: row.collection_days,
    interestEnabled: row.interest_enabled,
    lumpSumEnabled: row.lump_sum_enabled,
    baseRates: rates.map((rate) => ({
      validFrom: rate.valid_from,
      basisPoints: rate.basis_points,
    })),
  };
}

export function toNotice(row: Selectable<DunningNoticeTable>): DunningNotice {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    jobId: row.job_id,
    jobNumber: row.job_number,
    level: row.level as DunningLevel,
    issueDate: row.issue_date,
    deadline: row.deadline,
    invoiceNumber: row.invoice_number,
    invoiceDate: row.invoice_date,
    invoiceDueDate: row.invoice_due_date,
    invoiceGrossCents: row.invoice_gross_cents,
    paidCents: row.paid_cents,
    openCents: row.open_cents,
    interest: row.interest as InterestSegment[],
    interestCents: row.interest_cents,
    feeCents: row.fee_cents,
    totalCents: row.total_cents,
    consumer: row.consumer,
    recipient: row.recipient as DunningNotice['recipient'],
    createdAt: row.created_at.toISOString(),
  };
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/**
 * Issued invoices with something open whose next stage is due today, the longest overdue first.
 * Only what was paid until today counts.
 */
export async function dueList(db: Db, today: string): Promise<DunningDue[]> {
  const settings = await loadSettings(db);
  const invoices = await db
    .selectFrom('invoice')
    .select(['id', 'number', 'recipient', 'job_id', 'job_number', 'due_date', 'gross_total_cents'])
    .where('kind', '=', 'invoice')
    .where('status', '=', 'issued')
    .where('due_date', '<', today)
    .orderBy('due_date')
    .orderBy('number')
    .execute();
  if (invoices.length === 0) return [];
  const ids = invoices.map((invoice) => invoice.id);
  const payments = await db
    .selectFrom('payment')
    .select(['invoice_id', 'amount_cents'])
    .where('invoice_id', 'in', ids)
    .where('paid_on', '<=', today)
    .execute();
  const notices = await db
    .selectFrom('dunning_notice')
    .select(['invoice_id', 'level', 'issue_date'])
    .where('invoice_id', 'in', ids)
    .execute();

  return invoices.flatMap((invoice) => {
    const paid = payments
      .filter((payment) => payment.invoice_id === invoice.id)
      .reduce((sum, payment) => sum + payment.amount_cents, 0);
    const openCents = invoice.gross_total_cents - paid;
    const dueDate = invoice.due_date as string;
    if (openCents <= 0) return [];
    const sent = notices
      .filter((notice) => notice.invoice_id === invoice.id)
      .map((notice) => ({ level: notice.level as DunningLevel, issueDate: notice.issue_date }))
      .sort((a, b) => a.issueDate.localeCompare(b.issueDate));
    const next = nextStage(dueDate, sent, settings);
    if (next.dueOn > today) return [];
    const last = sent.at(-1);
    return [
      present({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number ?? '',
        recipientName: (invoice.recipient as { name: string }).name,
        jobId: invoice.job_id,
        jobNumber: invoice.job_number,
        dueDate,
        grossTotalCents: invoice.gross_total_cents,
        openCents,
        daysOverdue: daysBetween(dueDate, today),
        stage: next.stage,
        stageDueOn: next.dueOn,
        lastLevel: last?.level,
        lastIssueDate: last?.issueDate,
      }) as DunningDue,
    ];
  });
}

export type CreateResult =
  DunningNotice | 'not-found' | { conflict: string; detail: string; stage?: DunningStage };

/**
 * Writes the stage that is due as a letter of its own: amounts, addresses and bank account of
 * today, the reminder free of charge, from the first dunning letter on delay interest and, for
 * businesses, the lump sum (decision of the product owner, 14.12.2026).
 */
export async function createNotice(
  trx: Transaction<Database>,
  invoiceId: string,
  actor: string,
  now: Date,
): Promise<CreateResult> {
  const today = viennaDate(now);
  const invoice = await trx
    .selectFrom('invoice')
    .selectAll()
    .where('id', '=', invoiceId)
    .forUpdate()
    .executeTakeFirst();
  if (!invoice) return 'not-found';
  const conflict = (title: string, detail: string) => ({ conflict: title, detail });
  if (invoice.kind !== 'invoice' || invoice.status !== 'issued' || !invoice.number) {
    return conflict(
      'Keine Mahnung möglich',
      'Mahnungen gibt es nur für ausgestellte Rechnungen, nicht für Entwürfe, Stornorechnungen oder stornierte Rechnungen.',
    );
  }
  const dueDate = invoice.due_date as string;
  const payments = await trx
    .selectFrom('payment')
    .select(['paid_on as paidOn', 'amount_cents as amountCents'])
    .where('invoice_id', '=', invoice.id)
    .where('paid_on', '<=', today)
    .execute();
  const paidCents = payments.reduce((sum, payment) => sum + payment.amountCents, 0);
  const openCents = invoice.gross_total_cents - paidCents;
  if (openCents <= 0) {
    return conflict('Nichts offen', 'Die Rechnung ist bezahlt.');
  }
  const settings = await loadSettings(trx);
  const sent = (
    await trx
      .selectFrom('dunning_notice')
      .select(['level', 'issue_date'])
      .where('invoice_id', '=', invoice.id)
      .execute()
  ).map((notice) => ({ level: notice.level as DunningLevel, issueDate: notice.issue_date }));
  const next = nextStage(dueDate, sent, settings);
  if (next.stage === 'collection') {
    return conflict(
      'Alle Mahnstufen verschickt',
      'Nach der 2. Mahnung bleibt die Übergabe an ein Inkassobüro oder einen Anwalt.',
    );
  }
  if (next.dueOn > today) {
    return conflict(
      'Noch nicht fällig',
      `Die nächste Stufe ist erst ab ${next.dueOn.split('-').reverse().join('.')} fällig.`,
    );
  }
  const level = next.stage;

  const job = await trx
    .selectFrom('job')
    .select(['bill_to_id', 'legal_entity_id'])
    .where('id', '=', invoice.job_id)
    .executeTakeFirstOrThrow();
  const customer = await trx
    .selectFrom('customer')
    .selectAll()
    .where('id', '=', job.bill_to_id)
    .executeTakeFirstOrThrow();
  const entity = await trx
    .selectFrom('legal_entity')
    .selectAll()
    .where('id', '=', invoice.legal_entity_id)
    .executeTakeFirstOrThrow();
  const accounts = await trx
    .selectFrom('bank_account')
    .select(['valid_from as validFrom', 'iban', 'bic', 'bank_name'])
    .where('legal_entity_id', '=', entity.id)
    .execute();
  const account = validOn(accounts, today);
  if (!account) {
    return conflict('Bankkonto fehlt', 'Am Rechtsträger ist für heute kein Bankkonto hinterlegt.');
  }

  const consumer = isConsumer(customer.type);
  const charged = level !== 'reminder';
  const interest =
    charged && settings.interestEnabled
      ? delayInterest({
          grossCents: invoice.gross_total_cents,
          dueDate,
          until: today,
          payments,
          consumer,
          baseRates: settings.baseRates,
        })
      : { segments: [], cents: 0 };
  const feeCents = charged && settings.lumpSumEnabled && !consumer ? LUMP_SUM_CENTS : 0;

  const row = await trx
    .insertInto('dunning_notice')
    .values({
      invoice_id: invoice.id,
      job_id: invoice.job_id,
      level,
      issued_at: now,
      issue_date: today,
      deadline: deadlineOf(level, today, settings),
      invoice_number: invoice.number,
      invoice_date: invoice.issue_date as string,
      invoice_due_date: dueDate,
      invoice_gross_cents: invoice.gross_total_cents,
      job_number: invoice.job_number,
      paid_cents: paidCents,
      open_cents: openCents,
      interest: JSON.stringify(interest.segments),
      interest_cents: interest.cents,
      fee_cents: feeCents,
      total_cents: openCents + interest.cents + feeCents,
      consumer,
      seller: JSON.stringify(sellerOf(entity)),
      recipient: JSON.stringify(party(customer)),
      bank_account: JSON.stringify(
        present({ iban: account.iban, bic: account.bic, bankName: account.bank_name }),
      ),
      created_by: actor,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await writeAudit(trx, {
    actorSubject: actor,
    action: 'invoice.dunning_issued',
    entityType: 'invoice',
    entityId: invoice.id,
    changes: {
      jobId: invoice.job_id,
      invoiceNumber: invoice.number,
      dunningNoticeId: row.id,
      level,
      openCents,
      interestCents: interest.cents,
      feeCents,
      totalCents: row.total_cents,
    },
  });
  return toNotice(row);
}
