import {
  SCHEMA_VERSION,
  type Asset,
  type AdjustmentClip,
  type BlendMode,
  type ClipFilter,
  type Clip,
  type Id,
  type MediaClip,
  type Project,
  type ShapeClip,
  type ShapeKind,
  type ProjectSettings,
  type SolidClip,
  type TextClip,
  type TextStyle,
  type TimeMs,
  type Track,
  type TrackKind,
  type TransitionType,
  type Transform,
} from './types';

let idCounter = 0;

/** Collision-resistant id. Uses crypto.randomUUID when available. */
export function createId(prefix = ''): Id {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return prefix + c.randomUUID().slice(0, 13);
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export const DEFAULT_SETTINGS: ProjectSettings = { width: 1920, height: 1080, fps: 30, background: '#000000' };

export const RESOLUTION_PRESETS: { label: string; width: number; height: number }[] = [
  { label: 'Landscape 16:9 (1080p)', width: 1920, height: 1080 },
  { label: 'Landscape 16:9 (720p)', width: 1280, height: 720 },
  { label: 'Portrait 9:16', width: 1080, height: 1920 },
  { label: 'Square 1:1', width: 1080, height: 1080 },
  { label: 'Social 4:5', width: 1080, height: 1350 },
];

export function createProject(name = 'Untitled project', settings: Partial<ProjectSettings> = {}, now = Date.now()): Project {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: createId('p_'),
    name,
    createdAt: now,
    updatedAt: now,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    assets: {},
    tracks: [createTrack('visual', 'Track 1')],
    clips: {},
  };
}

export function createTrack(kind: TrackKind, name: string): Track {
  return { id: createId('t_'), kind, name, hidden: false, muted: false, locked: false };
}

export const DEFAULT_IMAGE_DURATION: TimeMs = 5000;
export const DEFAULT_TEXT_DURATION: TimeMs = 3000;
export const MIN_CLIP_DURATION: TimeMs = 100;

/** Fit a `w`×`h` box inside the canvas (contain, scaling up or down), centered. */
export function fitTransform(settings: ProjectSettings, w: number, h: number): Transform {
  const scale = Math.min(settings.width / w, settings.height / h) || 1;
  return {
    x: settings.width / 2,
    y: settings.height / 2,
    width: w,
    height: h,
    scale,
    rotation: 0,
    opacity: 1,
  };
}

export function createMediaClip(project: Project, asset: Asset, trackId: Id, start: TimeMs): MediaClip {
  const w = asset.width ?? project.settings.width;
  const h = asset.height ?? project.settings.height;
  const duration =
    asset.kind === 'image' ? DEFAULT_IMAGE_DURATION : Math.max(MIN_CLIP_DURATION, asset.durationMs ?? DEFAULT_IMAGE_DURATION);
  return {
    id: createId('c_'),
    type: 'media',
    trackId,
    name: asset.name,
    start,
    duration,
    assetId: asset.id,
    sourceStart: 0,
    volume: 1,
    transform: fitTransform(project.settings, w, h),
    keyframes: {},
  };
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 96,
  fontWeight: 700,
  italic: false,
  color: '#ffffff',
  align: 'center',
  lineHeight: 1.2,
  strokeColor: '#000000',
  strokeWidth: 0,
  background: '',
};

export function createTextClip(
  project: Project,
  trackId: Id,
  start: TimeMs,
  text = 'Your text',
  style: Partial<TextStyle> = {},
): TextClip {
  const s = { ...DEFAULT_TEXT_STYLE, ...style };
  const width = Math.round(project.settings.width * 0.8);
  const height = Math.round(s.fontSize * s.lineHeight * 1.5);
  return {
    id: createId('c_'),
    type: 'text',
    trackId,
    name: text.slice(0, 32) || 'Text',
    start,
    duration: DEFAULT_TEXT_DURATION,
    text,
    style: s,
    transform: { x: project.settings.width / 2, y: project.settings.height / 2, width, height, scale: 1, rotation: 0, opacity: 1 },
    keyframes: {},
  };
}

