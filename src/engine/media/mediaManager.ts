/**
 * Owns all runtime media for an open project.
 *
 * - Blobs are read lazily from storage and cached.
 * - Image/GIF sources are shared per asset.
 * - Video sources are per CLIP (two clips of the same file can show different frames at once).
 * - The number of live video decoders is capped; least-recently-used ones are disposed.
 */
import type { Asset, Clip, Id } from '../../core/types';
import { clipIdOfMatte, type SceneNode } from '../../core/scene';
import { GifSource, ImageSource, VideoSource, type VisualSource } from './sources';

export interface BlobProvider {
  getMedia(assetId: Id): Promise<Blob | null>;
}

interface Entry {
  source: VisualSource | null;
  promise: Promise<VisualSource | null>;
  lastUsed: number;
  assetId: Id;
  /** A sequential decode was requested before the source finished loading. */
  playRequested?: boolean;
}

export interface MediaManagerOptions {
  /** Longest side for decoded preview video frames. */
  previewMaxSize?: number;
  /** Maximum simultaneously open video decoders. */
  maxVideoSources?: number;
}

export class MediaManager {
  /** Called when any source produced a new frame or finished loading (re-render). */
  onInvalidate: (() => void) | null = null;
  /** Asset ids that failed to load, with a message. */
  readonly errors = new Map<Id, string>();
  /** Bumped when decoded sources were replaced, so frames must be prepared again. */
  generation = 0;

  private blobs = new Map<Id, Promise<Blob | null>>();
  /** Low-resolution copies used instead of the original for preview decoding. */
  private proxies = new Map<Id, Blob>();
  private pendingProxies = new Set<Id>();
  private shared = new Map<Id, Entry>();
  private videos = new Map<Id, Entry>();
  private playing = false;
  private disposed = false;
  private readonly previewMaxSize: number;
  private readonly maxVideoSources: number;

  constructor(
    private readonly provider: BlobProvider,
    opts: MediaManagerOptions = {},
  ) {
    this.previewMaxSize = opts.previewMaxSize ?? 1280;
    this.maxVideoSources = opts.maxVideoSources ?? 8;
  }

  /** Seed the blob cache (e.g. right after an import) to avoid a storage round-trip. */
  addBlob(assetId: Id, blob: Blob) {
    this.blobs.set(assetId, Promise.resolve(blob));
  }

  getBlob(assetId: Id): Promise<Blob | null> {
    let p = this.blobs.get(assetId);
    if (!p) {
      p = this.provider.getMedia(assetId);
      this.blobs.set(assetId, p);
    }
    return p;
  }

  /** Preview `assetId` from a low-resolution copy from now on (once playback stops, if playing). */
  setProxy(assetId: Id, blob: Blob) {
    this.proxies.set(assetId, blob);
    this.pendingProxies.add(assetId);
    if (!this.playing) this.applyProxies();
  }

  private applyProxies() {
    if (!this.pendingProxies.size) return;
    for (const [k, e] of this.videos) if (this.pendingProxies.has(e.assetId)) this.drop(this.videos, k, e);
    this.pendingProxies.clear();
    this.generation++;
    this.onInvalidate?.();
  }

  private load(asset: Asset, key: Id, map: Map<Id, Entry>, create: (b: Blob) => Promise<VisualSource>): Entry {
    let e = map.get(key);
    if (e) {
      e.lastUsed = performance.now();
      return e;
    }
    const entry: Entry = { source: null, lastUsed: performance.now(), assetId: asset.id, promise: Promise.resolve(null) };
    entry.promise = (async () => {
      try {
        const blob = (map === this.videos && this.proxies.get(asset.id)) || (await this.getBlob(asset.id));
        if (!blob) throw new Error('Media file is missing from storage');
        const src = await create(blob);
        if (this.disposed || map.get(key) !== entry) {
          src.dispose();
          return null;
        }
        src.onFrame = () => this.onInvalidate?.();
        entry.source = src;
        this.errors.delete(asset.id);
        this.onInvalidate?.();
        return src;
      } catch (err) {
        console.warn(`[MediaManager] failed to load ${asset.name}`, err);
        this.errors.set(asset.id, (err as Error).message || String(err));
        this.onInvalidate?.();
        return null;
      }
    })();
    map.set(key, entry);
    if (map === this.videos) this.enforceVideoLimit();
    return entry;
  }

