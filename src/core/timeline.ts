import type { Clip, Id, Project, TimeMs } from './types';
import { clipEnd, clipsOnTrack } from './project';

/** Timeline zoom is expressed in pixels per second. */
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 1000;
export const DEFAULT_ZOOM = 60;

export const clampZoom = (pxPerSec: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pxPerSec));
export const timeToPx = (time: TimeMs, pxPerSec: number) => (time / 1000) * pxPerSec;
export const pxToTime = (px: number, pxPerSec: number): TimeMs => (px / pxPerSec) * 1000;

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Duration of one frame. */
export const frameDuration = (fps: number): TimeMs => 1000 / fps;

/** Snap a time to the nearest frame boundary. */
export function snapToFrame(time: TimeMs, fps: number): TimeMs {
  const f = frameDuration(fps);
  return Math.round(Math.round(time / f) * f * 1000) / 1000;
}

export function formatTimecode(time: TimeMs, fps: number): string {
  const t = Math.max(0, time);
  const totalFrames = Math.round((t / 1000) * fps);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${h > 0 ? pad(h) + ':' : ''}${pad(m)}:${pad(s)}:${pad(frames)}`;
}

export function formatDuration(time: TimeMs): string {
  const total = Math.max(0, Math.round(time / 100) / 10);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return m > 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
}

/** Zoom that fits `duration` into `widthPx`. */
export function zoomToFit(duration: TimeMs, widthPx: number): number {
  if (duration <= 0 || widthPx <= 0) return 60;
  return clampZoom((widthPx / (duration / 1000)) * 0.9);
}

// ---------------------------------------------------------------------------
// Ruler
// ---------------------------------------------------------------------------

const SECOND_STEPS_MS = [1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000];

/** How far apart minor ticks must be, at the least. */
const MIN_TICK_PX = 10;

const isMultiple = (a: number, b: number) => Math.abs(a / b - Math.round(a / b)) < 1e-6;

/**
 * Pick ruler spacing so labelled ticks are at least `minLabelPx` apart. Returns `major` (labelled) and `minor`
 * step in ms. Below a second the steps are whole frames that divide a second evenly, so every tick is a place
 * the playhead can stop on; zoomed in far enough, every frame gets one.
 */
export function rulerSteps(pxPerSec: number, fps: number, minLabelPx = 80): { major: TimeMs; minor: TimeMs } {
  const perSecond = Math.max(1, Math.round(fps));
  const frameSteps: TimeMs[] = [];
  for (let n = 1; n < perSecond; n++) if (perSecond % n === 0) frameSteps.push((n * 1000) / fps);
  const steps = [...frameSteps, ...SECOND_STEPS_MS];
  const major = steps.find((s) => timeToPx(s, pxPerSec) >= minLabelPx) ?? steps[steps.length - 1];
  const minor = steps.find((s) => s <= major && isMultiple(major, s) && timeToPx(s, pxPerSec) >= MIN_TICK_PX && major / s <= 10.001) ?? major;
  return { major, minor };
}

/** "5s", "1:05", and between whole seconds the frame within it: "1s 15f". */
export function formatRulerLabel(time: TimeMs, fps: number): string {
  const totalFrames = Math.round((time / 1000) * fps);
  const perSecond = Math.max(1, Math.round(fps));
  const secs = Math.floor(totalFrames / perSecond);
  const frame = totalFrames - secs * perSecond;
  const m = Math.floor(secs / 60);
  const s = secs - m * 60;
  const label = m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
  return frame ? `${label} ${frame}f` : label;
}

// ---------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------

export interface SnapResult {
  time: TimeMs;
  /** The target that was snapped to, or null when no snap happened. */
  target: TimeMs | null;
}

/** Collect snap targets: 0, playhead, and every clip edge except `excludeIds`. */
export function collectSnapTargets(project: Project, playhead: TimeMs, excludeIds: ReadonlySet<Id> = new Set()): TimeMs[] {
  const out = [0, playhead];
  for (const id in project.clips) {
    if (excludeIds.has(id)) continue;
    const c = project.clips[id];
    out.push(c.start, clipEnd(c));
  }
  for (const m of project.markers ?? []) out.push(m.time);
  return out;
}

/** Snap a single time to the closest target within `threshold` ms. */
export function snapTime(time: TimeMs, targets: readonly TimeMs[], threshold: TimeMs): SnapResult {
  let best: TimeMs | null = null;
  let bestDist = threshold;
  for (const t of targets) {
    const d = Math.abs(t - time);
    if (d <= bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return { time: best ?? time, target: best };
}

/**
 * Snap a range [start, start+duration) by either its start or end edge (whichever is closer).
 * Returns the adjusted start.
 */
export function snapRange(start: TimeMs, duration: TimeMs, targets: readonly TimeMs[], threshold: TimeMs): SnapResult {
  const a = snapTime(start, targets, threshold);
  const b = snapTime(start + duration, targets, threshold);
  const da = a.target == null ? Infinity : Math.abs(a.target - start);
  const db = b.target == null ? Infinity : Math.abs(b.target - (start + duration));
  if (da === Infinity && db === Infinity) return { time: start, target: null };
  return da <= db ? { time: a.time, target: a.target } : { time: b.time - duration, target: b.target };
}

// ---------------------------------------------------------------------------
// Collision handling: clips on the same track never overlap.
// ---------------------------------------------------------------------------

/** Free gaps on a track, ignoring `excludeIds`. The last gap is open-ended (end = Infinity). */
export function freeGaps(clips: readonly Clip[], excludeIds: ReadonlySet<Id> = new Set()): { start: TimeMs; end: TimeMs }[] {
  const sorted = clips.filter((c) => !excludeIds.has(c.id)).sort((a, b) => a.start - b.start);
  const gaps: { start: TimeMs; end: TimeMs }[] = [];
  let cursor = 0;
  for (const c of sorted) {
    if (c.start > cursor) gaps.push({ start: cursor, end: c.start });
    cursor = Math.max(cursor, clipEnd(c));
  }
  gaps.push({ start: cursor, end: Infinity });
  return gaps;
}

/** The empty space at `time` between clips (or before the first one); null over a clip or past the last one. */
export function gapAt(project: Project, trackId: Id, time: TimeMs): { start: TimeMs; end: TimeMs } | null {
  const gaps = freeGaps(clipsOnTrack(project, trackId));
  return gaps.find((g) => g.end !== Infinity && g.end - g.start > 0.5 && time >= g.start && time < g.end) ?? null;
}

/**
 * Closest start >= 0 where a clip of `duration` fits on `trackId` without overlapping,
 * or null if it only fits by moving more than `maxShift` ms away from `desired`.
 */
export function findFreeSlot(
  project: Project,
  trackId: Id,
  desired: TimeMs,
  duration: TimeMs,
  excludeIds: ReadonlySet<Id> = new Set(),
  maxShift = Infinity,
): TimeMs | null {
  const gaps = freeGaps(clipsOnTrack(project, trackId), excludeIds);
  let best: TimeMs | null = null;
  let bestDist = Infinity;
  for (const g of gaps) {
    if (g.end - g.start < duration - 0.001) continue;
    const s = clamp(desired, g.start, g.end - duration);
    const d = Math.abs(s - desired);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  if (best == null || bestDist > maxShift) return null;
  return Math.max(0, best);
}

/** Does [start, start+duration) overlap any clip on the track (other than excludeIds)? */
export function overlaps(project: Project, trackId: Id, start: TimeMs, duration: TimeMs, excludeIds: ReadonlySet<Id> = new Set()): boolean {
  const end = start + duration;
  for (const c of clipsOnTrack(project, trackId)) {
    if (excludeIds.has(c.id)) continue;
    if (start < clipEnd(c) - 0.001 && end > c.start + 0.001) return true;
  }
  return false;
}
