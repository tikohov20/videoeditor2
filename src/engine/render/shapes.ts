/** Outlines of the built-in shapes. Each traces a `w`×`h` box centered on (0,0), so it stretches with the clip. */
import type { ShapeKind } from '../../core/types';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function polygon(ctx: Ctx, points: readonly (readonly [number, number])[], w: number, h: number) {
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
  ctx.closePath();
}

/** `n` corners on an ellipse filling the box, first one at the top. */
function regular(n: number, inner?: number): [number, number][] {
  const count = inner ? n * 2 : n;
  return Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const r = inner && i % 2 ? inner : 0.5;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

const POLYGONS: Partial<Record<ShapeKind, readonly (readonly [number, number])[]>> = {
  triangle: [[0, -0.5], [0.5, 0.5], [-0.5, 0.5]],
  diamond: [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]],
  pentagon: regular(5),
  hexagon: regular(6),
  star: regular(5, 0.2),
  cross: [[-0.17, -0.5], [0.17, -0.5], [0.17, -0.17], [0.5, -0.17], [0.5, 0.17], [0.17, 0.17], [0.17, 0.5], [-0.17, 0.5], [-0.17, 0.17], [-0.5, 0.17], [-0.5, -0.17], [-0.17, -0.17]],
  chevron: [[-0.5, -0.5], [0.05, -0.5], [0.5, 0], [0.05, 0.5], [-0.5, 0.5], [-0.05, 0]],
};

/** The head keeps its proportions when the arrow is made longer. */
function arrow(ctx: Ctx, w: number, h: number, double: boolean) {
  const head = Math.min(h * 0.9, w * (double ? 0.4 : 0.6));
  const shaft = h * 0.17;
  const right = w / 2;
  const left = -w / 2;
  ctx.moveTo(right, 0);
  ctx.lineTo(right - head, h / 2);
  ctx.lineTo(right - head, shaft);
  if (double) {
    ctx.lineTo(left + head, shaft);
    ctx.lineTo(left + head, h / 2);
    ctx.lineTo(left, 0);
    ctx.lineTo(left + head, -h / 2);
    ctx.lineTo(left + head, -shaft);
  } else {
    ctx.lineTo(left, shaft);
    ctx.lineTo(left, -shaft);
  }
  ctx.lineTo(right - head, -shaft);
  ctx.lineTo(right - head, -h / 2);
  ctx.closePath();
}

function heart(ctx: Ctx, w: number, h: number) {
  ctx.moveTo(0, h * 0.5);
  ctx.bezierCurveTo(-w * 0.2, h * 0.3, -w * 0.5, h * 0.08, -w * 0.5, -h * 0.17);
  ctx.bezierCurveTo(-w * 0.5, -h * 0.4, -w * 0.3, -h * 0.5, -w * 0.2, -h * 0.5);
  ctx.bezierCurveTo(-w * 0.1, -h * 0.5, 0, -h * 0.42, 0, -h * 0.28);
  ctx.bezierCurveTo(0, -h * 0.42, w * 0.1, -h * 0.5, w * 0.2, -h * 0.5);
  ctx.bezierCurveTo(w * 0.3, -h * 0.5, w * 0.5, -h * 0.4, w * 0.5, -h * 0.17);
  ctx.bezierCurveTo(w * 0.5, h * 0.08, w * 0.2, h * 0.3, 0, h * 0.5);
  ctx.closePath();
}

/** A rounded box over the top 78% of the box, with a tail below it. */
function bubble(ctx: Ctx, w: number, h: number) {
  const bottom = h * 0.28;
  const top = -h / 2;
  const x = w / 2;
  const r = Math.min(w, h) * 0.14;
  ctx.moveTo(-x + r, top);
  ctx.arcTo(x, top, x, bottom, r);
  ctx.arcTo(x, bottom, -x, bottom, r);
  ctx.lineTo(-w * 0.05, bottom);
  ctx.lineTo(-w * 0.25, h / 2);
  ctx.lineTo(-w * 0.25, bottom);
  ctx.arcTo(-x, bottom, -x, top, r);
  ctx.arcTo(-x, top, x, top, r);
  ctx.closePath();
}

export function traceShape(ctx: Ctx, shape: ShapeKind, w: number, h: number, cornerRadius = 0) {
  ctx.beginPath();
  const points = POLYGONS[shape];
  if (points) polygon(ctx, points, w, h);
  else if (shape === 'circle') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (shape === 'rounded') ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(cornerRadius, w / 2, h / 2));
  else if (shape === 'arrow') arrow(ctx, w, h, false);
  else if (shape === 'doubleArrow') arrow(ctx, w, h, true);
  else if (shape === 'heart') heart(ctx, w, h);
  else if (shape === 'bubble') bubble(ctx, w, h);
  else ctx.rect(-w / 2, -h / 2, w, h);
}
