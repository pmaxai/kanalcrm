import type { components } from '@kanalcrm/contracts';
import {
  addressLines,
  BOLD,
  BOTTOM,
  drawAmounts,
  drawPayment,
  FONT,
  LEFT,
  MM,
  RIGHT,
  startLetter,
  WIDTH,
} from '../documents/letter.js';
import { formatDate, formatEuro, formatMonth } from '../format.js';

type Invoice = components['schemas']['Invoice'];

function title(invoice: Invoice): string {
  const kind =
    invoice.kind === 'cancellation'
      ? 'Stornorechnung'
      : invoice.billingMonth
        ? 'Sammelrechnung'
        : 'Rechnung';
  return `${kind} ${invoice.number ?? ''}`.trim();
}

/** "14.12.2026 · Auftrag 2026-0012 · Top 3 · Bestellnummer 4711" */
function sectionHeading(section: NonNullable<Invoice['sections']>[number]): string {
  return [
    formatDate(section.serviceDate),
    `Auftrag ${section.jobNumber}`,
    section.unit,
    section.purchaseOrderNumber ? `Bestellnummer ${section.purchaseOrderNumber}` : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "Beispiel Versicherung AG, Polizzennummer P-1, Schadennummer S-2, Schadendatum 10.12.2026, Versicherungsnehmer Mia" */
export function insuranceText(insurance: NonNullable<Invoice['insurance']>): string {
  return [
    insurance.insurerName,
    insurance.policyNumber && `Polizzennummer ${insurance.policyNumber}`,
    insurance.claimNumber && `Schadennummer ${insurance.claimNumber}`,
    insurance.damageDate && `Schadendatum ${formatDate(insurance.damageDate)}`,
    `Versicherungsnehmer ${insurance.policyholderName}`,
  ]
    .filter(Boolean)
    .join(', ');
}

type Row =
  | { type: 'heading'; text: string; note?: string }
  | { type: 'line'; item: Invoice['lineItems'][number] }
  | { type: 'subtotal'; cents: number };

/** A single invoice lists its lines; a collective invoice a heading and subtotal per visit. */
function rowsOf(invoice: Invoice): Row[] {
  if (!invoice.sections) return invoice.lineItems.map((item) => ({ type: 'line', item }));
  return invoice.sections.flatMap((section): Row[] => [
    {
      type: 'heading',
      text: sectionHeading(section),
      ...(section.client
        ? {
            note: `Im Auftrag von: ${section.client.name}, ${addressLines(section.client.address).join(', ')}`,
          }
        : {}),
    },
    ...section.lineItems.map((item): Row => ({ type: 'line', item })),
    { type: 'subtotal', cents: section.netTotalCents },
  ]);
}

/** Where the text of a line starts; section headings start there too. */
const TEXT_X = LEFT + 10 * MM;

/** Columns of the line item table: position, text, quantity, unit price, amount. */
const COLUMNS = [
  { x: LEFT, width: 10 * MM, align: 'left' as const },
  { x: TEXT_X, width: WIDTH - 85 * MM, align: 'left' as const },
  { x: RIGHT - 75 * MM, width: 15 * MM, align: 'right' as const },
  { x: RIGHT - 58 * MM, width: 28 * MM, align: 'right' as const },
  { x: RIGHT - 28 * MM, width: 28 * MM, align: 'right' as const },
];

/**
 * The invoice as PDF, only from what was copied into it when it was created (CLAUDE.md, rule 6).
 * A4, address window after DIN 5008 form B, with an EPC QR code for paying by banking app.
 */
export async function renderInvoicePdf(invoice: Invoice): Promise<Buffer> {
  const name = title(invoice);
  const seller = invoice.seller;
  const dates = (invoice.sections ?? []).map((section) => section.serviceDate).sort();
  const period =
    dates.length > 0
      ? dates[0] === dates.at(-1)
        ? formatDate(dates[0] ?? '')
        : `${formatDate(dates[0] ?? '')} – ${formatDate(dates.at(-1) ?? '')}`
      : undefined;
  const facts: [string, string][] = [
    ['Rechnungsnummer', invoice.number ?? '–'],
    ['Rechnungsdatum', invoice.issueDate ? formatDate(invoice.issueDate) : '–'],
    ...(invoice.billingMonth
      ? ([
          ['Abrechnungsmonat', formatMonth(invoice.billingMonth)],
          ['Leistungszeitraum', period ?? formatDate(invoice.serviceDate)],
        ] as [string, string][])
      : ([['Leistungsdatum', formatDate(invoice.serviceDate)]] as [string, string][])),
    ...(invoice.recipient.customerNumber !== undefined
      ? [['Kundennummer', String(invoice.recipient.customerNumber)] as [string, string]]
      : []),
    ...(invoice.jobNumber ? [['Auftrag', invoice.jobNumber] as [string, string]] : []),
    ...(invoice.purchaseOrderNumber
      ? [['Bestellnummer', invoice.purchaseOrderNumber] as [string, string]]
      : []),
    ...(invoice.recipient.vatId ? [['Ihre UID', invoice.recipient.vatId] as [string, string]] : []),
  ];
  const { doc, finish } = startLetter({
    title: name,
    subject: invoice.billingMonth
      ? `Sammelrechnung ${formatMonth(invoice.billingMonth)}`
      : `Auftrag ${invoice.jobNumber ?? ''}`,
    seller,
    recipient: invoice.recipient,
    facts,
    ...(invoice.issuedAt ? { issuedAt: new Date(invoice.issuedAt) } : {}),
  });

  // What was done where
  const location = invoice.serviceLocation;
  const where = [
    addressLines(location.address).join(', '),
    location.unit,
    location.managerReference ? `Objektnummer ${location.managerReference}` : undefined,
  ]
    .filter(Boolean)
    .join(', ');
  doc.moveDown(0.5).font(FONT).fontSize(10).text(`Leistungsort: ${where}`, { width: WIDTH });
  if (invoice.client) {
    doc.text(
      `Im Auftrag von: ${invoice.client.name}, ${addressLines(invoice.client.address).join(', ')}`,
      {
        width: WIDTH,
      },
    );
  }

  if (invoice.insurance) {
    doc.text(`Versicherungsfall: ${insuranceText(invoice.insurance)}`, { width: WIDTH });
  }

  if (invoice.kind === 'cancellation' && invoice.cancels) {
    const original = `Rechnung ${invoice.cancels.number ?? ''}${invoice.cancels.issueDate ? ` vom ${formatDate(invoice.cancels.issueDate)}` : ''}`;
    doc
      .moveDown(0.5)
      .font(BOLD)
      .text(`Diese Stornorechnung hebt die ${original} vollständig auf.`, { width: WIDTH });
    if (invoice.cancellationReason)
      doc.font(FONT).text(`Grund: ${invoice.cancellationReason}`, { width: WIDTH });
  }

  // Line items
  let y = doc.y + 12;
  const row = (cells: string[], font: string, top: number) => {
    doc.font(font).fontSize(9.5);
    const heights = cells.map((cell, index) =>
      doc.heightOfString(cell, { width: COLUMNS[index]?.width ?? 0 }),
    );
    cells.forEach((cell, index) => {
      const column = COLUMNS[index];
      if (column) doc.text(cell, column.x, top, { width: column.width, align: column.align });
    });
    return Math.max(...heights);
  };
  const header = ['Pos.', 'Bezeichnung', 'Menge', 'Einzelpreis', 'Betrag'];
  y += row(header, BOLD, y) + 4;
  doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.5).strokeColor('#999999').stroke();
  y += 5;
  let index = 0;
  const textWidth = RIGHT - TEXT_X;
  for (const entry of rowsOf(invoice)) {
    doc.font(entry.type === 'line' ? FONT : BOLD).fontSize(9.5);
    const height =
      entry.type === 'line'
        ? doc.heightOfString(entry.item.description, { width: COLUMNS[1]?.width ?? 0 })
        : entry.type === 'heading'
          ? doc.heightOfString(entry.text, { width: textWidth }) + (entry.note ? 14 : 0) + 20
          : 12;
    if (y + height > BOTTOM) {
      doc.addPage();
      y = 20 * MM;
      y += row(header, BOLD, y) + 9;
    }
    if (entry.type === 'line') {
      index += 1;
      const { item } = entry;
      y +=
        row(
          [
            String(index),
            item.description,
            String(item.quantity),
            formatEuro(item.unitPriceCents),
            formatEuro(item.amountCents),
          ],
          FONT,
          y,
        ) + 6;
    } else if (entry.type === 'heading') {
      y += 4;
      doc.font(BOLD).fontSize(9.5).text(entry.text, TEXT_X, y, { width: textWidth });
      y = doc.y + 2;
      if (entry.note) {
        doc.font(FONT).fontSize(9).text(entry.note, TEXT_X, y, { width: textWidth });
        y = doc.y + 2;
      }
      y += 4;
    } else {
      doc.font(BOLD).fontSize(9.5);
      doc.text('Zwischensumme netto', TEXT_X, y, {
        width: RIGHT - 28 * MM - TEXT_X - 4,
        align: 'right',
      });
      doc.text(formatEuro(entry.cents), RIGHT - 28 * MM, y, { width: 28 * MM, align: 'right' });
      y += 18;
    }
  }
  doc.moveTo(LEFT, y).lineTo(RIGHT, y).stroke();
  y += 6;

  // Totals
  const totals: [string, string, boolean][] =
    invoice.vat.ratePercent > 0
      ? [
          ['Summe netto', formatEuro(invoice.netTotalCents), false],
          [`Umsatzsteuer ${invoice.vat.ratePercent} %`, formatEuro(invoice.vatCents), false],
          ['Gesamtbetrag', formatEuro(invoice.grossTotalCents), true],
        ]
      : [['Gesamtbetrag', formatEuro(invoice.grossTotalCents), true]];
  if (y + totals.length * 15 + 150 > BOTTOM) {
    doc.addPage();
    y = 20 * MM;
  }
  y = drawAmounts(doc, totals, y) + 8;
  doc.font(FONT).fontSize(9.5);
  if (invoice.vat.note) {
    doc.text(invoice.vat.note, LEFT, y, { width: WIDTH });
    y = doc.y + 8;
  }

  // Payment with QR code
  if (invoice.kind === 'invoice' && invoice.bankAccount && invoice.number) {
    await drawPayment(doc, y, {
      seller,
      account: invoice.bankAccount,
      amountCents: invoice.grossTotalCents,
      reference: `Rechnung ${invoice.number}`,
      ...(invoice.dueDate
        ? {
            lead: `Zahlbar ohne Abzug bis ${formatDate(invoice.dueDate)}${invoice.paymentTermDays !== undefined ? ` (${invoice.paymentTermDays} Tage)` : ''}.`,
          }
        : {}),
    });
  }
  return finish();
}

/** File name for downloads: "Rechnung-2026-0001.pdf". */
export function pdfFileName(invoice: Invoice): string {
  return `${title(invoice).replace(/\s+/g, '-')}.pdf`;
}