export function createSolidClip(project: Project, trackId: Id, start: TimeMs, color = '#1e293b'): SolidClip {
  const { width, height } = project.settings;
  return {
    id: createId('c_'),
    type: 'solid',
    trackId,
    name: 'Color',
    start,
    duration: DEFAULT_IMAGE_DURATION,
    color,
    transform: { x: width / 2, y: height / 2, width, height, scale: 1, rotation: 0, opacity: 1 },
    keyframes: {},
  };
}

/** Filters whatever is below it. Fills the frame so it is easy to see and to reason about. */
export function createAdjustmentClip(project: Project, trackId: Id, start: TimeMs): AdjustmentClip {
  const { width, height } = project.settings;
  return {
    id: createId('c_'),
    type: 'adjustment',
    trackId,
    name: 'Adjustment layer',
    start,
    duration: DEFAULT_IMAGE_DURATION,
    filter: {},
    transform: { x: width / 2, y: height / 2, width, height, scale: 1, rotation: 0, opacity: 1 },
    keyframes: {},
  };
}

export interface ShapePreset {
  id: string;
  label: string;
  shape: ShapeKind;
  /** Width / height of a new clip. */
  aspect: number;
  /** Starts as an outline with no fill. */
  outline?: boolean;
}

export const SHAPE_PRESETS: readonly ShapePreset[] = [
  { id: 'rectangle', label: 'Rectangle', shape: 'rectangle', aspect: 1.5 },
  { id: 'rounded', label: 'Rounded rectangle', shape: 'rounded', aspect: 1.5 },
  { id: 'frame', label: 'Frame', shape: 'rectangle', aspect: 1.5, outline: true },
  { id: 'circle', label: 'Circle', shape: 'circle', aspect: 1 },
  { id: 'ring', label: 'Ring', shape: 'circle', aspect: 1, outline: true },
  { id: 'triangle', label: 'Triangle', shape: 'triangle', aspect: 1.1 },
  { id: 'diamond', label: 'Diamond', shape: 'diamond', aspect: 1 },
  { id: 'pentagon', label: 'Pentagon', shape: 'pentagon', aspect: 1 },
  { id: 'hexagon', label: 'Hexagon', shape: 'hexagon', aspect: 1 },
  { id: 'star', label: 'Star', shape: 'star', aspect: 1 },
  { id: 'heart', label: 'Heart', shape: 'heart', aspect: 1.1 },
  { id: 'cross', label: 'Plus', shape: 'cross', aspect: 1 },
  { id: 'arrow', label: 'Arrow', shape: 'arrow', aspect: 2.4 },
  { id: 'doubleArrow', label: 'Double arrow', shape: 'doubleArrow', aspect: 3 },
  { id: 'chevron', label: 'Chevron', shape: 'chevron', aspect: 0.8 },
  { id: 'line', label: 'Line', shape: 'rectangle', aspect: 40 },
  { id: 'bubble', label: 'Speech bubble', shape: 'bubble', aspect: 1.4 },
];

const SHAPE_FILL = '#4f8cff';
const SHAPE_STROKE = '#ffffff';

export function createShapeClip(project: Project, trackId: Id, start: TimeMs, preset: ShapePreset): ShapeClip {
  const { width, height } = project.settings;
  // The longer side is a fixed share of the frame, so every shape arrives at a similar size.
  const long = Math.round(Math.min(width, height) * 0.4);
  const w = preset.aspect >= 1 ? long : Math.round(long * preset.aspect);
  const h = preset.aspect >= 1 ? Math.round(long / preset.aspect) : long;
  return {
    id: createId('c_'),
    type: 'shape',
    trackId,
    name: preset.label,
    start,
    duration: DEFAULT_IMAGE_DURATION,
    shape: preset.shape,
    fill: preset.outline ? '' : SHAPE_FILL,
    stroke: SHAPE_STROKE,
    strokeWidth: preset.outline ? 12 : 0,
    cornerRadius: preset.shape === 'rounded' ? Math.round(Math.min(w, h) * 0.2) : undefined,
    transform: { x: width / 2, y: height / 2, width: w, height: h, scale: 1, rotation: 0, opacity: 1 },
    keyframes: {},
  };
}

