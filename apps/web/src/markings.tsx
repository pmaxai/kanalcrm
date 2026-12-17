import type { components } from '@kanalcrm/contracts';

export type AnnotationShape = components['schemas']['AnnotationShape'];

/**
 * How markings look, the same in app, web and PDF (ADR 0023). Sizes are shares of the longer side
 * of the photo as shown.
 */
export const MARKING = {
  strokeWidth: 0.008,
  arrowHeadLength: 0.06,
  arrowHeadAngle: 28,
  fontSize: 0.045,
  colors: { red: '#E53935', yellow: '#FDD835', white: '#FFFFFF' },
} as const;

interface Point {
  x: number;
  y: number;
}

/** The two short lines of an open arrow head at `to`. */
export function arrowHead(from: Point, to: Point, length: number): [Point, Point] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = (MARKING.arrowHeadAngle * Math.PI) / 180;
  const side = (sign: number) => ({
    x: to.x - length * Math.cos(angle + sign * spread),
    y: to.y - length * Math.sin(angle + sign * spread),
  });
  return [side(1), side(-1)];
}

/** The markings as SVG elements, in pixels of a photo of the given size. */
export function MarkingShapes({
  shapes,
  width,
  height,
}: {
  shapes: readonly AnnotationShape[];
  width: number;
  height: number;
}) {
  const longer = Math.max(width, height);
  const at = (point: Point) => ({ x: point.x * width, y: point.y * height });
  const stroke = {
    fill: 'none',
    strokeWidth: MARKING.strokeWidth * longer,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <>
      {shapes.map((shape, index) => {
        const color = MARKING.colors[shape.color];
        const points = shape.points.map(at);
        const [first, second] = points;
        if (!first) return null;
        if (shape.kind === 'text') {
          return (
            <text
              key={index}
              x={first.x}
              y={first.y}
              fill={color}
              fontSize={MARKING.fontSize * longer}
              fontWeight="bold"
              dominantBaseline="hanging"
            >
              {shape.text}
            </text>
          );
        }
        if (shape.kind === 'ellipse' && second) {
          return (
            <ellipse
              key={index}
              cx={(first.x + second.x) / 2}
              cy={(first.y + second.y) / 2}
              rx={Math.abs(second.x - first.x) / 2}
              ry={Math.abs(second.y - first.y) / 2}
              stroke={color}
              {...stroke}
            />
          );
        }
        const line = points.map((point) => `${point.x},${point.y}`).join(' ');
        if (shape.kind === 'arrow' && second) {
          const [left, right] = arrowHead(first, second, MARKING.arrowHeadLength * longer);
          return (
            <polyline
              key={index}
              points={`${line} ${left.x},${left.y} ${second.x},${second.y} ${right.x},${right.y}`}
              stroke={color}
              {...stroke}
            />
          );
        }
        return <polyline key={index} points={line} stroke={color} {...stroke} />;
      })}
    </>
  );
}
