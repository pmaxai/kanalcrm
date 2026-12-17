import type { AnnotationShape } from './content.js';

/**
 * How markings look, the same in app, web and PDF (ADR 0023). Sizes are shares of the longer side
 * of the photo as shown, so a marking looks alike at any size.
 */
export const MARKING = {
  strokeWidth: 0.008,
  arrowHeadLength: 0.06,
  /** Angle of each side of the arrow head against the shaft, in degrees */
  arrowHeadAngle: 28,
  fontSize: 0.045,
  colors: { red: '#E53935', yellow: '#FDD835', white: '#FFFFFF' },
} as const;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The two short lines of an open arrow head at `to`, in the same units as the points. */
export function arrowHead(
  from: { x: number; y: number },
  to: { x: number; y: number },
  length: number,
): [{ x: number; y: number }, { x: number; y: number }] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = (MARKING.arrowHeadAngle * Math.PI) / 180;
  const side = (sign: number) => ({
    x: to.x - length * Math.cos(angle + sign * spread),
    y: to.y - length * Math.sin(angle + sign * spread),
  });
  return [side(1), side(-1)];
}

/** Minimal drawing surface of pdfkit, so the markings can be tested without a PDF. */
interface Surface {
  save(): Surface;
  restore(): Surface;
  rect(x: number, y: number, w: number, h: number): Surface;
  clip(): Surface;
  lineWidth(width: number): Surface;
  lineCap(cap: 'round'): Surface;
  lineJoin(join: 'round'): Surface;
  strokeColor(color: string): Surface;
  fillColor(color: string): Surface;
  moveTo(x: number, y: number): Surface;
  lineTo(x: number, y: number): Surface;
  ellipse(x: number, y: number, rx: number, ry: number): Surface;
  stroke(): Surface;
  font(name: string): Surface;
  fontSize(size: number): Surface;
  text(text: string, x: number, y: number, options: { lineBreak: false }): Surface;
}

/** Draws the markings over a photo drawn in `area`, clipped to it. */
export function drawMarkings(doc: Surface, shapes: readonly AnnotationShape[], area: Rect): void {
  const longer = Math.max(area.width, area.height);
  const at = (point: { x: number; y: number }) => ({
    x: area.x + point.x * area.width,
    y: area.y + point.y * area.height,
  });
  doc.save().rect(area.x, area.y, area.width, area.height).clip();
  doc
    .lineWidth(Math.max(0.5, MARKING.strokeWidth * longer))
    .lineCap('round')
    .lineJoin('round');
  for (const shape of shapes) {
    const color = MARKING.colors[shape.color];
    const points = shape.points.map(at);
    const [first, second] = points;
    if (!first) continue;
    if (shape.kind === 'text') {
      doc
        .font('bold')
        .fontSize(MARKING.fontSize * longer)
        .fillColor(color)
        .text(shape.text ?? '', first.x, first.y, { lineBreak: false });
      continue;
    }
    doc.strokeColor(color);
    if (shape.kind === 'ellipse' && second) {
      doc
        .ellipse(
          (first.x + second.x) / 2,
          (first.y + second.y) / 2,
          Math.abs(second.x - first.x) / 2,
          Math.abs(second.y - first.y) / 2,
        )
        .stroke();
      continue;
    }
    doc.moveTo(first.x, first.y);
    for (const point of points.slice(1)) doc.lineTo(point.x, point.y);
    doc.stroke();
    if (shape.kind === 'arrow' && second) {
      for (const end of arrowHead(first, second, MARKING.arrowHeadLength * longer)) {
        doc.moveTo(second.x, second.y).lineTo(end.x, end.y).stroke();
      }
    }
  }
  doc.restore();
}
