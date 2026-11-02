import type { TextStyle } from '../../core/types';
import type { TextReveal } from '../../core/animations';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function fontString(s: TextStyle): string {
  return `${s.italic ? 'italic ' : ''}${s.fontWeight} ${s.fontSize}px ${s.fontFamily}`;
}

const layoutCache = new Map<string, string[]>();

/** Word-wrap `text` to `maxWidth` using the context's current font. Cached. */
export function wrapText(ctx: Ctx, text: string, maxWidth: number, font: string): string[] {
  const key = `${font}|${Math.round(maxWidth)}|${text}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  ctx.font = font;
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (line && ctx.measureText(test.trimEnd()).width > maxWidth) {
        lines.push(line.trimEnd());
        line = w.trimStart();
      } else line = test;
    }
    lines.push(line.trimEnd());
  }
  if (layoutCache.size > 500) layoutCache.clear();
  layoutCache.set(key, lines);
  return lines;
}

/** How many characters of `lines` show. For words, stops at the end of a whole word. */
function visibleCharacters(lines: readonly string[], reveal: TextReveal): number {
  const total = lines.reduce((sum, l) => sum + l.length, 0);
  if (reveal.mode === 'chars') return Math.floor(total * reveal.amount);
  const joined = lines.join('');
  const ends = [...joined.matchAll(/\S+/g)].map((m) => m.index + m[0].length);
  const shown = Math.floor(ends.length * reveal.amount);
  return shown ? ends[shown - 1] : 0;
}

/** Draw text centered vertically in a box of w×h whose center is at (0,0). */
export function drawText(ctx: Ctx, text: string, s: TextStyle, w: number, h: number, reveal?: TextReveal) {
  const font = fontString(s);
  const lines = wrapText(ctx, text, w, font);
  const lineH = s.fontSize * s.lineHeight;
  const total = lineH * lines.length;
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = s.align;
  const x = s.align === 'left' ? -w / 2 : s.align === 'right' ? w / 2 : 0;
  let y = -total / 2 + lineH / 2;
  if (s.background) {
    ctx.fillStyle = s.background;
    const pad = s.fontSize * 0.25;
    ctx.fillRect(-w / 2 - pad, -Math.max(h, total) / 2 - pad, w + pad * 2, Math.max(h, total) + pad * 2);
  }
  // Canvas shadows ignore the transform, so the blur is scaled by hand to match every render size.
  if (s.shadowColor && s.shadowBlur) {
    const m = ctx.getTransform();
    ctx.shadowColor = s.shadowColor;
    ctx.shadowBlur = s.shadowBlur * Math.hypot(m.a, m.b);
  }
  // Laid out for the whole text, so lines never rewrap or shift as more of it appears.
  let budget = reveal ? visibleCharacters(lines, reveal) : Infinity;
  for (const full of lines) {
    const line = full.slice(0, Math.max(0, budget));
    budget -= full.length;
    let lineX = x;
    if (line.length < full.length) {
      const width = ctx.measureText(full).width;
      lineX = s.align === 'left' ? x : s.align === 'right' ? x - width : x - width / 2;
      ctx.textAlign = 'left';
    } else ctx.textAlign = s.align;
    if (line) {
      if (s.strokeWidth > 0) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = s.strokeWidth * 2;
        ctx.strokeStyle = s.strokeColor;
        ctx.strokeText(line, lineX, y);
      }
      ctx.fillStyle = s.color;
      ctx.fillText(line, lineX, y);
    }
    y += lineH;
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
}
