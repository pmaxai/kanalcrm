import PDFDocument from 'pdfkit';
import type { components } from '@kanalcrm/contracts';
import { formatDate, formatEuro, formatIban } from '../format.js';
import { epcPayload, qrPng } from '../invoices/epc-qr.js';

type Address = components['schemas']['Address'];
type Seller = components['schemas']['InvoiceSeller'];
type BankAccount = components['schemas']['InvoiceBankAccount'];

/** Layout of every letter the CRM writes: A4, address window after DIN 5008 form B. */
export const MM = 72 / 25.4;
export const PAGE = { width: 210 * MM, height: 297 * MM };
export const LEFT = 20 * MM;
export const RIGHT = PAGE.width - 15 * MM;
export const WIDTH = RIGHT - LEFT;
export const BOTTOM = PAGE.height - 25 * MM;
export const FONT = 'Helvetica';
export const BOLD = 'Helvetica-Bold';
export const GREY = '#555555';

export function addressLines(address: Address): string[] {
  return [
    address.street,
    `${address.postalCode} ${address.city}`,
    ...(address.country === 'AT' ? [] : [address.country]),
  ];
}

export interface Letter {
  doc: PDFKit.PDFDocument;
  /** Draws the footer on every page, ends the document and gives its bytes. */
  finish: () => Promise<Buffer>;
}

/**
 * A new letter with letterhead, return address, recipient in the window and facts beside it. The
 * cursor stands where the heading goes. Everything comes from the copies in the document.
 */
export function startLetter(options: {
  title: string;
  subject: string;
  seller: Seller;
  recipient: { name: string; address: Address };
  facts: [string, string][];
  /** When the document was issued; gives the same file on every download */
  issuedAt?: Date;
}): Letter {
  const { seller, recipient } = options;
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 15 * MM, bottom: 15 * MM, left: LEFT, right: PAGE.width - RIGHT },
    info: {
      Title: options.title,
      Author: seller.name,
      Subject: options.subject,
      ...(options.issuedAt ? { CreationDate: options.issuedAt, ModDate: options.issuedAt } : {}),
    },
    bufferPages: true,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );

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
    .text([recipient.name, ...addressLines(recipient.address)].join('\n'), LEFT, 52 * MM, {
      width: 85 * MM,
    });

  // Facts on the right of the window
  let factY = 52 * MM;
  for (const [label, value] of options.facts) {
    doc
      .fontSize(9)
      .fillColor(GREY)
      .text(label, RIGHT - 75 * MM, factY, { width: 35 * MM });
    doc.fillColor('black').text(value, RIGHT - 40 * MM, factY, { width: 40 * MM, align: 'right' });
    factY += 13;
  }

  // Heading
  doc
    .font(BOLD)
    .fontSize(16)
    .text(options.title, LEFT, 100 * MM, { width: WIDTH });

  return {
    doc,
    finish: () => {
      drawFooter(doc, seller);
      doc.end();
      return done;
    },
  };
}

/** Rows of amounts, right-aligned; the strong ones bigger, e.g. the total. */
export function drawAmounts(
  doc: PDFKit.PDFDocument,
  rows: [string, string, boolean][],
  top: number,
): number {
  let y = top;
  for (const [label, value, strong] of rows) {
    doc.font(strong ? BOLD : FONT).fontSize(strong ? 11 : 9.5);
    doc.text(label, RIGHT - 105 * MM, y, { width: 75 * MM, align: 'right' });
    doc.text(value, RIGHT - 28 * MM, y, { width: 28 * MM, align: 'right' });
    y += strong ? 16 : 13;
  }
  return y;
}

/** Payment instructions with an EPC QR code ("Zahlen mit Code") beside them. */
export async function drawPayment(
  doc: PDFKit.PDFDocument,
  top: number,
  payment: {
    seller: Seller;
    account: BankAccount;
    amountCents: number;
    reference: string;
    /** E.g. "Zahlbar ohne Abzug bis 28.12.2026 (14 Tage)." */
    lead?: string;
  },
): Promise<void> {
  const { seller, account } = payment;
  const qrSize = 32 * MM;
  const textWidth = WIDTH - qrSize - 8 * MM;
  const lines = [
    payment.lead,
    `Bitte überweisen Sie ${formatEuro(payment.amountCents)} auf das Konto von ${seller.name}:`,
    `IBAN ${formatIban(account.iban)}${account.bic ? `, BIC ${account.bic}` : ''}${account.bankName ? `, ${account.bankName}` : ''}`,
    `Verwendungszweck: ${payment.reference}`,
  ].filter(Boolean);
  doc.font(FONT).fontSize(9.5).text(lines.join('\n'), LEFT, top, { width: textWidth, lineGap: 2 });
  const content = epcPayload({
    name: seller.name,
    iban: account.iban,
    bic: account.bic,
    amountCents: payment.amountCents,
    text: payment.reference,
  });
  if (content) {
    doc.image(await qrPng(content), RIGHT - qrSize, top - 2, { width: qrSize });
    doc
      .fontSize(7)
      .fillColor(GREY)
      .text('Zahlen mit Code', RIGHT - qrSize, top + qrSize, { width: qrSize, align: 'center' })
      .fillColor('black');
  }
}

/** Footer with the seller's details on every page, and page numbers from two pages on. */
function drawFooter(doc: PDFKit.PDFDocument, seller: Seller): void {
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
}
