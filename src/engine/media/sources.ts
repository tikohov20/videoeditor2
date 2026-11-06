/**
 * Runtime frame providers. These own decoded media and must be disposed.
 *
 * Rendering is synchronous (`frameAt`), decoding is asynchronous (`seek`, playback pump).
 * While a new frame is being decoded, `frameAt` keeps returning the previous one, so the
 * preview never flickers. `onFrame` fires whenever a newer frame becomes available.
 */
import { ALL_FORMATS, BlobSource, CanvasSink, Input, type InputVideoTrack, type WrappedCanvas } from 'mediabunny';
import { GifReader } from 'omggif';
import type { TimeMs } from '../../core/types';
import { canDecodeTrack, decodeAdvice } from './codecs';

export interface VisualSource {
  readonly width: number;
  readonly height: number;
  /** Best currently-available frame for `time` (ms into the source). Never blocks. */
  frameAt(time: TimeMs): CanvasImageSource | null;
  /** Make sure the exact frame for `time` is ready. */
  seek(time: TimeMs): Promise<void>;
  /** Sequential playback optimisation (video only). */
  startPlayback?(time: TimeMs): void;
  stopPlayback?(): void;
  readonly isPlaying?: boolean;
  /** Called when a new frame was decoded (so the viewer can re-render). */
  onFrame: (() => void) | null;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------

export class ImageSource implements VisualSource {
  onFrame: (() => void) | null = null;
  private constructor(private bitmap: ImageBitmap | null) {}

  static async create(blob: Blob, maxSize = 4096): Promise<ImageSource> {
    let bmp = await createImageBitmap(blob);
    const longest = Math.max(bmp.width, bmp.height);
    if (longest > maxSize) {
      const k = maxSize / longest;
      const resized = await createImageBitmap(bmp, {
        resizeWidth: Math.round(bmp.width * k),
        resizeHeight: Math.round(bmp.height * k),
        resizeQuality: 'high',
      });
      bmp.close();
      bmp = resized;
    }
    return new ImageSource(bmp);
  }
  get width() {
    return this.bitmap?.width ?? 0;
  }
  get height() {
    return this.bitmap?.height ?? 0;
  }
  frameAt() {
    return this.bitmap;
  }
  async seek() {}
  dispose() {
    this.bitmap?.close();
    this.bitmap = null;
  }
}

// ---------------------------------------------------------------------------
// GIF
// ---------------------------------------------------------------------------

export interface GifInfo {
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
}

const gifDelayMs = (delayCs: number) => (delayCs > 1 ? delayCs * 10 : 100); // browsers treat 0/1 as 100ms

export function readGifInfo(bytes: Uint8Array): GifInfo {
  const r = new GifReader(bytes);
  let duration = 0;
  for (let i = 0; i < r.numFrames(); i++) duration += gifDelayMs(r.frameInfo(i).delay);
  return { width: r.width, height: r.height, frameCount: r.numFrames(), durationMs: duration };
}

/** Decodes all frames up-front (with correct disposal handling) into ImageBitmaps. */
export class GifSource implements VisualSource {
  onFrame: (() => void) | null = null;
  private constructor(
    readonly width: number,
    readonly height: number,
    private frames: ImageBitmap[],
    private startTimes: number[],
  ) {}

  static async create(blob: Blob): Promise<GifSource> {
    const r = new GifReader(new Uint8Array(await blob.arrayBuffer()));
    const { width, height } = r;
    const canvas = new Uint8ClampedArray(width * height * 4);
    const frames: ImageBitmap[] = [];
    const starts: number[] = [];
    let t = 0;
    let previous: Uint8ClampedArray | null = null;
    for (let i = 0; i < r.numFrames(); i++) {
      const info = r.frameInfo(i);
      if (info.disposal === 3) previous = canvas.slice();
      r.decodeAndBlitFrameRGBA(i, canvas as unknown as number[]);
      frames.push(await createImageBitmap(new ImageData(canvas.slice(), width, height)));
      starts.push(t);
      t += gifDelayMs(info.delay);
      if (info.disposal === 2) {
        // Restore to background: clear the frame rectangle.
        for (let y = info.y; y < info.y + info.height; y++) canvas.fill(0, (y * width + info.x) * 4, (y * width + info.x + info.width) * 4);
      } else if (info.disposal === 3 && previous) {
        canvas.set(previous);
      }
    }
    return new GifSource(width, height, frames, starts);
  }

