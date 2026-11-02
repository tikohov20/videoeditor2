/**
 * Working out what is in a sound from its waveform peaks: where it is quiet, where it is active, where
 * the beats are. Pure functions on the per-asset peaks made at import.
 */
import type { Keyframe, TimeMs } from './types';

export interface TimeRange {
  start: TimeMs;
  end: TimeMs;
}

const peakOf = (peaks: ArrayLike<number>) => {
  let max = 0;
  for (let i = 0; i < peaks.length; i++) if (peaks[i] > max) max = peaks[i];
  return max;
};

export interface QuietOptions {
  /** Peaks per second. */
  rate: number;
  /** Quiet means below this share of the loudest peak. */
  threshold?: number;
  /** Shorter pauses are left alone: they are part of speech. */
  minDuration?: TimeMs;
  /** Sound kept at each side of a pause, so words are not clipped. */
  padding?: TimeMs;
}

/** Ranges of the source (in ms) that are quiet. Empty for a silent or empty recording: there is nothing to compare against. */
export function findQuietRanges(peaks: ArrayLike<number>, { rate, threshold = 0.08, minDuration = 600, padding = 120 }: QuietOptions): TimeRange[] {
  const limit = peakOf(peaks) * threshold;
  if (limit <= 0) return [];
  const ms = 1000 / rate;
  const out: TimeRange[] = [];
  let from = -1;
  for (let i = 0; i <= peaks.length; i++) {
    const quiet = i < peaks.length && peaks[i] <= limit;
    if (quiet && from < 0) from = i;
    if (!quiet && from >= 0) {
      const start = from === 0 ? 0 : from * ms + padding;
      const end = i === peaks.length ? i * ms : i * ms - padding;
      if (i * ms - from * ms >= minDuration && end > start) out.push({ start, end });
      from = -1;
    }
  }
  return out;
}

/** Ranges of the source (in ms) with sound in them, with short gaps bridged. */
export function findActiveRanges(peaks: ArrayLike<number>, rate: number, threshold = 0.1, bridge: TimeMs = 400): TimeRange[] {
  const limit = peakOf(peaks) * threshold;
  if (limit <= 0) return [];
  const ms = 1000 / rate;
  const out: TimeRange[] = [];
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] <= limit) continue;
    const at = i * ms;
    const last = out.at(-1);
    if (last && at - last.end <= bridge) last.end = at + ms;
    else out.push({ start: at, end: at + ms });
  }
  return out;
}

/** Sorted and with overlaps joined. */
export function mergeRanges(ranges: readonly TimeRange[], bridge: TimeMs = 0): TimeRange[] {
  const out: TimeRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && r.start <= last.end + bridge) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/**
 * Volume keyframes (clip-local) that lower a clip to `ducked` during `ranges` and bring it back to
 * `normal` around them. Ranges are clip-local too.
 */
export function duckingKeyframes(ranges: readonly TimeRange[], duration: TimeMs, normal: number, ducked: number, attack: TimeMs = 200, release: TimeMs = 400): Keyframe[] {
  const merged = mergeRanges(
    ranges.filter((r) => r.end > 0 && r.start < duration),
    attack + release,
  );
  if (!merged.length) return [];
  const frames: Keyframe[] = [];
  const add = (time: TimeMs, value: number) => {
    const t = Math.round(Math.max(0, Math.min(duration, time)));
    const last = frames.at(-1);
    if (last && t <= last.time) last.value = value;
    else frames.push({ time: t, value, easing: 'linear' });
  };
  add(0, merged[0].start - attack <= 0 ? ducked : normal);
  for (const r of merged) {
    if (r.start - attack > 0) add(r.start - attack, normal);
    add(r.start, ducked);
    add(r.end, ducked);
    if (r.end + release < duration) add(r.end + release, normal);
  }
  add(duration, frames.at(-1)!.value);
  return frames;
}

const MIN_BPM = 60;
const MAX_BPM = 180;

/** Estimate the tempo and beat positions (source ms). Null when no steady pulse stands out. */
export function detectBeats(peaks: ArrayLike<number>, rate: number): { bpm: number; times: TimeMs[] } | null {
  const n = peaks.length;
  if (n < rate * 2) return null;
  const onset = new Float32Array(n);
  for (let i = 1; i < n; i++) onset[i] = Math.max(0, peaks[i] - peaks[i - 1]);
  let energy = 0;
  for (let i = 0; i < n; i++) energy += onset[i] * onset[i];
  if (energy <= 0) return null;

  const minLag = Math.floor((rate * 60) / MAX_BPM);
  const maxLag = Math.ceil((rate * 60) / MIN_BPM);
  let bestLag = 0;
  let bestScore = 0;
  for (let lag = minLag; lag <= maxLag && lag < n / 2; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += onset[i] * onset[i - lag];
    // Normalised for overlap, with a gentle pull to the middle of the range so a pulse is not read at double or half speed.
    const bpm = (rate * 60) / lag;
    const score = (s / (n - lag)) * Math.exp(-((Math.log2(bpm / 120) ** 2) / 2));
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (!bestLag || bestScore * n < energy * 0.08) return null;

  let bestPhase = 0;
  let phaseScore = -1;
  for (let phase = 0; phase < bestLag; phase++) {
    let s = 0;
    for (let i = phase; i < n; i += bestLag) s += onset[i];
    if (s > phaseScore) {
      phaseScore = s;
      bestPhase = phase;
    }
  }
  const reach = Math.max(1, Math.round(bestLag * 0.12));
  const limit = peakOf(onset) * 0.1;
  const times: TimeMs[] = [];
  // Each beat is looked for near the last one found, so rounding in the period never builds up into drift.
  for (let i = bestPhase; i < n; ) {
    let at = i;
    for (let j = Math.max(0, i - reach); j <= Math.min(n - 1, i + reach); j++) if (onset[j] > onset[at]) at = j;
    const found = onset[at] >= limit;
    if (found) times.push((at * 1000) / rate);
    i = (found ? at : i) + bestLag;
  }
  return times.length ? { bpm: Math.round((rate * 60) / bestLag), times } : null;
}
