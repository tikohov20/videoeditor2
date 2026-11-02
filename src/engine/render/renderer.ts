/**
 * Stateless 2D renderer. Draws a scene (see core/scene.ts) onto any 2D context.
 * Preview and export use exactly this code, so what you see is what you export.
 *
 * Extending: call `registerClipRenderer('myType', fn)` to draw a new clip type.
 * The context is already translated to the clip center, rotated, and has globalAlpha set;
 * draw a box of `w`×`h` centered on (0,0).
 */
import type { Clip, ProjectSettings, VisualClipBase } from '../../core/types';
import type { SceneNode } from '../../core/scene';
import { drawText } from './text';
import { traceShape } from './shapes';
import { getCompositor } from './effects';
import { isNeutralFilter } from '../../core/project';

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface ClipRenderArgs<C extends Clip = Clip> {
  ctx: Ctx2D;
  node: SceneNode & { clip: C };
  /** Decoded media frame (media clips only). */
  frame: CanvasImageSource | null;
  w: number;
  h: number;
}

export type ClipRenderer<C extends Clip = Clip> = (args: ClipRenderArgs<C>) => void;

const renderers = new Map<string, ClipRenderer>();

export function registerClipRenderer<C extends Clip>(type: C['type'] | string, fn: ClipRenderer<C>) {
  renderers.set(type, fn as unknown as ClipRenderer);
}

registerClipRenderer<Clip & { type: 'media' }>('media', ({ ctx, frame, w, h }) => {
  if (frame) ctx.drawImage(frame, -w / 2, -h / 2, w, h);
});

registerClipRenderer<Clip & { type: 'text' }>('text', ({ ctx, node, w, h }) => {
  // Laid out at scale 1 and magnified as a whole, so scale resizes the text instead of rewrapping it.
  const k = node.transform.scale;
  ctx.scale(k, k);
  drawText(ctx, node.clip.text, node.clip.style, w / k, h / k);
});

registerClipRenderer<Clip & { type: 'solid' }>('solid', ({ ctx, node, w, h }) => {
  ctx.fillStyle = node.clip.color;
  ctx.fillRect(-w / 2, -h / 2, w, h);
});

registerClipRenderer<Clip & { type: 'shape' }>('shape', ({ ctx, node, w, h }) => {
  const c = node.clip;
  const k = node.transform.scale;
  traceShape(ctx, c.shape, w, h, (c.cornerRadius ?? 0) * k);
  if (c.fill) {
    ctx.fillStyle = c.fill;
    ctx.fill();
  }
  if (c.strokeWidth > 0) {
    ctx.strokeStyle = c.stroke;
    ctx.lineWidth = c.strokeWidth * k;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
});

export interface RenderOptions {
  /** Pixels per project pixel (e.g. 0.5 for a half-size preview). */
  scale: number;
  /** Fill with the project background first (default true). */
  background?: boolean;
}

type FrameFor = (node: SceneNode) => CanvasImageSource | null;

function drawNode(ctx: Ctx2D, node: SceneNode, scale: number, frameFor: FrameFor) {
  const r = renderers.get(node.clip.type);
  if (!r) return;
  const t = node.transform;
  const rad = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(rad) * scale;
  const sin = Math.sin(rad) * scale;
  ctx.setTransform(cos, sin, -sin, cos, t.x * scale, t.y * scale);
  const { flipX, flipY } = node.clip as VisualClipBase;
  if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.globalAlpha = Math.max(0, Math.min(1, t.opacity));
  r({ ctx, node, frame: node.clip.type === 'media' ? frameFor(node) : null, w: t.width * t.scale, h: t.height * t.scale });
}

/** Frame-sized transparent canvases that clips are drawn to before effects. Reused between frames. */
const layers: { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D }[] = [];

function drawLayer(index: number, width: number, height: number, node: SceneNode, scale: number, frameFor: FrameFor): OffscreenCanvas {
  let layer = layers[index];
  if (!layer) {
    const canvas = new OffscreenCanvas(width, height);
    layer = layers[index] = { canvas, ctx: canvas.getContext('2d')! };
  }
  const { canvas, ctx } = layer;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  drawNode(ctx, node, scale, frameFor);
  return canvas;
}

const filterOf = (node: SceneNode) => (node.clip as VisualClipBase).filter;

/**
 * Draw `nodes` onto `ctx`. `frameFor` supplies decoded frames for media nodes.
 * The context transform is reset at the start.
 *
 * Plain clips draw straight onto `ctx`. A filtered clip or a transition goes through a layer and the
 * GPU compositor; without WebGL2, filters are skipped and every transition becomes a dissolve.
 */
export function renderScene(ctx: Ctx2D, settings: ProjectSettings, nodes: readonly SceneNode[], frameFor: FrameFor, opts: RenderOptions) {
  const { scale } = opts;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  if (opts.background !== false) {
    ctx.fillStyle = settings.background;
    // Rounded up: the canvas is sized in whole pixels, and a partly covered edge would keep the previous frame.
    ctx.fillRect(0, 0, Math.ceil(settings.width * scale), Math.ceil(settings.height * scale));
  }
  ctx.imageSmoothingQuality = 'high';
  const { width, height } = ctx.canvas;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const partner = node.blend?.side === 'from' && nodes[i + 1]?.blend?.side === 'to' ? nodes[i + 1] : null;
    const compositor = partner || !isNeutralFilter(filterOf(node)) ? getCompositor() : null;
    if (partner) i++;

    if (partner && !compositor) {
      // No GPU effects: cross-fade with plain alpha.
      const p = node.blend!.progress;
      const a = drawLayer(0, width, height, node, scale, frameFor);
      const b = drawLayer(1, width, height, partner, scale, frameFor);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1 - p;
      ctx.drawImage(a, 0, 0);
      ctx.globalAlpha = p;
      ctx.drawImage(b, 0, 0);
    } else if (compositor) {
      const from = { source: drawLayer(0, width, height, node, scale, frameFor), filter: filterOf(node) };
      const to = partner ? { source: drawLayer(1, width, height, partner, scale, frameFor), filter: filterOf(partner) } : undefined;
      const result = compositor.render(width, height, scale, from, to, partner ? node.blend : undefined);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(result, 0, 0);
    } else {
      drawNode(ctx, node, scale, frameFor);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}
