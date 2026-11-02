/** Timed words from speech recognition: grouping them into captions, and finding filler words. */
import type { CaptionCue } from './captions';
import type { TimeRange } from './audioAnalysis';
import type { TextStyle, TimeMs, TranscriptWord } from './types';

const MAX_CHARS = 42;
const MAX_WORDS = 8;
const PAUSE_BREAK: TimeMs = 600;
const MAX_CUE: TimeMs = 5000;
const MIN_CUE: TimeMs = 800;

/** Group words into readable captions, breaking at sentence ends, pauses and length. */
export function wordsToCues(words: readonly TranscriptWord[]): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let current: TranscriptWord[] = [];
  const flush = () => {
    if (!current.length) return;
    cues.push({
      start: current[0].start,
      end: current[current.length - 1].end,
      text: current.map((w) => w.text.trim()).join(' '),
      words: current,
    });
    current = [];
  };
  for (const word of words) {
    const last = current[current.length - 1];
    if (last) {
      const length = current.reduce((n, w) => n + w.text.trim().length + 1, 0) + word.text.trim().length;
      if (/[.!?]$/.test(last.text.trim()) || word.start - last.end > PAUSE_BREAK || length > MAX_CHARS || current.length >= MAX_WORDS || word.end - current[0].start > MAX_CUE) flush();
    }
    current.push(word);
  }
  flush();
  // Short captions stay up long enough to read, without running into the next.
  return cues.map((c, i) => ({ ...c, end: Math.max(c.end, Math.min(c.start + MIN_CUE, cues[i + 1]?.start ?? Infinity)) }));
}

export const CAPTION_STYLES: readonly { id: string; label: string; style: Partial<TextStyle> }[] = [
  { id: 'box', label: 'White on a dark box', style: { fontWeight: 600, background: 'rgba(0,0,0,0.6)' } },
  { id: 'outline', label: 'Bold with an outline', style: { fontWeight: 800, strokeColor: '#000000', strokeWidth: 5 } },
  { id: 'yellow', label: 'Yellow with an outline', style: { fontWeight: 800, color: '#ffe14d', strokeColor: '#000000', strokeWidth: 5 } },
  { id: 'clean', label: 'Plain with a shadow', style: { fontWeight: 600, shadowColor: '#000000', shadowBlur: 16 } },
];

/** Sounds, not words: "like" and "so" are too often meant. */
const FILLERS = /^(um+|uh+|uhm+|erm+|er|ah+|hm+|mm+|mhm+)$/i;

/** Where the filler sounds are in a transcript, with a little room around each. */
export function fillerRanges(words: readonly TranscriptWord[], padding: TimeMs = 30): TimeRange[] {
  return words
    .filter((w) => FILLERS.test(w.text.trim().replace(/[^\p{L}]/gu, '')))
    .map((w) => ({ start: Math.max(0, w.start - padding), end: w.end + padding }));
}