  frameAt(time: TimeMs) {
    const s = this.startTimes;
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid] <= time) lo = mid;
      else hi = mid - 1;
    }
    return this.frames[lo] ?? null;
  }
  async seek() {}
  dispose() {
    for (const f of this.frames) f.close();
    this.frames = [];
  }
}

// ---------------------------------------------------------------------------
// Video (WebCodecs via mediabunny)
// ---------------------------------------------------------------------------

const PLAYBACK_BUFFER = 4;
/** Reused canvases: the buffer, the frame on screen and the one being decoded. Older ones are never read again. */
const CANVAS_POOL = PLAYBACK_BUFFER + 2;
/** Source seconds playback may fall behind before decoding jumps ahead instead of catching up. */
const MAX_LAG_S = 1;
const SKIP_COOLDOWN_MS = 1000;

/**
 * Frame-accurate video frames.
 * - Paused/scrubbing: `seek()` with request coalescing (only the latest request is decoded).
 * - Playing: a sequential decode iterator stays a few frames ahead of the playhead.
 */
export class VideoSource implements VisualSource {
  onFrame: (() => void) | null = null;
  private current: WrappedCanvas | null = null;
  private disposed = false;

  // seek state
  private seeking = false;
  private pendingSeek: number | null = null;
  private seekWaiters: (() => void)[] = [];

  // playback state
  private iterator: AsyncGenerator<WrappedCanvas, void, unknown> | null = null;
  private buffer: WrappedCanvas[] = [];
  private pumpPromise: Promise<void> | null = null;
  private playGeneration = 0;
  private iteratorDone = false;
  private lastSkip = 0;

  private constructor(
    private input: Input,
    private sink: CanvasSink,
    readonly width: number,
    readonly height: number,
    /** Timestamp (s) of the first frame; source time 0 maps to this. */
    private readonly firstTs: number,
  ) {}

