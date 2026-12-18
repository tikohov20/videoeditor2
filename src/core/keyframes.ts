import type { AnimatableProp, ClipFilter, ClipMask, Easing, Keyframe, KeyframeMap, KeyframeProp, MediaClip, TimeMs, Transform, VisualClipBase } from './types';
import { FILTER_PROPS, MASK_PROPS } from './types';
import { ANIMATABLE_PROPS } from './types';

export const EASINGS: Record<Easing, (t: number) => number> = {
  linear: (t) => t,
  easeIn: (t) => t * t * t,
  easeOut: (t) => 1 - Math.pow(1 - t, 3),
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  hold: () => 0,
};

export const EASING_LABELS: Record<Easing, string> = {
  linear: 'Linear',
  easeIn: 'Ease in',
  easeOut: 'Ease out',
  easeInOut: 'Ease in-out',
  hold: 'Hold',
};

/** Two keyframes closer than this (ms) are considered the same keyframe. */
export const KEYFRAME_EPSILON = 1;

/**
 * Value of a keyframed property at `time` (relative to clip start).
 * Before the first keyframe the first value is held; after the last, the last value.
 * `frames` must be sorted by time (all mutation helpers keep them sorted).
 */
export function evaluateKeyframes(frames: readonly Keyframe[], time: TimeMs): number {
  const n = frames.length;
  if (n === 0) return NaN;
  if (time <= frames[0].time) return frames[0].value;
  if (time >= frames[n - 1].time) return frames[n - 1].value;
  // Binary search for the segment [lo, lo+1] containing `time`.
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = b.time - a.time;
  if (span <= 0) return b.value;
  const t = EASINGS[a.easing]((time - a.time) / span);
  return a.value + (b.value - a.value) * t;
}

/** Transform of a visual clip at absolute timeline `time`, with keyframes applied. Pure. */
export function resolveTransform(clip: VisualClipBase, time: TimeMs): Transform {
  const kf = clip.keyframes;
  let out: Transform | null = null;
  const local = time - clip.start;
  for (const prop of ANIMATABLE_PROPS) {
    const frames = kf[prop];
    if (frames && frames.length) {
      out ??= { ...clip.transform };
      out[prop] = evaluateKeyframes(frames, local);
    }
  }
  return out ?? clip.transform;
}

/** The clip's filter at `time`, with animated values applied. */
export function resolveFilter(clip: VisualClipBase, time: TimeMs): ClipFilter | undefined {
  let out = clip.filter;
  for (const prop of FILTER_PROPS) {
    const frames = clip.keyframes[`filter.${prop}`];
    if (frames?.length) out = { ...out, [prop]: evaluateKeyframes(frames, time - clip.start) };
  }
  return out;
}

/** The clip's mask at `time`, with animated values applied. */
export function resolveMask(clip: VisualClipBase, time: TimeMs): ClipMask | undefined {
  let out = clip.mask;
  if (!out) return out;
  for (const prop of MASK_PROPS) {
    const frames = clip.keyframes[`mask.${prop}`];
    if (frames?.length) out = { ...out, [prop]: evaluateKeyframes(frames, time - clip.start) };
  }
  return out;
}

/** A media clip's volume at `local` ms after its start. */
export function clipVolumeAt(clip: MediaClip, local: TimeMs): number {
  const frames = clip.keyframes.volume;
  return frames?.length ? evaluateKeyframes(frames, local) : clip.volume;
}

export function hasKeyframes(clip: VisualClipBase, prop?: AnimatableProp): boolean {
  if (prop) return (clip.keyframes[prop]?.length ?? 0) > 0;
  return ANIMATABLE_PROPS.some((p) => (clip.keyframes[p]?.length ?? 0) > 0);
}

export function findKeyframeIndex(frames: readonly Keyframe[] | undefined, time: TimeMs): number {
  if (!frames) return -1;
  return frames.findIndex((k) => Math.abs(k.time - time) <= KEYFRAME_EPSILON);
}

