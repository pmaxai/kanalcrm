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
import { formatDate, formatEuro } from '../format.js';

type Invoice = components['schemas']['Invoice'];

function title(invoice: Invoice): string {
  return `${invoice.kind === 'cancellation' ? 'Stornorechnung' : 'Rechnung'} ${invoice.number ?? ''}`.trim();
}

/** Columns of the line item table: position, text, quantity, unit price, amount. */
const COLUMNS = [
  { x: LEFT, width: 10 * MM, align: 'left' as const },
  { x: LEFT + 10 * MM, width: WIDTH - 85 * MM, align: 'left' as const },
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
  const facts: [string, string][] = [
    ['Rechnungsnummer', invoice.number ?? '–'],
    ['Rechnungsdatum', invoice.issueDate ? formatDate(invoice.issueDate) : '–'],
    ['Leistungsdatum', formatDate(invoice.serviceDate)],
    ...(invoice.recipient.customerNumber !== undefined
      ? [['Kundennummer', String(invoice.recipient.customerNumber)] as [string, string]]
      : []),
    ['Auftrag', invoice.jobNumber],
    ...(invoice.purchaseOrderNumber
      ? [['Bestellnummer', invoice.purchaseOrderNumber] as [string, string]]
      : []),
    ...(invoice.recipient.vatId ? [['Ihre UID', invoice.recipient.vatId] as [string, string]] : []),
  ];
  const { doc, finish } = startLetter({
    title: name,
    subject: `Auftrag ${invoice.jobNumber}`,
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
  invoice.lineItems.forEach((item, index) => {
    const cells = [
      String(index + 1),
      item.description,
      String(item.quantity),
      formatEuro(item.unitPriceCents),
      formatEuro(item.amountCents),
    ];
    doc.font(FONT).fontSize(9.5);
    const height = doc.heightOfString(item.description, { width: COLUMNS[1]?.width ?? 0 });
    if (y + height > BOTTOM) {
      doc.addPage();
      y = 20 * MM;
      y += row(header, BOLD, y) + 9;
    }
    y += row(cells, FONT, y) + 6;
  });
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
