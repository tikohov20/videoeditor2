/**
 * Change the length of audio without changing its pitch (WSOLA: overlap-add of input windows, each
 * nudged to line up with the waveform already written). Streaming, and free of Web Audio so it can
 * be tested on its own.
 */
const WINDOW_S = 0.04;
const SEARCH_S = 0.012;
/** Only every Nth sample and offset is compared: the search runs in real time and aligning stays accurate. */
const COMPARE_STRIDE = 4;
const SEARCH_STRIDE = 2;

export class TimeStretcher {
  private readonly size: number;
  private readonly hopOut: number;
  private readonly hopIn: number;
  private readonly search: number;
  private readonly window: Float32Array;
  private input: Float32Array[];
  /** Frames dropped from the front of `input`. */
  private dropped = 0;
  private available = 0;
  /** Ideal read position of the next window, in input frames since the start. */
  private ideal = 0;
  /** Where the previous window was actually read, or null before the first one. */
  private previous: number | null = null;
  private tail: Float32Array[];

  constructor(
    private readonly channels: number,
    speed: number,
    sampleRate: number,
  ) {
    this.size = Math.round(sampleRate * WINDOW_S) & ~1;
    this.hopOut = this.size / 2;
    this.hopIn = this.hopOut * speed;
    this.search = Math.round(sampleRate * SEARCH_S);
    // A periodic Hann window sums to exactly 1 at 50% overlap.
    this.window = Float32Array.from({ length: this.size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.size));
    this.input = Array.from({ length: channels }, () => new Float32Array(this.size * 8));
    this.tail = Array.from({ length: channels }, () => new Float32Array(this.hopOut));
  }

  /** Add input (one array per channel). Returns the output that is now final; may be empty. */
  push(chunk: readonly Float32Array[]): Float32Array[] {
    this.append(chunk);
    return this.process(false);
  }

  /** No more input: returns whatever is left. */
  flush(): Float32Array[] {
    return this.process(true);
  }

  private append(chunk: readonly Float32Array[]) {
    const n = chunk[0]?.length ?? 0;
    const used = this.available - this.dropped;
    // Keep what a later window or search may still read.
    const keepFrom = Math.max(0, Math.min(Math.floor(this.ideal) - this.search, this.previous ?? 0) - this.dropped);
    const kept = used - keepFrom;
    const capacity = this.input[0].length;
    const grow = kept + n > capacity;
    for (let c = 0; c < this.channels; c++) {
      const target = grow ? new Float32Array(Math.max(capacity * 2, kept + n)) : this.input[c];
      // Works in place too: `set` copies correctly between overlapping views of one buffer.
      target.set(this.input[c].subarray(keepFrom, used));
      target.set(chunk[Math.min(c, chunk.length - 1)], kept);
      this.input[c] = target;
    }
    this.dropped += keepFrom;
    this.available += n;
  }

  private process(final: boolean): Float32Array[] {
    const blocks: Float32Array[][] = [];
    for (;;) {
      const reach = Math.floor(this.ideal) + this.size + (this.previous == null ? 0 : this.search);
      if (reach > this.available && !final) break;
      if (Math.floor(this.ideal) >= this.available) break;
      blocks.push(this.writeWindow(this.bestPosition()));
    }
    if (final) blocks.push(this.tail.map((t) => t.slice()));
    return this.concat(blocks);
  }

  /** The read position near `ideal` that continues the previous window most smoothly. */
  private bestPosition(): number {
    const ideal = Math.floor(this.ideal);
    if (this.previous == null) return ideal;
    const natural = this.previous + this.hopOut;
    const mono = this.input[0];
    const end = this.available - this.dropped;
    const compare = this.hopOut;
    let best = ideal;
    let bestScore = -Infinity;
    for (let d = -this.search; d <= this.search; d += SEARCH_STRIDE) {
      const pos = ideal + d;
      const a = pos - this.dropped;
      const b = natural - this.dropped;
      if (a < 0 || a + compare > end || b < 0 || b + compare > end) continue;
      let score = 0;
      for (let i = 0; i < compare; i += COMPARE_STRIDE) score += mono[a + i] * mono[b + i];
      if (score > bestScore) {
        bestScore = score;
        best = pos;
      }
    }
    return best;
  }

  private writeWindow(pos: number): Float32Array[] {
    const out: Float32Array[] = [];
    const end = this.available - this.dropped;
    for (let c = 0; c < this.channels; c++) {
      const data = this.input[c];
      const block = new Float32Array(this.hopOut);
      const tail = this.tail[c];
      const at = pos - this.dropped;
      const read = (i: number) => (at + i >= 0 && at + i < end ? data[at + i] : 0);
      // The first window has nothing to overlap with, so it starts at full level.
      const first = this.previous == null;
      for (let i = 0; i < this.hopOut; i++) block[i] = tail[i] + read(i) * (first ? 1 : this.window[i]);
      for (let i = 0; i < this.hopOut; i++) tail[i] = read(i + this.hopOut) * this.window[i + this.hopOut];
      out.push(block);
    }
    this.previous = pos;
    this.ideal += this.hopIn;
    return out;
  }

  private concat(blocks: Float32Array[][]): Float32Array[] {
    const length = blocks.reduce((s, b) => s + b[0].length, 0);
    return Array.from({ length: this.channels }, (_, c) => {
      const merged = new Float32Array(length);
      let at = 0;
      for (const b of blocks) {
        merged.set(b[c], at);
        at += b[c].length;
      }
      return merged;
    });
  }
}
