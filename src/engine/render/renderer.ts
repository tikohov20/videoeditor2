/**
 * Stateless 2D renderer. Draws a scene (see core/scene.ts) onto any 2D context.
 * Preview and export use exactly this code, so what you see is what you export.
 *
 * Extending: call `registerClipRenderer('myType', fn)` to draw a new clip type.
 * The context is already translated to the clip center, rotated, and has globalAlpha set;
 * draw a box of `w`×`h` centered on (0,0).
 */
import type { Clip, ProjectSettings } from '../../core/types';
import type { SceneNode } from '../../core/scene';
import { drawText } from './text';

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
  drawText(ctx, node.clip.text, node.clip.style, w, h);
});

registerClipRenderer<Clip & { type: 'solid' }>('solid', ({ ctx, node, w, h }) => {
  ctx.fillStyle = node.clip.color;
  ctx.fillRect(-w / 2, -h / 2, w, h);
});

export interface RenderOptions {
  /** Pixels per project pixel (e.g. 0.5 for a half-size preview). */
  scale: number;
  /** Fill with the project background first (default true). */
  background?: boolean;
}

/**
 * Draw `nodes` onto `ctx`. `frameFor` supplies decoded frames for media nodes.
 * The context transform is reset at the start.
 */
export function renderScene(
  ctx: Ctx2D,
  settings: ProjectSettings,
  nodes: readonly SceneNode[],
  frameFor: (node: SceneNode) => CanvasImageSource | null,
  opts: RenderOptions,
) {
  const { scale } = opts;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  if (opts.background !== false) {
    ctx.fillStyle = settings.background;
    ctx.fillRect(0, 0, settings.width * scale, settings.height * scale);
  }
  ctx.imageSmoothingQuality = 'high';
  for (const node of nodes) {
    const r = renderers.get(node.clip.type);
    if (!r) continue;
    const t = node.transform;
    const rad = (t.rotation * Math.PI) / 180;
    const cos = Math.cos(rad) * scale;
    const sin = Math.sin(rad) * scale;
    ctx.setTransform(cos, sin, -sin, cos, t.x * scale, t.y * scale);
    ctx.globalAlpha = Math.max(0, Math.min(1, t.opacity));
    r({ ctx, node, frame: node.clip.type === 'media' ? frameFor(node) : null, w: t.width * t.scale, h: t.height * t.scale });
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}
