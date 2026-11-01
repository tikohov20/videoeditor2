import {
  SCHEMA_VERSION,
  type Asset,
  type Clip,
  type Id,
  type MediaClip,
  type Project,
  type ProjectSettings,
  type SolidClip,
  type TextClip,
  type TextStyle,
  type TimeMs,
  type Track,
  type TrackKind,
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

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const clipEnd = (clip: Clip): TimeMs => clip.start + clip.duration;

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
  return Math.max(MIN_CLIP_DURATION, asset.durationMs - clip.sourceStart);
}
