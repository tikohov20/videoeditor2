/**
 * Stateless 2D renderer. Draws a scene (see core/scene.ts) onto any 2D context.
 * Preview and export use exactly this code, so what you see is what you export.
 *
 * Extending: call `registerClipRenderer('myType', fn)` to draw a new clip type.
 * The context is already translated to the clip center, rotated, and has globalAlpha set;
 * draw a box of `w`×`h` centered on (0,0).
 */
import type { BlendMode, Clip, ClipMask, ProjectSettings, VisualClipBase } from '../../core/types';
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

registerClipRenderer<Clip & { type: 'media' }>('media', ({ ctx, node, frame, w, h }) => {
  if (!frame) return;
  const crop = node.clip.crop;
  if (!crop) {
    ctx.drawImage(frame, -w / 2, -h / 2, w, h);
    return;
  }
  const { width, height } = frame as { width: number; height: number };
  ctx.drawImage(frame, crop.left * width, crop.top * height, (1 - crop.left - crop.right) * width, (1 - crop.top - crop.bottom) * height, -w / 2, -h / 2, w, h);
});

registerClipRenderer<Clip & { type: 'text' }>('text', ({ ctx, node, w, h }) => {
  // Laid out at scale 1 and magnified as a whole, so scale resizes the text instead of rewrapping it.
  const k = node.transform.scale;
  ctx.scale(k, k);
  drawText(ctx, node.clip.text, node.clip.style, w / k, h / k, node.reveal);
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

function layerAt(index: number, width: number, height: number) {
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
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);
  return layer;
}

const MASK_LAYER = 2;
/** Far enough that the drawn shape is off the canvas and only its blurred shadow lands on it. */
const SHADOW_OFFSET = 20000;

/** Keep only the part of the clip on `ctx` inside its mask. `ctx` still has the clip's transform. */
function applyMask(ctx: OffscreenCanvasRenderingContext2D, node: SceneNode, mask: ClipMask, width: number, height: number) {
  const transform = ctx.getTransform();
  const t = node.transform;
  const w = t.width * t.scale;
  const h = t.height * t.scale;
  const { ctx: m, canvas } = layerAt(MASK_LAYER, width, height);
  const dx = (mask.x - 0.5) * w;
  const dy = (mask.y - 0.5) * h;
  const place = (offset: number) => {
    m.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e + offset, transform.f);
    m.translate(dx, dy);
  };
  m.fillStyle = '#000';
  if (mask.feather > 0) {
    // A blurred shadow is the portable way to soften an edge: ctx.filter is missing from some browsers.
    place(-SHADOW_OFFSET);
    m.shadowColor = '#000';
    m.shadowBlur = mask.feather * t.scale * Math.hypot(transform.a, transform.b);
    m.shadowOffsetX = SHADOW_OFFSET;
  } else {
    place(0);
  }
  traceShape(m, mask.shape, mask.width * w, mask.height * h, Math.min(mask.width * w, mask.height * h) * 0.2);
  m.fill();
  m.shadowColor = 'transparent';
  m.shadowBlur = 0;
  m.shadowOffsetX = 0;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in';
  ctx.drawImage(canvas, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}

function drawLayer(index: number, width: number, height: number, node: SceneNode, scale: number, frameFor: FrameFor): OffscreenCanvas {
  const { canvas, ctx } = layerAt(index, width, height);
  ctx.imageSmoothingQuality = 'high';
  drawNode(ctx, node, scale, frameFor);
  const mask = node.mask ?? (node.clip as VisualClipBase).mask;
  if (mask) applyMask(ctx, node, mask, width, height);
  return canvas;
}

const MATTE_LAYERS = 3;

/** The cut-out drawn exactly where the clip is, on black: the same transform, crop and flip. */
function drawMatte(index: number, width: number, height: number, node: SceneNode, scale: number, frameFor: FrameFor): OffscreenCanvas | undefined {
  const matte = node.matte;
  if (!matte) return undefined;
  const { canvas, ctx } = layerAt(MATTE_LAYERS + index, width, height);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  drawNode(ctx, { ...node, transform: { ...node.transform, opacity: 1 } }, scale, () => frameFor(matte));
  return canvas;
}

const filterOf = (node: SceneNode) => node.filter ?? (node.clip as VisualClipBase).filter;

/**
 * Draw `nodes` onto `ctx`. `frameFor` supplies decoded frames for media nodes.
 * The context transform is reset at the start.
 *
 * Plain clips draw straight onto `ctx`. A masked or filtered clip or a transition goes through a layer,
 * and through the GPU compositor when it needs shaders; without WebGL2, filters are skipped and every
 * transition becomes a dissolve.
 */
export function renderScene(ctx: Ctx2D, settings: ProjectSettings, nodes: readonly SceneNode[], frameFor: FrameFor, opts: RenderOptions) {
  const { scale } = opts;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (opts.background !== false) {
    ctx.fillStyle = settings.background;
    // Rounded up: the canvas is sized in whole pixels, and a partly covered edge would keep the previous frame.
    ctx.fillRect(0, 0, Math.ceil(settings.width * scale), Math.ceil(settings.height * scale));
  }
  ctx.imageSmoothingQuality = 'high';
  const { width, height } = ctx.canvas;
  /** Put a finished layer on the canvas, with the clip's blend mode. */
  const place = (image: CanvasImageSource, alpha = 1, blend?: BlendMode) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = blend ?? 'source-over';
    ctx.drawImage(image, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  };
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const clip = node.clip as VisualClipBase;

    if (node.clip.type === 'adjustment') {
      // Filter what has been drawn so far: everything on the tracks below.
      const filter = filterOf(node);
      const compositor = isNeutralFilter(filter) ? null : getCompositor();
      if (compositor) place(compositor.render(width, height, scale, { source: ctx.canvas as TexImageSource, filter }), Math.max(0, Math.min(1, node.transform.opacity)));
      continue;
    }

    const partner = node.blend?.side === 'from' && nodes[i + 1]?.blend?.side === 'to' ? nodes[i + 1] : null;
    const filtered = !isNeutralFilter(filterOf(node)) || !!node.matte || !!partner?.matte;
    const compositor = partner || filtered ? getCompositor() : null;
    if (partner) i++;

    if (partner && !compositor) {
      // No GPU effects: cross-fade with plain alpha.
      const p = node.blend!.progress;
      place(drawLayer(0, width, height, node, scale, frameFor), 1 - p, clip.blendMode);
      place(drawLayer(1, width, height, partner, scale, frameFor), p, clip.blendMode);
    } else if (compositor) {
      const from = { source: drawLayer(0, width, height, node, scale, frameFor), filter: filterOf(node), matte: drawMatte(0, width, height, node, scale, frameFor) };
      const to = partner ? { source: drawLayer(1, width, height, partner, scale, frameFor), filter: filterOf(partner), matte: drawMatte(1, width, height, partner, scale, frameFor) } : undefined;
      place(compositor.render(width, height, scale, from, to, partner ? node.blend : undefined), 1, clip.blendMode);
    } else if (clip.mask) {
      place(drawLayer(0, width, height, node, scale, frameFor), 1, clip.blendMode);
    } else {
      ctx.globalCompositeOperation = clip.blendMode ?? 'source-over';
      drawNode(ctx, node, scale, frameFor);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}