  /**
   * @param maxSize Longest side of decoded frames. Lower values make preview much cheaper (4K -> 1280).
   */
  static async create(blob: Blob, maxSize = 1280): Promise<VideoSource> {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const track = (await input.getPrimaryVideoTrack()) as InputVideoTrack | null;
    if (!track) throw new Error('File has no video track');
    if (!(await canDecodeTrack(track))) throw new Error(decodeAdvice('video', track.codec));
    const w = track.displayWidth;
    const h = track.displayHeight;
    const k = Math.min(1, maxSize / Math.max(w, h));
    const width = Math.max(2, Math.round(w * k));
    const height = Math.max(2, Math.round(h * k));
    const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: CANVAS_POOL, alpha: await track.canBeTransparent().catch(() => false) });
    const firstTs = await track.getFirstTimestamp().catch(() => 0);
    return new VideoSource(input, sink, width, height, firstTs);
  }

  private toTs(time: TimeMs) {
    return Math.max(this.firstTs, this.firstTs + time / 1000);
  }

  frameAt(time: TimeMs): CanvasImageSource | null {
    if (this.iterator) {
      const ts = this.toTs(time);
      // Advance through buffered frames that are due.
      let advanced = false;
      while (this.buffer.length && this.buffer[0].timestamp <= ts + 1e-4) {
        this.current = this.buffer.shift()!;
        advanced = true;
      }
      if (advanced || this.buffer.length < PLAYBACK_BUFFER) void this.pump();
      this.skipIfBehind(ts);
    }
    return this.current?.canvas ?? null;
  }

  /** High speeds or heavy footage can outrun the decoder: drop frames rather than drift further behind. */
  private skipIfBehind(ts: number) {
    const newest = this.buffer.at(-1) ?? this.current;
    if (this.iteratorDone || !newest || ts - newest.timestamp < MAX_LAG_S) return;
    const now = performance.now();
    if (now - this.lastSkip < SKIP_COOLDOWN_MS) return;
    this.lastSkip = now;
    this.startPlaybackAt(ts);
  }

  seek(time: TimeMs): Promise<void> {
    const ts = this.toTs(time);
    if (this.current && ts >= this.current.timestamp && ts < this.current.timestamp + Math.max(this.current.duration, 1e-3)) {
      return Promise.resolve();
    }
    this.pendingSeek = ts;
    const p = new Promise<void>((resolve) => this.seekWaiters.push(resolve));
    if (!this.seeking) void this.runSeeks();
    return p;
  }

  private async runSeeks() {
    this.seeking = true;
    try {
      while (this.pendingSeek != null && !this.disposed) {
        const ts = this.pendingSeek;
        this.pendingSeek = null;
        try {
          const c = await this.sink.getCanvas(ts);
          if (this.disposed) return;
          if (c) {
            this.current = c;
            this.onFrame?.();
          }
        } catch (e) {
          console.warn('[VideoSource] seek failed', e);
        }
      }
    } finally {
      this.seeking = false;
      const waiters = this.seekWaiters;
      this.seekWaiters = [];
      for (const w of waiters) w();
    }
  }

  get isPlaying() {
    return !!this.iterator;
  }

  startPlayback(time: TimeMs) {
    this.startPlaybackAt(this.toTs(time));
  }

  private startPlaybackAt(ts: number) {
    this.stopPlayback();
    this.playGeneration++;
    this.iteratorDone = false;
    this.iterator = this.sink.canvases(ts);
    void this.pump();
  }

  stopPlayback() {
    this.playGeneration++;
    const it = this.iterator;
    this.iterator = null;
    this.buffer = [];
    this.pumpPromise = null;
    if (it) void it.return(undefined).catch(() => {});
  }

  private pump(): Promise<void> {
    if (!this.iterator || this.iteratorDone) return Promise.resolve();
    if (this.pumpPromise) return this.pumpPromise;
    const p: Promise<void> = this.doPump(this.playGeneration, this.iterator).finally(() => {
      if (this.pumpPromise === p) this.pumpPromise = null;
    });
    this.pumpPromise = p;
    return p;
  }

  private async doPump(gen: number, it: AsyncGenerator<WrappedCanvas, void, unknown>) {
    try {
      while (gen === this.playGeneration && this.buffer.length < PLAYBACK_BUFFER) {
        const r = await it.next();
        if (gen !== this.playGeneration) return;
        if (r.done) {
          this.iteratorDone = true;
          return;
        }
        if (!this.current || this.current.timestamp > r.value.timestamp) {
          this.current = r.value;
          this.onFrame?.();
        } else this.buffer.push(r.value);
      }
    } catch (e) {
      console.warn('[VideoSource] decode failed', e);
      if (gen === this.playGeneration) this.iteratorDone = true;
    }
  }

  /**
   * Export path: the exact frame for `time`, decoding sequentially. Calls must be monotonic.
   */
  async exactFrame(time: TimeMs): Promise<CanvasImageSource | null> {
    const ts = this.toTs(time);
    if (!this.iterator) {
      this.startPlayback(time);
    }
    for (;;) {
      while (this.buffer.length && this.buffer[0].timestamp <= ts + 1e-4) this.current = this.buffer.shift()!;
      if (this.buffer.length || this.iteratorDone) return this.current?.canvas ?? null;
      await this.pump();
    }
  }

  dispose() {
    this.disposed = true;
    this.stopPlayback();
    this.current = null;
    this.input.dispose();
  }
}
