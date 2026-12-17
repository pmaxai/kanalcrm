import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { insuranceText } from '../invoices/pdf.js';
import { formatPhone } from '../phone.js';
import type { DamageReportContent, DamageReportPhoto } from './content.js';
import { drawMarkings, type Rect } from './markings.js';

const require = createRequire(import.meta.url);
/** PDF/A needs embedded fonts; the standard fonts of PDF readers are not embedded. */
const FONTS = {
  regular: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
  bold: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
  mono: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf'),
};

/** Photos in the PDF, the rest only in the list (PO decision, 17.12.2026). */
export const MAX_PHOTOS = 16;
const MM = 72 / 25.4;
const LEFT = 20 * MM;
const RIGHT = 210 * MM - 20 * MM;
const WIDTH = RIGHT - LEFT;
const BOTTOM = 297 * MM - 22 * MM;
const GREY = '#555555';
const PHASES = { before: 'Vorher', after: 'Nachher' } as const;

const viennaTime = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
/** „15.12.2026, 10:05“ in Vienna */
export const formatInstant = (iso: string) => viennaTime.format(new Date(iso));
const viennaDay = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** „12:05“ for 12 minutes 5 seconds, „1:02:05“ from an hour on */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** „412,3 MB“, decimal megabytes as in the Files app */
export const formatSize = (bytes: number) =>
  `${(bytes / 1_000_000).toLocaleString('de-AT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;

const oneLine = (address: { street: string; postalCode: string; city: string; country: string }) =>
  `${address.street}, ${address.postalCode} ${address.city}${address.country === 'AT' ? '' : `, ${address.country}`}`;

export interface DamageReportForPdf {
  version: number;
  createdAt: Date;
  content: DamageReportContent;
}

/** pdfkit opens an image once and can place it several times; its types lack the method. */
interface OpenedImage {
  width: number;
  height: number;
}
const openImage = (doc: PDFKit.PDFDocument, data: Buffer): OpenedImage =>
  (doc as unknown as { openImage(src: Buffer): OpenedImage }).openImage(data);

export const damageReportFileName = (report: DamageReportForPdf) =>
  `Schadensbericht-${report.content.jobNumber}-Fassung-${report.version}.pdf`;

/**
 * The damage report as PDF/A-3b: facts, damage, cause, measures, result, up to 16 photos and a list
 * of all photos with time and checksum. Made from the copied content and the originals only, so
 * each version gives the same document every time.
 */
export async function renderDamageReportPdf(
  report: DamageReportForPdf,
  /** The preview of a photo (media/preview.ts), undefined if not readable */
  loadPreview: (photo: DamageReportPhoto) => Promise<Buffer | undefined>,
): Promise<Buffer> {
  const { content } = report;
  const title = `Schadensbericht Auftrag ${content.jobNumber}`;
  const doc = new PDFDocument({
    size: 'A4',
    pdfVersion: '1.7',
    subset: 'PDF/A-3b',
    lang: 'de-AT',
    margins: { top: 18 * MM, bottom: 18 * MM, left: LEFT, right: 20 * MM },
    info: {
      Title: title,
      Author: content.seller.name,
      Subject: 'Schadensbericht',
      CreationDate: report.createdAt,
      ModDate: report.createdAt,
    },
    bufferPages: true,
  });
  doc.registerFont('regular', FONTS.regular);
  doc.registerFont('bold', FONTS.bold);
  doc.registerFont('mono', FONTS.mono);
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );

  const ensureSpace = (height: number) => {
    if (doc.y + height > BOTTOM) doc.addPage();
  };
  const heading = (text: string) => {
    ensureSpace(40);
    doc.moveDown(0.8).font('bold').fontSize(12).fillColor('black').text(text, LEFT, doc.y, {
      width: WIDTH,
    });
    doc.moveDown(0.3);
  };
  const paragraph = (text: string) => {
    doc.font('regular').fontSize(10).fillColor('black').text(text, LEFT, doc.y, { width: WIDTH });
  };
  const facts = (rows: [string, string | undefined][]) => {
    for (const [label, value] of rows) {
      if (!value) continue;
      ensureSpace(14);
      const top = doc.y;
      doc
        .font('regular')
        .fontSize(9)
        .fillColor(GREY)
        .text(label, LEFT, top, { width: 40 * MM });
      doc
        .fontSize(10)
        .fillColor('black')
        .text(value, LEFT + 42 * MM, top, { width: WIDTH - 42 * MM });
      doc.y = Math.max(doc.y, top + 13);
    }
  };

  // Letterhead and title
  const seller = content.seller;
  doc
    .font('bold')
    .fontSize(13)
    .text(seller.name, LEFT, 18 * MM, { width: WIDTH, align: 'right' });
  doc
    .font('regular')
    .fontSize(8.5)
    .fillColor(GREY)
    .text(
      [
        oneLine(seller.address),
        seller.phone && `Tel. ${formatPhone(seller.phone)}`,
        seller.email,
        seller.website,
      ]
        .filter(Boolean)
        .join(' · '),
      { width: WIDTH, align: 'right' },
    );
  doc.moveDown(2).font('bold').fontSize(18).fillColor('black').text('Schadensbericht', LEFT);
  doc
    .font('regular')
    .fontSize(10)
    .fillColor(GREY)
    .text(
      `Auftrag ${content.jobNumber} · Fassung ${report.version} vom ${viennaDay.format(report.createdAt)}`,
    );

  heading('Auftrag');
  facts([
    ['Leistungsort', oneLine(content.property.address)],
    ['Einheit', content.property.unit],
    ['Objektnummer', content.property.managerReference],
    ['Auftraggeber', `${content.client.name}, ${oneLine(content.client.address)}`],
    [
      'Rechnungsempfänger',
      content.billTo && `${content.billTo.name}, ${oneLine(content.billTo.address)}`,
    ],
    ['Versicherung', content.insurance && insuranceText(content.insurance)],
    ['Gemeldet', formatInstant(content.reportedAt)],
    ['Ankunft', content.arrivedAt && formatInstant(content.arrivedAt)],
    ['Ende', content.endedAt && formatInstant(content.endedAt)],
    ['Techniker', content.technicians.join(', ')],
  ]);

  heading('Schadensbild');
  facts([
    ['Bereich', content.problemArea],
    ['Wo', content.side],
    ['Meldung', content.description],
    ['Symptome', content.symptoms],
  ]);

  heading('Ursache');
  paragraph([content.causes.join(', '), content.causeNote].filter(Boolean).join('. '));

  heading('Maßnahmen');
  paragraph([content.methods.join(', '), content.measures].filter(Boolean).join('. '));

  heading('Ergebnis');
  paragraph([content.result, content.resultNote].filter(Boolean).join(': '));

  // Photos: before, then after, two per row; a marked one fills a row, original and marked.
  const ordered = [
    ...content.photos.filter((photo) => photo.phase === 'before'),
    ...content.photos.filter((photo) => photo.phase === 'after'),
  ];
  const caption = (photo: DamageReportPhoto, index: number) =>
    `${index + 1}. ${PHASES[photo.phase]}, ${formatInstant(photo.capturedAt)}, ${photo.capturedBy}`;
  if (ordered.length > 0) {
    heading('Fotos');
    const cell = { width: (WIDTH - 6 * MM) / 2, height: 62 * MM };
    const rowHeight = cell.height + 16;
    let column = 0;
    let rowTop = doc.y;
    const nextRow = () => {
      column = 0;
      rowTop += rowHeight;
    };
    /** One photo in a cell; returns where the picture went, to draw markings over it. */
    const place = (image: OpenedImage | undefined, text: string) => {
      const x = LEFT + column * (cell.width + 6 * MM);
      let area: Rect | undefined;
      if (image) {
        const scale = Math.min(cell.width / image.width, cell.height / image.height);
        area = {
          x: x + (cell.width - image.width * scale) / 2,
          y: rowTop,
          width: image.width * scale,
          height: image.height * scale,
        };
        // An opened image is embedded once, also when it shows twice.
        doc.image(image as unknown as Buffer, area.x, area.y, {
          width: area.width,
          height: area.height,
        });
      } else {
        doc
          .font('regular')
          .fontSize(9)
          .fillColor(GREY)
          .text('Foto nicht lesbar', x, rowTop + cell.height / 2, {
            width: cell.width,
            align: 'center',
          });
      }
      doc
        .font('regular')
        .fontSize(8)
        .fillColor(GREY)
        .text(text, x, rowTop + cell.height + 2, { width: cell.width });
      return area;
    };
    for (const [index, photo] of ordered.slice(0, MAX_PHOTOS).entries()) {
      const marked = photo.annotation && photo.annotation.length > 0;
      if (marked && column === 1) nextRow();
      if (column === 0 && rowTop + rowHeight > BOTTOM) {
        doc.addPage();
        rowTop = doc.y;
      }
      const preview = await loadPreview(photo);
      const image = preview ? openImage(doc, preview) : undefined;
      if (marked) {
        place(image, `${caption(photo, index)}, Original`);
        column = 1;
        const area = place(image, `${index + 1}. ${PHASES[photo.phase]}, mit Markierungen`);
        if (area && photo.annotation) drawMarkings(doc, photo.annotation, area);
        nextRow();
        continue;
      }
      place(image, caption(photo, index));
      if (column === 1) nextRow();
      else column = 1;
    }
    doc.y = column === 0 ? rowTop : rowTop + rowHeight;
    doc.x = LEFT;
    if (ordered.length > MAX_PHOTOS) {
      const more = ordered.length - MAX_PHOTOS;
      paragraph(
        `${more === 1 ? 'Ein weiteres Foto steht' : `${more} weitere Fotos stehen`} nur im Verzeichnis; die Originale gibt es auf Anfrage.`,
      );
    }

    heading('Verzeichnis der Fotos');
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(GREY)
      .text(
        'Aufnahme laut iPhone, Eingang laut Server. Die Prüfsumme (SHA-256) gehört zum unveränderten Original, das im CRM liegt; die Fotos oben sind verkleinert.',
        LEFT,
        doc.y,
        { width: WIDTH },
      );
    doc.moveDown(0.4);
    for (const [index, photo] of ordered.entries()) {
      ensureSpace(26);
      doc
        .font('regular')
        .fontSize(8.5)
        .fillColor('black')
        .text(
          `${caption(photo, index)} · Eingang ${formatInstant(photo.receivedAt)} · ${photo.device}`,
          LEFT,
          doc.y,
          { width: WIDTH },
        );
      doc.font('mono').fontSize(7.5).fillColor(GREY).text(photo.sha256, { width: WIDTH });
      doc.moveDown(0.3);
    }
  }

  // Videos of the sewer camera: only listed, the originals are too large for a PDF.
  const videos = [
    ...(content.videos ?? []).filter((video) => video.phase === 'before'),
    ...(content.videos ?? []).filter((video) => video.phase === 'after'),
  ];
  if (videos.length > 0) {
    heading('Videos der Kanalkamera');
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(GREY)
      .text(
        'Aus der Fotomediathek des iPhones übernommen, Eingang laut Server. Die Prüfsumme (SHA-256) gehört zum unveränderten Original, das im CRM liegt; die Videos gibt es auf Anfrage.',
        LEFT,
        doc.y,
        { width: WIDTH },
      );
    doc.moveDown(0.4);
    for (const [index, video] of videos.entries()) {
      ensureSpace(38);
      const facts = [
        `${index + 1}. ${PHASES[video.phase]}`,
        video.recordedAt && `aufgenommen ${formatInstant(video.recordedAt)}`,
        video.durationSeconds !== undefined && `Länge ${formatDuration(video.durationSeconds)}`,
        formatSize(video.sizeBytes),
      ].filter(Boolean);
      doc
        .font('regular')
        .fontSize(8.5)
        .fillColor('black')
        .text(facts.join(' · '), LEFT, doc.y, { width: WIDTH });
      doc
        .fillColor(GREY)
        .text(
          `Quelle Kanalkamera · übernommen ${formatInstant(video.capturedAt)}, ${video.capturedBy} · Eingang ${formatInstant(video.receivedAt)} · ${video.device}`,
          { width: WIDTH },
        );
      doc.font('mono').fontSize(7.5).text(video.sha256, { width: WIDTH });
      doc.moveDown(0.3);
    }
  }

  // Footer with page numbers on every page
  const range = doc.bufferedPageRange();
  for (let page = range.start; page < range.start + range.count; page += 1) {
    doc.switchToPage(page);
    // Below the bottom margin pdfkit would start a new page.
    doc.page.margins.bottom = 0;
    doc
      .font('regular')
      .fontSize(7.5)
      .fillColor(GREY)
      .text(
        `${title}, Fassung ${report.version} · Seite ${page - range.start + 1} von ${range.count}`,
        LEFT,
        297 * MM - 14 * MM,
        { width: WIDTH, align: 'center', lineBreak: false },
      );
  }
  doc.end();
  return done;
}