/** Insert or replace a keyframe; returns a new sorted array. */
export function upsertKeyframe(frames: readonly Keyframe[] | undefined, time: TimeMs, value: number, easing?: Easing): Keyframe[] {
  const list = frames ? [...frames] : [];
  const i = findKeyframeIndex(list, time);
  if (i >= 0) {
    list[i] = { ...list[i], value, easing: easing ?? list[i].easing };
    return list;
  }
  list.push({ time, value, easing: easing ?? 'linear' });
  return list.sort((a, b) => a.time - b.time);
}

export function removeKeyframeAt(frames: readonly Keyframe[] | undefined, time: TimeMs): Keyframe[] {
  return (frames ?? []).filter((k) => Math.abs(k.time - time) > KEYFRAME_EPSILON);
}

/**
 * The values that are keyed together with `prop`: the whole transform, the whole filter or the whole mask.
 * The section diamonds key a group at once, and once any value of a group is animated, changing
 * another one of its values animates that one too.
 */
export function keyframeGroup(prop: KeyframeProp): readonly KeyframeProp[] {
  if (prop.startsWith('filter.')) return FILTER_KEYS;
  if (prop.startsWith('mask.')) return MASK_KEYS;
  if (prop === 'volume') return VOLUME_KEYS;
  return ANIMATABLE_PROPS;
}
export const FILTER_KEYS: readonly KeyframeProp[] = FILTER_PROPS.map((p) => `filter.${p}` as const);
export const MASK_KEYS: readonly KeyframeProp[] = MASK_PROPS.map((p) => `mask.${p}` as const);
const VOLUME_KEYS: readonly KeyframeProp[] = ['volume'];

/** Distinct keyframe times (relative, sorted) of the given values. */
export function groupKeyframeTimes(keyframes: KeyframeMap, props: readonly KeyframeProp[]): TimeMs[] {
  const set = new Set<number>();
  for (const p of props) for (const k of keyframes[p] ?? []) set.add(k.time);
  return [...set].sort((a, b) => a - b);
}

/** All distinct keyframe times of a clip (relative), sorted. */
export function keyframeTimes(keyframes: KeyframeMap): TimeMs[] {
  const set = new Set<number>();
  for (const p of ANIMATABLE_PROPS) for (const k of keyframes[p] ?? []) set.add(k.time);
  return [...set].sort((a, b) => a - b);
}

/**
 * Split keyframes at `at` (relative). The left half keeps frames <= at, the right half gets frames >= at
 * shifted to start at 0. A boundary keyframe is synthesized on both sides so the animation is continuous.
 */
export function splitKeyframes(keyframes: KeyframeMap, at: TimeMs): [KeyframeMap, KeyframeMap] {
  const left: KeyframeMap = {};
  const right: KeyframeMap = {};
  for (const p of Object.keys(keyframes) as KeyframeProp[]) {
    const frames = keyframes[p];
    if (!frames || !frames.length) continue;
    const v = evaluateKeyframes(frames, at);
    const prev = [...frames].reverse().find((k) => k.time <= at);
    const easing = prev?.easing ?? 'linear';
    left[p] = upsertKeyframe(frames.filter((k) => k.time < at), at, v, easing);
    right[p] = upsertKeyframe(
      frames.filter((k) => k.time > at).map((k) => ({ ...k, time: k.time - at })),
      0,
      v,
      easing,
    );
  }
  return [left, right];
}

/**
 * Shift all keyframes by `delta` ms (used when trimming the start of a clip). Frames that end up
 * outside the clip are kept so the animation curve inside the clip is unchanged.
 */
export function shiftKeyframes(keyframes: KeyframeMap, delta: TimeMs): KeyframeMap {
  if (delta === 0) return keyframes;
  const out: KeyframeMap = {};
  for (const p of Object.keys(keyframes) as KeyframeProp[]) {
    const frames = keyframes[p];
    if (!frames) continue;
    out[p] = frames.map((k) => ({ ...k, time: k.time + delta }));
  }
  return out;
}
