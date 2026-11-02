/** Entrance and exit animations: extra motion on top of a clip's transform, computed per frame. */
import type { AnimationType, ClipAnimation, ProjectSettings, TimeMs, Transform, VisualClipBase } from './types';

export const DEFAULT_ANIMATION_DURATION: TimeMs = 500;

export const ANIMATION_TYPES: readonly { id: AnimationType; label: string; textOnly?: boolean }[] = [
  { id: 'fade', label: 'Fade' },
  { id: 'slideUp', label: 'Slide up' },
  { id: 'slideDown', label: 'Slide down' },
  { id: 'slideLeft', label: 'Slide left' },
  { id: 'slideRight', label: 'Slide right' },
  { id: 'zoomIn', label: 'Zoom in' },
  { id: 'zoomOut', label: 'Zoom out' },
  { id: 'pop', label: 'Pop' },
  { id: 'spin', label: 'Spin' },
  { id: 'bounce', label: 'Bounce' },
  { id: 'typewriter', label: 'Typewriter', textOnly: true },
  { id: 'words', label: 'Word by word', textOnly: true },
];

/** How much of a text clip shows: its first `amount` (0..1) of characters or of words. */
export interface TextReveal {
  mode: 'chars' | 'words';
  amount: number;
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;
const easeOutBack = (p: number) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
function easeOutBounce(p: number) {
  const n = 7.5625;
  const d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p - 1.5 / d) ** 2 + 0.75;
  if (p < 2.5 / d) return n * (p - 2.25 / d) ** 2 + 0.9375;
  return n * (p - 2.625 / d) ** 2 + 0.984375;
}

/** Apply one animation at progress `p`, where 1 is the clip at rest. */
function apply(t: Transform, type: AnimationType, p: number, settings: ProjectSettings): Transform {
  const e = easeOut(p);
  const away = 1 - e;
  const shift = 0.25;
  switch (type) {
    case 'fade':
      return { ...t, opacity: t.opacity * p };
    case 'slideUp':
      return { ...t, y: t.y + away * settings.height * shift, opacity: t.opacity * p };
    case 'slideDown':
      return { ...t, y: t.y - away * settings.height * shift, opacity: t.opacity * p };
    case 'slideLeft':
      return { ...t, x: t.x + away * settings.width * shift, opacity: t.opacity * p };
    case 'slideRight':
      return { ...t, x: t.x - away * settings.width * shift, opacity: t.opacity * p };
    case 'zoomIn':
      return { ...t, scale: t.scale * (0.5 + 0.5 * e), opacity: t.opacity * p };
    case 'zoomOut':
      return { ...t, scale: t.scale * (1.5 - 0.5 * e), opacity: t.opacity * p };
    case 'pop':
      return { ...t, scale: Math.max(0.001, t.scale * easeOutBack(p)), opacity: t.opacity * Math.min(1, p * 3) };
    case 'spin':
      return { ...t, rotation: t.rotation - away * 180, scale: Math.max(0.001, t.scale * e), opacity: t.opacity * Math.min(1, p * 2) };
    case 'bounce':
      return { ...t, y: t.y - (1 - easeOutBounce(p)) * settings.height * shift, opacity: t.opacity * Math.min(1, p * 4) };
    default:
      return t;
  }
}

const progress = (elapsed: TimeMs, a: ClipAnimation) => Math.max(0, Math.min(1, elapsed / a.duration));

/** The clip's transform with its animations applied, at `local` ms after its start. */
export function animate(clip: VisualClipBase, base: Transform, local: TimeMs, settings: ProjectSettings): { transform: Transform; reveal?: TextReveal } {
  let transform = base;
  let reveal: TextReveal | undefined;
  const step = (a: ClipAnimation | undefined, elapsed: TimeMs) => {
    if (!a || a.duration <= 0) return;
    const p = progress(elapsed, a);
    if (p >= 1) return;
    if (a.type === 'typewriter' || a.type === 'words') {
      const amount = Math.min(p, reveal?.amount ?? 1);
      reveal = { mode: a.type === 'words' ? 'words' : 'chars', amount };
    } else transform = apply(transform, a.type, p, settings);
  };
  step(clip.animIn, local);
  step(clip.animOut, clip.duration - local);
  return { transform, reveal };
}
