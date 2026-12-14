import type { components } from '@kanalcrm/contracts';
import {
  BOLD,
  drawPayment,
  FONT,
  LEFT,
  MM,
  RIGHT,
  startLetter,
  WIDTH,
} from '../documents/letter.js';
import { formatDate, formatEuro } from '../format.js';
import { LEVEL_TITLES } from './stages.js';

type DunningNotice = components['schemas']['DunningNotice'];
type Seller = components['schemas']['InvoiceSeller'];
type BankAccount = components['schemas']['InvoiceBankAccount'];

/** Copies only the PDF needs; the API does not show them. */
export interface NoticeForPdf extends DunningNotice {
  seller: Seller;
  bankAccount: BankAccount;
}

/** "10,73 %" */
function percent(basisPoints: number): string {
  return `${(basisPoints / 100).toFixed(2).replace('.', ',')} %`;
}

function text(notice: DunningNotice): string {
  const invoice = `Rechnung ${notice.invoiceNumber} vom ${formatDate(notice.invoiceDate)}`;
  const deadline = formatDate(notice.deadline);
  if (notice.level === 'reminder') {
    return (
      `Sicher ist es Ihrer Aufmerksamkeit entgangen: Unsere ${invoice} war am ` +
      `${formatDate(notice.invoiceDueDate)} fällig und ist noch offen. Bitte überweisen Sie den ` +
      `offenen Betrag bis ${deadline}. Hat sich Ihre Zahlung mit diesem Schreiben überschnitten, ` +
      'betrachten Sie es bitte als gegenstandslos.'
    );
  }
  if (notice.level === 'first_dunning') {
    return (
      `Unsere ${invoice} ist seit ${formatDate(notice.invoiceDueDate)} fällig und trotz unserer ` +
      `Zahlungserinnerung noch offen. Bitte überweisen Sie den Gesamtbetrag bis ${deadline}.`
    );
  }
  return (
    `Trotz Zahlungserinnerung und 1. Mahnung ist unsere ${invoice} noch offen. Bitte überweisen ` +
    `Sie den Gesamtbetrag bis spätestens ${deadline}. Danach müssen wir die Forderung an ein ` +
    'Inkassobüro oder einen Anwalt übergeben, wodurch weitere Kosten entstehen können.'
  );
}

/** Reminder or dunning letter as PDF, only from what was copied into it when it was written. */
export async function renderNoticePdf(notice: NoticeForPdf): Promise<Buffer> {
  const title = LEVEL_TITLES[notice.level];
  const { doc, finish } = startLetter({
    title,
    subject: `Rechnung ${notice.invoiceNumber}`,
    issuedAt: new Date(notice.createdAt),
    seller: notice.seller,
    recipient: notice.recipient,
    facts: [
      ['Datum', formatDate(notice.issueDate)],
      ['Rechnungsnummer', notice.invoiceNumber],
      ['Rechnungsdatum', formatDate(notice.invoiceDate)],
      ['Fällig seit', formatDate(notice.invoiceDueDate)],
      ...(notice.recipient.customerNumber !== undefined
        ? [['Kundennummer', String(notice.recipient.customerNumber)] as [string, string]]
        : []),
      ...(notice.jobNumber ? [['Auftrag', notice.jobNumber] as [string, string]] : []),
    ],
  });

  doc.moveDown(0.8).font(FONT).fontSize(10).text(text(notice), LEFT, doc.y, { width: WIDTH });

  // Amounts: label on the left, amount on the right; labels may wrap.
  let y = doc.y + 14;
  const labelWidth = WIDTH - 32 * MM;
  const row = (label: string, cents: number, strong = false) => {
    doc.font(strong ? BOLD : FONT).fontSize(strong ? 11 : 9.5);
    const height = doc.heightOfString(label, { width: labelWidth });
    doc.text(label, LEFT, y, { width: labelWidth });
    doc.text(formatEuro(cents), RIGHT - 28 * MM, y, { width: 28 * MM, align: 'right' });
    y += height + (strong ? 6 : 4);
  };
  row(`Rechnungsbetrag ${notice.invoiceNumber}`, notice.invoiceGrossCents);
  if (notice.paidCents > 0) row('Bereits bezahlt', -notice.paidCents);
  if (notice.interestCents > 0 || notice.feeCents > 0) row('Offen', notice.openCents);
  for (const segment of notice.interest) {
    const basis = notice.consumer ? '' : ' (Basiszinssatz plus 9,2 Prozentpunkte)';
    row(
      `Verzugszinsen ${percent(segment.rateBasisPoints)} im Jahr${basis} auf ` +
        `${formatEuro(segment.principalCents)} vom ${formatDate(segment.from)} bis ` +
        `${formatDate(segment.until)} (${segment.days} ${segment.days === 1 ? 'Tag' : 'Tage'})`,
      segment.cents,
    );
  }
  if (notice.feeCents > 0) row('Pauschale für Betreibungskosten (§ 458 UGB)', notice.feeCents);
  doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.5).strokeColor('#999999').stroke();
  y += 6;
  row(notice.level === 'reminder' ? 'Offener Betrag' : 'Gesamtbetrag', notice.totalCents, true);

  await drawPayment(doc, y + 14, {
    seller: notice.seller,
    account: notice.bankAccount,
    amountCents: notice.totalCents,
    reference: `Rechnung ${notice.invoiceNumber}`,
    lead: `Zahlbar bis ${formatDate(notice.deadline)}.`,
  });
  return finish();
}

/** File name for downloads: "1-Mahnung-2026-0001.pdf". */
export function noticeFileName(notice: DunningNotice): string {
  return `${LEVEL_TITLES[notice.level].replace(/\.?\s+/g, '-')}-${notice.invoiceNumber}.pdf`;
}
