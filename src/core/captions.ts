/** Reading subtitle files (SRT and WebVTT) into timed cues. */
import type { TimeMs } from './types';

export interface CaptionCue {
  start: TimeMs;
  end: TimeMs;
  text: string;
  /** Word timing, when known. */
  words?: readonly { start: TimeMs }[];
}

const TIMING = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;

function parseTime(value: string): TimeMs {
  const [clock, fraction] = value.replace(',', '.').split('.');
  const seconds = clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return seconds * 1000 + Number(fraction.padEnd(3, '0'));
}

/** Cues in time order. Returns an empty list when the text holds none. */
export function parseCaptions(source: string): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const blocks = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => TIMING.test(l));
    if (at < 0) continue;
    const [, from, to] = lines[at].match(TIMING)!;
    const text = lines
      .slice(at + 1)
      .join('\n')
      .replace(/<[^>]*>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .trim();
    const start = parseTime(from);
    const end = parseTime(to);
    if (text && end > start) cues.push({ start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}
