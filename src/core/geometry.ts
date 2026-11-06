/**
 * Canvas geometry for center-anchored, rotated boxes. Pure and unit-tested.
 * All coordinates are in project pixels.
 */
import type { Transform } from './types';

export interface Point {
  x: number;
  y: number;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

const DEG = Math.PI / 180;

export const boxSize = (t: Transform) => ({ w: t.width * t.scale, h: t.height * t.scale });

/** Convert a world point into the box's local space (origin at center, unrotated). */
export function toLocal(t: Transform, p: Point): Point {
  const a = -t.rotation * DEG;
  const dx = p.x - t.x;
  const dy = p.y - t.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

export function toWorld(t: Transform, p: Point): Point {
  const a = t.rotation * DEG;
  return { x: t.x + p.x * Math.cos(a) - p.y * Math.sin(a), y: t.y + p.x * Math.sin(a) + p.y * Math.cos(a) };
}

export function hitTest(t: Transform, p: Point, padding = 0): boolean {
  const l = toLocal(t, p);
  const { w, h } = boxSize(t);
  return Math.abs(l.x) <= w / 2 + padding && Math.abs(l.y) <= h / 2 + padding;
}

/** World-space corners: nw, ne, se, sw. */
export function corners(t: Transform): Point[] {
  const { w, h } = boxSize(t);
  return [
    { x: -w / 2, y: -h / 2 },
    { x: w / 2, y: -h / 2 },
    { x: w / 2, y: h / 2 },
    { x: -w / 2, y: h / 2 },
  ].map((p) => toWorld(t, p));
}

/** Axis-aligned bounds of the rotated box. */
export function bounds(t: Transform): { left: number; top: number; right: number; bottom: number } {
  const c = corners(t);
  const xs = c.map((p) => p.x);
  const ys = c.map((p) => p.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** Unit direction of a handle in local space (e.g. 'ne' => {1,-1}). */
export const HANDLE_DIR: Record<Exclude<Handle, 'rotate'>, Point> = {
  nw: { x: -1, y: -1 },
  n: { x: 0, y: -1 },
  ne: { x: 1, y: -1 },
  e: { x: 1, y: 0 },
  se: { x: 1, y: 1 },
  s: { x: 0, y: 1 },
  sw: { x: -1, y: 1 },
  w: { x: -1, y: 0 },
};

/**
 * Resize by dragging a handle to world point `p`. The opposite edge/corner stays fixed.
 * Corner handles keep the aspect ratio (by changing `scale`) unless `free` is true.
 * Edge handles change width/height (stretching) — unless `keepAspectOnEdges` is set.
 */
export function resizeFromHandle(t: Transform, handle: Exclude<Handle, 'rotate'>, p: Point, opts: { free?: boolean; fromCenter?: boolean } = {}): Transform {
  const dir = HANDLE_DIR[handle];
  const { w, h } = boxSize(t);
  const l = toLocal(t, p);
  const isCorner = dir.x !== 0 && dir.y !== 0;
  const minSize = 4;

  // Anchor (fixed point) in local space.
  const anchor = opts.fromCenter ? { x: 0, y: 0 } : { x: (-dir.x * w) / 2, y: (-dir.y * h) / 2 };
  const factor = opts.fromCenter ? 2 : 1;

  let newW = w;
  let newH = h;
  if (dir.x !== 0) newW = Math.max(minSize, (l.x - anchor.x) * dir.x * factor);
  if (dir.y !== 0) newH = Math.max(minSize, (l.y - anchor.y) * dir.y * factor);

  let next: Transform;
  if (isCorner && !opts.free) {
    // Uniform scale: project the drag onto the diagonal.
    const k = Math.max(newW / w, newH / h);
    const scale = Math.max(0.01, t.scale * k);
    newW = t.width * scale;
    newH = t.height * scale;
    next = { ...t, scale };
  } else {
    next = { ...t, width: newW / t.scale, height: newH / t.scale };
  }

  if (opts.fromCenter) return next;
  // Re-center so the anchor stays at the same world position.
  const newAnchor = { x: (-dir.x * newW) / 2, y: (-dir.y * newH) / 2 };
  const shiftLocal = { x: dir.x !== 0 ? anchor.x - newAnchor.x : 0, y: dir.y !== 0 ? anchor.y - newAnchor.y : 0 };
  const a = t.rotation * DEG;
  return {
    ...next,
    x: t.x + shiftLocal.x * Math.cos(a) - shiftLocal.y * Math.sin(a),
    y: t.y + shiftLocal.x * Math.sin(a) + shiftLocal.y * Math.cos(a),
  };
}

/** Rotation (degrees) so that the top-center handle points at `p`. `step` snaps (e.g. 15). */
export function rotationFromPoint(t: Transform, p: Point, step = 0): number {
  let deg = Math.atan2(p.y - t.y, p.x - t.x) / DEG + 90;
  if (step > 0) deg = Math.round(deg / step) * step;
  deg = ((deg % 360) + 540) % 360 - 180; // normalise to (-180, 180]
  return Math.round(deg * 100) / 100;
}

// ---------------------------------------------------------------------------
// Position snapping (guides)
// ---------------------------------------------------------------------------

export interface Guide {
  axis: 'x' | 'y';
  /** World coordinate of the guide line. */
  pos: number;
}

export interface SnapLines {
  x: number[];
  y: number[];
}

/** Snap lines from the canvas (edges + center) and other boxes (edges + centers). */
export function collectSnapLines(canvas: { width: number; height: number }, others: readonly Transform[]): SnapLines {
  const x = [0, canvas.width / 2, canvas.width];
  const y = [0, canvas.height / 2, canvas.height];
  for (const o of others) {
    const b = bounds(o);
    x.push(b.left, o.x, b.right);
    y.push(b.top, o.y, b.bottom);
  }
  return { x, y };
}

/**
 * Snap a moving box so its left/center/right (and top/center/bottom) align with a snap line.
 * Returns the adjusted center and the guides to display.
 */
export function snapPosition(t: Transform, lines: SnapLines, threshold: number): { x: number; y: number; guides: Guide[] } {
  const b = bounds(t);
  const guides: Guide[] = [];
  const solve = (edges: number[], targets: number[], axis: 'x' | 'y') => {
    let best = 0;
    let bestDist = threshold + 1;
    let line = 0;
    for (const e of edges)
      for (const l of targets) {
        const d = Math.abs(l - e);
        if (d < bestDist) {
          bestDist = d;
          best = l - e;
          line = l;
        }
      }
    if (bestDist <= threshold) {
      guides.push({ axis, pos: line });
      return best;
    }
    return 0;
  };
  const dx = solve([b.left, t.x, b.right], lines.x, 'x');
  const dy = solve([b.top, t.y, b.bottom], lines.y, 'y');
  return { x: t.x + dx, y: t.y + dy, guides };
}

/**
 * Snap a box being resized: the edges that move catch on snap lines (frame edges and center lines, other
 * boxes' edges and centers), and its size catches on the frame's width or height. `start` is the box when
 * the drag began and `resized` where the pointer has taken it; the options are those of the resize.
 * Rotated boxes are not snapped: their edges are not aligned with the lines.
 */
export function snapResize(
  start: Transform,
  resized: Transform,
  handle: Exclude<Handle, 'rotate'>,
  lines: SnapLines,
  frame: { width: number; height: number },
  threshold: number,
  opts: { free?: boolean; fromCenter?: boolean } = {},
): { transform: Transform; guides: Guide[] } {
  if (start.rotation % 360 !== 0) return { transform: resized, guides: [] };
  const dir = HANDLE_DIR[handle];
  const uniform = dir.x !== 0 && dir.y !== 0 && !opts.free;
  const { w: startW, h: startH } = boxSize(start);
  const { w, h } = boxSize(resized);

  // Per axis: the fixed side, and the edge position that gives a size.
  const axis = (d: number, center: number, startSize: number) => {
    const anchor = opts.fromCenter ? center : center - (d * startSize) / 2;
    const edgeFor = (size: number) => (opts.fromCenter ? center + (d * size) / 2 : anchor + d * size);
    const sizeFor = (edge: number) => (opts.fromCenter ? 2 * d * (edge - center) : d * (edge - anchor));
    return { anchor, edgeFor, sizeFor };
  };
  const ax = axis(dir.x, start.x, startW);
  const ay = axis(dir.y, start.y, startH);

  type Candidate = { axis: 'x' | 'y'; size: number; dist: number; guide: number };
  const candidates: Candidate[] = [];
  const consider = (name: 'x' | 'y', d: number, a: typeof ax, size: number, targets: number[], frameSize: number) => {
    if (d === 0) return;
    const edge = a.edgeFor(size);
    for (const line of targets) {
      const s = a.sizeFor(line);
      if (s > 4) candidates.push({ axis: name, size: s, dist: Math.abs(line - edge), guide: line });
    }
    // Exactly as wide or tall as the frame.
    candidates.push({ axis: name, size: frameSize, dist: Math.abs(a.edgeFor(frameSize) - edge), guide: a.edgeFor(frameSize) });
  };
  consider('x', dir.x, ax, w, lines.x, frame.width);
  consider('y', dir.y, ay, h, lines.y, frame.height);
  const near = candidates.filter((c) => c.dist <= threshold);
  if (!near.length) return { transform: resized, guides: [] };

  const best = (name: 'x' | 'y') => near.filter((c) => c.axis === name).sort((a, b) => a.dist - b.dist)[0];
  let width = w;
  let height = h;
  const guides: Guide[] = [];
  if (uniform) {
    // One size decides both: the closest catch wins.
    const c = near.sort((a, b) => a.dist - b.dist)[0];
    const k = c.size / (c.axis === 'x' ? w : h);
    width = w * k;
    height = h * k;
    guides.push({ axis: c.axis, pos: c.guide });
  } else {
    const bx = best('x');
    const by = best('y');
    if (bx) {
      width = bx.size;
      guides.push({ axis: 'x', pos: bx.guide });
    }
    if (by) {
      height = by.size;
      guides.push({ axis: 'y', pos: by.guide });
    }
  }
  const centerOf = (d: number, a: typeof ax, size: number, startCenter: number) => (d === 0 || opts.fromCenter ? startCenter : a.anchor + (d * size) / 2);
  const transform = uniform
    ? { ...resized, scale: resized.scale * (width / w) }
    : { ...resized, width: width / resized.scale, height: height / resized.scale };
  return { transform: { ...transform, x: centerOf(dir.x, ax, width, start.x), y: centerOf(dir.y, ay, height, start.y) }, guides };
}

/** Fit a container (e.g. the viewer) around a project of size w×h. Returns display scale and offset. */
export function fitViewport(containerW: number, containerH: number, w: number, h: number, padding = 24) {
  const scale = Math.max(0.01, Math.min((containerW - padding * 2) / w, (containerH - padding * 2) / h));
  return { scale, offsetX: (containerW - w * scale) / 2, offsetY: (containerH - h * scale) / 2 };
}
