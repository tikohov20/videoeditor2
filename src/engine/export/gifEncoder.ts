/** Builds an animated GIF frame by frame, each with its own 256-colour palette (median cut). */
import { GifWriter } from 'omggif';

const BITS = 5;
const SIDE = 1 << BITS;

interface Box {
  colors: number[];
}

/** Split the colours in use into up to 256 groups, always cutting the group that spans the most. */
function buildPalette(counts: Uint32Array): { palette: number[]; lookup: Uint8Array } {
  const used: number[] = [];
  for (let i = 0; i < counts.length; i++) if (counts[i]) used.push(i);
  const channel = (c: number, shift: number) => (c >> shift) & (SIDE - 1);
  const shifts = [BITS * 2, BITS, 0];
  const spread = (b: Box) => {
    let best = { shift: 0, range: -1 };
    for (const shift of shifts) {
      let min = SIDE;
      let max = -1;
      for (const c of b.colors) {
        const v = channel(c, shift);
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (max - min > best.range) best = { shift, range: max - min };
    }
    return best;
  };
  const boxes: Box[] = [{ colors: used.length ? used : [0] }];
  while (boxes.length < 256) {
    let target = -1;
    let widest = 0;
    let shift = 0;
    boxes.forEach((b, i) => {
      if (b.colors.length < 2) return;
      const s = spread(b);
      if (s.range > widest) {
        widest = s.range;
        target = i;
        shift = s.shift;
      }
    });
    if (target < 0) break;
    const sorted = boxes[target].colors.sort((a, b) => channel(a, shift) - channel(b, shift));
    const total = sorted.reduce((sum, c) => sum + counts[c], 0);
    let seen = 0;
    let cut = 1;
    for (; cut < sorted.length - 1; cut++) {
      seen += counts[sorted[cut - 1]];
      if (seen >= total / 2) break;
    }
    boxes[target] = { colors: sorted.slice(0, cut) };
    boxes.push({ colors: sorted.slice(cut) });
  }
  const lookup = new Uint8Array(counts.length);
  const palette = boxes.map((b, i) => {
    let r = 0;
    let g = 0;
    let bl = 0;
    let n = 0;
    for (const c of b.colors) {
      const k = counts[c] || 1;
      r += channel(c, BITS * 2) * k;
      g += channel(c, BITS) * k;
      bl += channel(c, 0) * k;
      n += k;
      lookup[c] = i;
    }
    const to8 = (v: number) => Math.min(255, Math.round((v / n) * (255 / (SIDE - 1))));
    return (to8(r) << 16) | (to8(g) << 8) | to8(bl);
  });
  // GIF palettes must be a power of two long.
  while (palette.length < 256) palette.push(0);
  return { palette, lookup };
}

/** Size of the GIF header and loop block at the start of what GifWriter writes (no global palette). */
const HEADER_BYTES = 13 + 19;

export class GifEncoder {
  private chunks: Uint8Array[] = [];
  private readonly scratch: Uint8Array;

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly delayCs: number,
  ) {
    // Worst case for LZW without compression, plus headers and the palette.
    this.scratch = new Uint8Array(width * height * 2 + 2048);
  }

  addFrame(rgba: Uint8ClampedArray) {
    const { width, height } = this;
    const counts = new Uint32Array(SIDE * SIDE * SIDE);
    const shift = 8 - BITS;
    const keys = new Uint16Array(width * height);
    for (let i = 0, p = 0; p < keys.length; i += 4, p++) {
      const key = ((rgba[i] >> shift) << (BITS * 2)) | ((rgba[i + 1] >> shift) << BITS) | (rgba[i + 2] >> shift);
      keys[p] = key;
      counts[key]++;
    }
    const { palette, lookup } = buildPalette(counts);
    const indexed = new Array<number>(keys.length);
    for (let p = 0; p < keys.length; p++) indexed[p] = lookup[keys[p]];
    // A fresh writer per frame, so no buffer has to be sized for the whole animation up front.
    const writer = new GifWriter(this.scratch, width, height, { loop: 0 });
    writer.addFrame(0, 0, width, height, indexed, { palette, delay: this.delayCs, disposal: 1 });
    const end = writer.end();
    if (!this.chunks.length) this.chunks.push(this.scratch.slice(0, HEADER_BYTES));
    this.chunks.push(this.scratch.slice(HEADER_BYTES, end - 1));
  }

  finish(): ArrayBuffer {
    const trailer = Uint8Array.of(0x3b);
    const parts = [...this.chunks, trailer];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out.buffer;
  }
}