/** An emoji as a text clip, in a box that fits it rather than the usual wide text box. */
export function createStickerClip(project: Project, trackId: Id, start: TimeMs, emoji: string): TextClip {
  const fontSize = Math.round(Math.min(project.settings.width, project.settings.height) * 0.25);
  const size = Math.round(fontSize * 1.4);
  const clip = createTextClip(project, trackId, start, emoji, { fontSize, fontWeight: 400 });
  return { ...clip, name: `Sticker ${emoji}`, transform: { ...clip.transform, width: size, height: size } };
}

// ---------------------------------------------------------------------------
// Transitions & filters
// ---------------------------------------------------------------------------

/** The order is part of the transition shader in engine/render/effects.ts. */
export const TRANSITION_TYPES: readonly { id: TransitionType; label: string }[] = [
  { id: 'dissolve', label: 'Dissolve' },
  { id: 'dipBlack', label: 'Dip to black' },
  { id: 'dipWhite', label: 'Dip to white' },
  { id: 'wipeLeft', label: 'Wipe left' },
  { id: 'wipeRight', label: 'Wipe right' },
  { id: 'wipeUp', label: 'Wipe up' },
  { id: 'wipeDown', label: 'Wipe down' },
  { id: 'slideLeft', label: 'Slide left' },
  { id: 'slideRight', label: 'Slide right' },
  { id: 'slideUp', label: 'Slide up' },
  { id: 'slideDown', label: 'Slide down' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'iris', label: 'Iris' },
  { id: 'blur', label: 'Blur' },
  { id: 'spin', label: 'Spin' },
  { id: 'glitch', label: 'Glitch' },
];

export const DEFAULT_TRANSITION_DURATION: TimeMs = 500;
export const MIN_TRANSITION_DURATION: TimeMs = 100;
export const MAX_TRANSITION_DURATION: TimeMs = 3000;

export const FILTER_PRESETS: readonly { id: string; label: string; filter: ClipFilter }[] = [
  { id: 'none', label: 'None', filter: {} },
  { id: 'bw', label: 'B&W', filter: { saturation: -1 } },
  { id: 'noir', label: 'Noir', filter: { saturation: -1, contrast: 0.35, brightness: -0.05, vignette: 0.5 } },
  { id: 'sepia', label: 'Sepia', filter: { sepia: 1 } },
  { id: 'vintage', label: 'Vintage', filter: { sepia: 0.35, contrast: -0.1, saturation: -0.15, vignette: 0.4 } },
  { id: 'warm', label: 'Warm', filter: { temperature: 0.5, saturation: 0.1 } },
  { id: 'cool', label: 'Cool', filter: { temperature: -0.5 } },
  { id: 'vivid', label: 'Vivid', filter: { saturation: 0.5, contrast: 0.15 } },
  { id: 'fade', label: 'Faded', filter: { contrast: -0.3, brightness: 0.1, saturation: -0.2 } },
  { id: 'dramatic', label: 'Dramatic', filter: { contrast: 0.4, saturation: -0.2, vignette: 0.6 } },
  { id: 'dream', label: 'Dream', filter: { blur: 3, brightness: 0.1, saturation: 0.15 } },
  { id: 'sharp', label: 'Sharpen', filter: { sharpen: 0.7 } },
];

export const isNeutralFilter = (f: ClipFilter | undefined): boolean => !f || Object.values(f).every((v) => !v);