  private entryFor(clip: Clip, asset: Asset): Entry | null {
    // Previews never need a 12-megapixel photo at full size: 2048px keeps a slideshow's memory in check.
    if (asset.kind === 'image') return this.load(asset, asset.id, this.shared, (b) => ImageSource.create(b, Math.max(2048, this.previewMaxSize)));
    if (asset.kind === 'gif') return this.load(asset, asset.id, this.shared, (b) => GifSource.create(b));
    if (asset.kind === 'video') return this.load(asset, clip.id, this.videos, (b) => VideoSource.create(b, this.previewMaxSize));
    return null;
  }

  /** Synchronous lookup; kicks off loading when needed. */
  sourceFor(clip: Clip, asset: Asset): VisualSource | null {
    if (this.errors.has(asset.id) && !this.shared.has(asset.id) && !this.videos.has(clip.id)) return null;
    return this.entryFor(clip, asset)?.source ?? null;
  }

  /** Current frame for a scene node (never blocks). */
  frameFor(node: SceneNode): CanvasImageSource | null {
    if (!node.asset) return null;
    return this.sourceFor(node.clip, node.asset)?.frameAt(node.sourceTime) ?? null;
  }

  /**
   * Make sure every node has its exact frame decoded (used when paused/scrubbing and by
   * thumbnails). Resolves when all are ready.
   */
  async prepare(nodes: readonly SceneNode[]): Promise<void> {
    await Promise.all(
      nodes.flatMap((n) => (n.matte ? [n, n.matte] : [n])).map(async (n) => {
        if (!n.asset) return;
        const e = this.entryFor(n.clip, n.asset);
        const src = e?.source ?? (await e?.promise);
        if (src && !this.playing) await src.seek(n.sourceTime);
      }),
    );
  }

  /** Switch active video sources to sequential decoding from the current node times. */
  startPlayback(nodes: readonly SceneNode[]) {
    this.playing = true;
    for (const n of nodes) this.ensurePlaying(n);
  }

  /** A clip is on screen or about to be during playback: make sure its sequential decode is running. */
  ensurePlaying(node: SceneNode) {
    if (node.matte) this.ensurePlaying(node.matte);
    if (!this.playing || node.asset?.kind !== 'video') return;
    const e = this.entryFor(node.clip, node.asset);
    if (!e) return;
    if (e.source) {
      if (!e.source.isPlaying) e.source.startPlayback?.(node.sourceTime);
    } else if (!e.playRequested) {
      e.playRequested = true;
      void e.promise.then((s) => this.playing && s?.startPlayback?.(node.sourceTime));
    }
  }

  stopPlayback() {
    this.playing = false;
    for (const e of this.videos.values()) {
      e.playRequested = false;
      e.source?.stopPlayback?.();
    }
    this.applyProxies();
  }

  get isPlaying() {
    return this.playing;
  }

  /** Dispose sources whose clip/asset no longer exists. */
  retain(clipIds: ReadonlySet<Id>, assetIds: ReadonlySet<Id>) {
    for (const [k, e] of this.videos) if (!clipIds.has(clipIdOfMatte(k))) this.drop(this.videos, k, e);
    for (const [k, e] of this.shared) if (!assetIds.has(k)) this.drop(this.shared, k, e);
    for (const k of this.blobs.keys()) if (!assetIds.has(k)) this.blobs.delete(k);
    for (const k of this.proxies.keys()) if (!assetIds.has(k)) this.proxies.delete(k);
  }

  /**
   * Forget a clip's video decoder when it has not been used for a while, and decoded pictures (images, GIFs)
   * after four times as long: they are quick to decode again but can take a lot of memory.
   */
  releaseIdle(maxIdleMs = 15_000, keep: ReadonlySet<Id> = new Set(), keepAssets: ReadonlySet<Id> = new Set()) {
    const now = performance.now();
    for (const [k, e] of this.videos) if (!keep.has(k) && now - e.lastUsed > maxIdleMs) this.drop(this.videos, k, e);
    for (const [k, e] of this.shared) if (!keepAssets.has(k) && e.source && now - e.lastUsed > maxIdleMs * 4) this.drop(this.shared, k, e);
  }

  private enforceVideoLimit() {
    if (this.videos.size <= this.maxVideoSources) return;
    const sorted = [...this.videos.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [k, e] of sorted.slice(0, this.videos.size - this.maxVideoSources)) this.drop(this.videos, k, e);
  }

  private drop(map: Map<Id, Entry>, key: Id, e: Entry) {
    map.delete(key);
    if (e.source) e.source.dispose();
    else void e.promise.then((s) => s?.dispose());
  }

  dispose() {
    this.disposed = true;
    for (const [k, e] of this.videos) this.drop(this.videos, k, e);
    for (const [k, e] of this.shared) this.drop(this.shared, k, e);
    this.blobs.clear();
    this.proxies.clear();
  }
}
