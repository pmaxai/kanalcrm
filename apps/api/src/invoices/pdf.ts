import PDFDocument from 'pdfkit';
import type { components } from '@kanalcrm/contracts';
import { formatDate, formatEuro, formatIban } from '../format.js';
import { epcPayload, qrPng } from './epc-qr.js';

type Invoice = components['schemas']['Invoice'];
type Address = components['schemas']['Address'];

const MM = 72 / 25.4;
const PAGE = { width: 210 * MM, height: 297 * MM };
const LEFT = 20 * MM;
const RIGHT = PAGE.width - 15 * MM;
const WIDTH = RIGHT - LEFT;
const BOTTOM = PAGE.height - 25 * MM;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const GREY = '#555555';

function addressLines(address: Address): string[] {
  return [
    address.street,
    `${address.postalCode} ${address.city}`,
    ...(address.country === 'AT' ? [] : [address.country]),
  ];
}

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
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 15 * MM, bottom: 15 * MM, left: LEFT, right: PAGE.width - RIGHT },
    info: { Title: name, Author: invoice.seller.name, Subject: `Auftrag ${invoice.jobNumber}` },
    bufferPages: true,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );

  const seller = invoice.seller;
  // Letterhead on the right
  const contact = [
    ...addressLines(seller.address),
    seller.phone ? `Tel. ${seller.phone}` : undefined,
    seller.email,
    seller.website,
  ].filter((line): line is string => Boolean(line));
  doc
    .font(BOLD)
    .fontSize(14)
    .text(seller.name, LEFT, 15 * MM, { width: WIDTH, align: 'right' });
  doc
    .font(FONT)
    .fontSize(9)
    .fillColor(GREY)
    .text(contact.join('\n'), { width: WIDTH, align: 'right' });

  // Return address and recipient in the window (DIN 5008 form B: 45 mm from the top)
  doc.fontSize(7).text([seller.name, ...addressLines(seller.address)].join(' · '), LEFT, 45 * MM, {
    width: 85 * MM,
  });
  doc
    .fillColor('black')
    .fontSize(11)
    .text(
      [invoice.recipient.name, ...addressLines(invoice.recipient.address)].join('\n'),
      LEFT,
      52 * MM,
      {
        width: 85 * MM,
      },
    );

  // Facts on the right of the window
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
  let factY = 52 * MM;
  for (const [label, value] of facts) {
    doc
      .fontSize(9)
      .fillColor(GREY)
      .text(label, RIGHT - 75 * MM, factY, { width: 35 * MM });
    doc.fillColor('black').text(value, RIGHT - 40 * MM, factY, { width: 40 * MM, align: 'right' });
    factY += 13;
  }

  // Heading and what was done where
  doc
    .font(BOLD)
    .fontSize(16)
    .text(name, LEFT, 100 * MM, { width: WIDTH });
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
  for (const [label, value, strong] of totals) {
    doc.font(strong ? BOLD : FONT).fontSize(strong ? 11 : 9.5);
    doc.text(label, RIGHT - 85 * MM, y, { width: 55 * MM, align: 'right' });
    doc.text(value, RIGHT - 28 * MM, y, { width: 28 * MM, align: 'right' });
    y += strong ? 16 : 13;
  }
  y += 8;
  doc.font(FONT).fontSize(9.5);
  if (invoice.vat.note) {
    doc.text(invoice.vat.note, LEFT, y, { width: WIDTH });
    y = doc.y + 8;
  }

  // Payment with QR code
  if (invoice.kind === 'invoice' && invoice.bankAccount && invoice.number) {
    const account = invoice.bankAccount;
    const qrSize = 32 * MM;
    const textWidth = WIDTH - qrSize - 8 * MM;
    const payment = [
      invoice.dueDate
        ? `Zahlbar ohne Abzug bis ${formatDate(invoice.dueDate)}${invoice.paymentTermDays !== undefined ? ` (${invoice.paymentTermDays} Tage)` : ''}.`
        : undefined,
      `Bitte überweisen Sie ${formatEuro(invoice.grossTotalCents)} auf das Konto von ${seller.name}:`,
      `IBAN ${formatIban(account.iban)}${account.bic ? `, BIC ${account.bic}` : ''}${account.bankName ? `, ${account.bankName}` : ''}`,
      `Verwendungszweck: Rechnung ${invoice.number}`,
    ].filter(Boolean);
    doc.text(payment.join('\n'), LEFT, y, { width: textWidth, lineGap: 2 });
    const content = epcPayload({
      name: seller.name,
      iban: account.iban,
      bic: account.bic,
      amountCents: invoice.grossTotalCents,
      text: `Rechnung ${invoice.number}`,
    });
    if (content) {
      doc.image(await qrPng(content), RIGHT - qrSize, y - 2, { width: qrSize });
      doc
        .fontSize(7)
        .fillColor(GREY)
        .text('Zahlen mit Code', RIGHT - qrSize, y + qrSize, { width: qrSize, align: 'center' })
        .fillColor('black');
    }
  }

  // Footer with seller details on every page
  const footer = [
    seller.name,
    addressLines(seller.address).join(', '),
    seller.vatId ? `UID ${seller.vatId}` : undefined,
    seller.companyRegisterNumber
      ? `${seller.companyRegisterNumber}${seller.companyRegisterCourt ? `, ${seller.companyRegisterCourt}` : ''}`
      : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
  const range = doc.bufferedPageRange();
  for (let page = range.start; page < range.start + range.count; page += 1) {
    doc.switchToPage(page);
    // Below the bottom margin pdfkit would start a new page.
    doc.page.margins.bottom = 0;
    doc.font(FONT).fontSize(7.5).fillColor(GREY);
    doc.text(footer, LEFT, PAGE.height - 18 * MM, {
      width: WIDTH,
      align: 'center',
      lineBreak: false,
    });
    if (range.count > 1) {
      doc.text(`Seite ${page + 1} von ${range.count}`, LEFT, PAGE.height - 14 * MM, {
        width: WIDTH,
        align: 'center',
        lineBreak: false,
      });
    }
  }
  doc.end();
  return done;
}

/** File name for downloads: "Rechnung-2026-0001.pdf". */
export function pdfFileName(invoice: Invoice): string {
  return `${title(invoice).replace(/\s+/g, '-')}.pdf`;
}