export const BLEND_MODES: readonly { id: BlendMode; label: string }[] = [
  { id: 'multiply', label: 'Multiply' },
  { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'darken', label: 'Darken' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'color-dodge', label: 'Color dodge' },
  { id: 'color-burn', label: 'Color burn' },
  { id: 'hard-light', label: 'Hard light' },
  { id: 'soft-light', label: 'Soft light' },
  { id: 'difference', label: 'Difference' },
  { id: 'exclusion', label: 'Exclusion' },
  { id: 'hue', label: 'Hue' },
  { id: 'saturation', label: 'Saturation' },
  { id: 'color', label: 'Color' },
  { id: 'luminosity', label: 'Luminosity' },
];

export const sameFilter = (a: ClipFilter | undefined, b: ClipFilter | undefined): boolean => {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<keyof ClipFilter>;
  return [...keys].every((k) => (a?.[k] ?? 0) === (b?.[k] ?? 0));
};

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const clipEnd = (clip: Clip): TimeMs => clip.start + clip.duration;

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

export const clipSpeed = (clip: Clip): number => (clip.type === 'media' ? (clip.speed ?? 1) : 1);

/** Opacity/volume multiplier from the clip's fades at `local` ms after the clip start. */
export function fadeFactor(clip: Clip, local: TimeMs): number {
  let f = 1;
  if (clip.fadeIn && local < clip.fadeIn) f *= local / clip.fadeIn;
  const untilEnd = clip.duration - local;
  if (clip.fadeOut && untilEnd < clip.fadeOut) f *= untilEnd / clip.fadeOut;
  return Math.max(0, Math.min(1, f));
}

/** Clips on a track, sorted by start time. */
export function clipsOnTrack(project: Project, trackId: Id): Clip[] {
  const out: Clip[] = [];
  for (const id in project.clips) {
    const c = project.clips[id];
    if (c.trackId === trackId) out.push(c);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** End of the last clip; the length of the exported video. */
export function projectDuration(project: Project): TimeMs {
  let end = 0;
  for (const id in project.clips) end = Math.max(end, clipEnd(project.clips[id]));
  return end;
}

/** The clip that starts exactly where `clip` ends, on the same track. */
export function clipAfter(project: Project, clip: Clip): Clip | null {
  const end = clipEnd(clip);
  for (const id in project.clips) {
    const c = project.clips[id];
    if (c.id !== clip.id && c.trackId === clip.trackId && Math.abs(c.start - end) < 1) return c;
  }
  return null;
}

/** Time range of `clip`'s transition, or null when it has none or no clip follows it. */
export function transitionSpan(project: Project, clip: Clip): { start: TimeMs; end: TimeMs; next: Clip } | null {
  if (!('transition' in clip) || !clip.transition || clip.type === 'adjustment') return null;
  const next = clipAfter(project, clip);
  if (!next || next.type === 'adjustment') return null;
  // At most each clip's whole length, so the two transitions of one clip can never overlap.
  const half = Math.min(clip.transition.duration, clip.duration, next.duration) / 2;
  const cut = clipEnd(clip);
  return { start: cut - half, end: cut + half, next };
}

export function trackIndex(project: Project, trackId: Id): number {
  return project.tracks.findIndex((t) => t.id === trackId);
}

export function isClipActiveAt(clip: Clip, time: TimeMs): boolean {
  return time >= clip.start && time < clip.start + clip.duration;
}

/** Can this asset be played on a track of the given kind? */
export function assetFitsTrack(asset: Asset, kind: TrackKind): boolean {
  return kind === 'audio' ? asset.kind === 'audio' : asset.kind !== 'audio';
}

/** Max duration a media clip can have, given its source and trim-in. Infinity for stills/loops. */
export function maxClipDuration(project: Project, clip: Clip): TimeMs {
  if (clip.type !== 'media') return Infinity;
  const asset = project.assets[clip.assetId];
  if (!asset || asset.kind === 'image' || asset.kind === 'gif' || asset.durationMs == null) return Infinity;
  return Math.max(MIN_CLIP_DURATION, (asset.durationMs - clip.sourceStart) / clipSpeed(clip));
}
