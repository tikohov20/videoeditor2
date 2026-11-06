/** Writing caption clips out as subtitle files. */
import { clipEnd } from './project';
import type { Project, TextClip, TimeMs } from './types';

export interface SubtitleCue {
  start: TimeMs;
  end: TimeMs;
  text: string;
}

/** Caption clips that run during [from, to), with times relative to `from`. */
export function captionCues(project: Project, from = 0, to = Infinity): SubtitleCue[] {
  return Object.values(project.clips)
    .filter((c): c is TextClip => c.type === 'text' && !!c.caption && clipEnd(c) > from && c.start < to)
    .sort((a, b) => a.start - b.start)
    .map((c) => ({ start: Math.max(0, c.start - from), end: Math.min(to, clipEnd(c)) - from, text: c.text.trim() }))
    .filter((c) => c.text && c.end > c.start);
}

const pad = (n: number, width = 2) => String(Math.floor(n)).padStart(width, '0');
function stamp(ms: TimeMs, separator: '.' | ','): string {
  const t = Math.max(0, Math.round(ms));
  return `${pad(t / 3600000)}:${pad((t / 60000) % 60)}:${pad((t / 1000) % 60)}${separator}${pad(t % 1000, 3)}`;
}

export function toWebVtt(cues: readonly SubtitleCue[]): string {
  return ['WEBVTT', '', ...cues.map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`)].join('\n');
}

export function toSrt(cues: readonly SubtitleCue[]): string {
  return cues.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n');
}
