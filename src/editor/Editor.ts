/**
 * Editor: the single controller for an open project.
 *
 * - Holds state as Vue `shallowRef`s (no deep proxies -> cheap updates; components read `.value`).
 * - All document changes go through `apply()` / transactions so undo/redo and autosave work.
 * - Owns runtime services: media manager, audio preview, playback clock.
 *
 * UI components should call Editor methods rather than core commands directly.
 */
import { shallowRef, type ShallowRef } from 'vue';
import type { Asset, Clip, ClipFilter, Crop, KeyframeProp, Id, Project, TextStyle, TimeMs, Transform, TransitionType } from '../core/types';
import * as cmd from '../core/commands';
import { History } from '../core/history';
import {
  clipEnd,
  createMediaClip,
  createAdjustmentClip,
  createShapeClip,
  createSolidClip,
  createStickerClip,
  createTextClip,
  DEFAULT_TRANSITION_DURATION,
  clipAfter,
  projectDuration,
  type ShapePreset,
} from '../core/project';
import { buildScene, sourceTimeFor } from '../core/scene';
import { DEFAULT_ZOOM, clamp, clampZoom, frameDuration, gapAt, snapToFrame } from '../core/timeline';
import { ProjectRepository, derivedKeys } from '../storage/projectRepository';
import { MediaManager } from '../engine/media/mediaManager';
import { AudioPreview } from '../engine/audio/audioPreview';
import { ImportError, probeFile, type Filmstrip } from '../engine/media/importer';
import { MediaJobs } from '../engine/media/mediaJobs';
import { needsProxy } from '../engine/media/mediaTasks';
import { VideoSource } from '../engine/media/sources';
import { resolveTransform } from '../core/keyframes';
import { parseCaptions } from '../core/captions';
import { downloadBlob, exportFrame } from '../engine/export/exporter';
import { renderScene } from '../engine/render/renderer';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

export interface ImportJob {
  id: Id;
  name: string;
  status: 'importing' | 'error';
  error?: string;
}

export interface AssetPreview {
  thumbUrl?: string;
  filmstrip?: Filmstrip & { url: string };
  peaks?: Float32Array;
  /** 0..1 while a low-resolution preview copy is being made. */
  proxyProgress?: number;
}

interface Transaction {
  label: string;
  before: Project;
  selection: Id[];
}

const AUTOSAVE_DELAY = 600;
const THUMB_INTERVAL = 4000;
/** How far ahead of a cut the next clip starts decoding. */
const PREROLL_MS = 800;
const PREROLL_CHECK_MS = 200;
const IDLE_CHECK_MS = 5000;
const FREEZE_DURATION: TimeMs = 3000;
const RECORD_COUNTDOWN = 3;
const RECORD_TIMESLICE = 250;
/** Keeps recording this long after the stop click, so the last word is not cut off. */
const RECORD_TAIL = 300;

interface RecordingSession {
  media: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  at: TimeMs;
  stopping?: boolean;
}

export class Editor {
  // ---- reactive state ------------------------------------------------------
  readonly project: ShallowRef<Project>;
  readonly selection = shallowRef<Id[]>([]);
  /** Empty space selected on a track. Selecting clips clears it. */
  readonly selectedGap = shallowRef<{ trackId: Id; start: TimeMs; end: TimeMs } | null>(null);
  /** Playhead (ms). Updates every frame while playing. */
  readonly time = shallowRef<TimeMs>(0);
  /** Playhead throttled to ~10 Hz during playback (for heavy UI like the inspector). */
  readonly slowTime = shallowRef<TimeMs>(0);
  readonly playing = shallowRef(false);
  readonly zoom = shallowRef(DEFAULT_ZOOM);
  readonly snapping = shallowRef(true);
  /** Replay the selected clips (or the whole project) when playback reaches the end. */
  readonly looping = shallowRef(false);
  /** A microphone recording is running. */
  readonly recording = shallowRef(false);
  /** Seconds left before a recording starts; null when not counting down. */
  readonly recordCountdown = shallowRef<number | null>(null);
  /** `performance.now()` when the recording started. */
  readonly recordingSince = shallowRef<number | null>(null);
  /** Clip being reversed, with progress 0..1. */
  readonly reversing = shallowRef<{ clipId: Id; progress: number } | null>(null);
  readonly saveStatus = shallowRef<SaveStatus>('saved');
  readonly imports = shallowRef<ImportJob[]>([]);
  readonly previews = shallowRef<Record<Id, AssetPreview>>({});
  readonly canUndo = shallowRef(false);
  readonly canRedo = shallowRef(false);
  /** Bumped when media finished loading/decoding (viewer re-renders). */
  readonly mediaVersion = shallowRef(0);
  /** Asset currently being dragged from the media panel (for the timeline drop ghost). */
  readonly draggedAsset = shallowRef<Id | null>(null);
  /** Bumped on every history change so undo/redo labels stay reactive. */
  private readonly historyVersion = shallowRef(0);
  /** Transient message shown to the user (toast). */
  readonly notice = shallowRef<{ id: number; text: string; kind: 'info' | 'error' } | null>(null);

  readonly media: MediaManager;
  readonly audio: AudioPreview;
  /** Set by the viewer: draws the current frame immediately (used by the playback loop). */
  renderNow: (() => void) | null = null;
  /** Set by the timeline: zooms around the playhead and keeps it in place on screen. */
  zoomAnchored: ((factor: number) => void) | null = null;

  private history = new History<Project, Id[]>(200);
  private tx: Transaction | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private savePromise: Promise<void> | null = null;
  private lastThumbAt = 0;
  private clipboard: Clip[] = [];
  private raf = 0;
  private clock: { ctxStart: number; perfStart: number; from: TimeMs; ctx: AudioContext | null } | null = null;
  private lastSlow = 0;
  private disposed = false;
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private lastPreroll = 0;
  private recorder: RecordingSession | null = null;
  private recordCancelled = false;
  /** Separate workers, so a long preview copy never holds up thumbnails and waveforms. */
  private previewJobs = new MediaJobs();
  private proxyJobs = new MediaJobs();

  constructor(
    project: Project,
    readonly repo: ProjectRepository,
  ) {
    this.project = shallowRef(project);
    this.media = new MediaManager(repo);
    this.media.onInvalidate = () => {
      this.mediaVersion.value++;
    };
    this.audio = new AudioPreview((id) => this.media.getBlob(id));
    void this.loadPreviews();
    if (typeof window !== 'undefined') this.idleTimer = setInterval(() => this.releaseIdleDecoders(), IDLE_CHECK_MS);
  }

  private releaseIdleDecoders() {
    const t = this.time.value;
    const nodes = [...buildScene(this.project.value, t), ...buildScene(this.project.value, t + PREROLL_MS)];
    this.media.releaseIdle(undefined, new Set(nodes.map((n) => n.clip.id)));
  }

  // ==========================================================================
  // Document changes
  // ==========================================================================

  /**
   * Apply a pure document change and record an undo step labelled `label`.
   * Inside a transaction the change is applied without a separate undo step.
   */
  apply(label: string, fn: (p: Project) => Project, selection?: Id[]): boolean {
    const before = this.project.value;
    const after = fn(before);
    if (after === before) {
      if (selection) this.select(selection);
      return false;
    }
    if (!this.tx) this.history.push(before, label, this.selection.value);
    this.setProject(after);
    if (selection) this.select(selection);
    return true;
  }

  /** Start a continuous edit (drag). All changes until `commit()` form one undo step. */
  begin(label: string) {
    if (this.tx) this.commit();
    this.tx = { label, before: this.project.value, selection: this.selection.value };
  }

  commit() {
    const tx = this.tx;
    this.tx = null;
    if (tx && tx.before !== this.project.value) {
      this.history.push(tx.before, tx.label, tx.selection);
      this.syncHistoryFlags();
    }
  }

  /** One step of a continuous edit such as a colour picker: opens a transaction; finish with `commit()`. */
  liveEdit(label: string, fn: (p: Project) => Project) {
    if (!this.tx) this.begin(label);
    this.apply(label, fn);
  }

  /** Abort a transaction and restore the state before `begin()`. */
  cancel() {
    const tx = this.tx;
    this.tx = null;
    if (tx) this.setProject(tx.before);
  }

  get inTransaction() {
    return !!this.tx;
  }

  undo() {
    if (this.tx) this.commit();
    const e = this.history.undo(this.project.value, this.selection.value);
    if (!e) return;
    this.setProject(e.state);
    this.select((e.meta ?? []).filter((id) => e.state.clips[id]));
    this.toast(`Undo: ${e.label}`);
  }

  redo() {
    const e = this.history.redo(this.project.value, this.selection.value);
    if (!e) return;
    this.setProject(e.state);
    this.select((e.meta ?? []).filter((id) => e.state.clips[id]));
    this.toast(`Redo: ${e.label}`);
  }

  get undoLabel() {
    void this.historyVersion.value;
    return this.history.undoLabel;
  }
  get redoLabel() {
    void this.historyVersion.value;
    return this.history.redoLabel;
  }

  private setProject(p: Project, markDirty = true) {
    const prev = this.project.value;
    this.project.value = p;
    if (prev.clips !== p.clips || prev.tracks !== p.tracks) this.selectedGap.value = null;
    this.syncHistoryFlags();
    this.clampPlayheadAfterShrink(prev, p);
    if (prev.assets !== p.assets || prev.clips !== p.clips) {
      const clipIds = new Set(Object.keys(p.clips));
      const assetIds = new Set(Object.keys(p.assets));
      this.media.retain(clipIds, assetIds);
      this.audio.retain(assetIds);
      if (this.selection.value.some((id) => !p.clips[id])) this.select(this.selection.value.filter((id) => p.clips[id]));
    }
    if (this.playing.value) this.scheduleResync();
    if (markDirty) this.scheduleSave();
  }

  /** Pull the playhead back when an edit removes the content it was on (a parked playhead past the end stays). */
  private clampPlayheadAfterShrink(prev: Project, next: Project) {
    if (this.tx || this.playing.value || prev.clips === next.clips) return;
    const end = projectDuration(next);
    if (this.time.value > end && this.time.value <= projectDuration(prev) + 0.5) this.setTime(end, true);
  }

  private syncHistoryFlags() {
    this.historyVersion.value++;
    this.canUndo.value = this.history.canUndo;
    this.canRedo.value = this.history.canRedo;
  }

  // ==========================================================================
  // Persistence
  // ==========================================================================

  private scheduleSave() {
    this.saveStatus.value = 'dirty';
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), AUTOSAVE_DELAY);
  }

  /** Persist now (also called on page hide / navigation). */
  async save(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.savePromise) await this.savePromise;
    if (this.saveStatus.value === 'saved') return;
    const p = { ...this.project.value, updatedAt: Date.now() };
    this.saveStatus.value = 'saving';
    this.savePromise = (async () => {
      try {
        await this.repo.saveProject(p);
        // Only mark saved if nothing changed while saving.
        if (this.saveStatus.value === 'saving') this.saveStatus.value = 'saved';
        if (Date.now() - this.lastThumbAt > THUMB_INTERVAL) void this.saveProjectThumbnail();
      } catch (e) {
        console.error('[Editor] save failed', e);
        this.saveStatus.value = 'error';
        this.toast('Could not save project: ' + ((e as Error).message || e), 'error');
      } finally {
        this.savePromise = null;
      }
    })();
    await this.savePromise;
  }

  /** Render a small poster frame for the projects list. */
  async saveProjectThumbnail() {
    this.lastThumbAt = Date.now();
    if (typeof OffscreenCanvas === 'undefined') return;
    try {
      const p = this.project.value;
      const dur = projectDuration(p);
      if (!dur) return;
      const t = Math.min(dur - 1, Math.max(this.time.value, 0));
      const nodes = buildScene(p, t);
      await this.media.prepare(nodes);
      const scale = 320 / Math.max(p.settings.width, p.settings.height);
      const c = new OffscreenCanvas(Math.round(p.settings.width * scale), Math.round(p.settings.height * scale));
      renderScene(c.getContext('2d')!, p.settings, nodes, (n) => this.media.frameFor(n), { scale });
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
      await this.repo.putDerived(p.id, derivedKeys.projectThumb(p.id), blob);
    } catch (e) {
      console.warn('[Editor] thumbnail failed', e);
    }
  }

  // ==========================================================================
  // Selection & view
  // ==========================================================================

  select(ids: Id[]) {
    this.selectedGap.value = null;
    const cur = this.selection.value;
    if (cur.length === ids.length && cur.every((id, i) => id === ids[i])) return;
    this.selection.value = ids;
  }

  /** Select the empty space at `time` on a track, if there is any. */
  selectGap(trackId: Id, time: TimeMs) {
    const locked = this.project.value.tracks.find((t) => t.id === trackId)?.locked;
    const gap = locked ? null : gapAt(this.project.value, trackId, time);
    this.selectedGap.value = gap && { trackId, ...gap };
  }

  toggleSelect(id: Id) {
    const s = this.selection.value;
    this.select(s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  }

  selectAll() {
    this.select(Object.keys(this.project.value.clips));
  }

  get selectedClips(): Clip[] {
    const p = this.project.value;
    return this.selection.value.map((id) => p.clips[id]).filter(Boolean);
  }

  setZoom(z: number) {
    this.zoom.value = clampZoom(z);
  }

  zoomBy(factor: number) {
    if (this.zoomAnchored) this.zoomAnchored(factor);
    else this.setZoom(this.zoom.value * factor);
  }

  // ==========================================================================
  // Time & playback
  // ==========================================================================

  get duration(): TimeMs {
    return projectDuration(this.project.value);
  }

  get frameMs(): TimeMs {
    return frameDuration(this.project.value.settings.fps);
  }

  /** Move the playhead. Clamped to the project end unless `pastEnd` (pointer seeks on the timeline). */
  seek(t: TimeMs, pastEnd = false) {
    const time = pastEnd ? Math.max(0, t) : clamp(t, 0, Math.max(this.duration, 0));
    if (this.playing.value) {
      this.pause();
      this.setTime(time, true);
      this.play();
      return;
    }
    this.setTime(time, true);
  }

  private setTime(t: TimeMs, force = false) {
    this.time.value = t;
    const now = performance.now();
    if (force || !this.playing.value || now - this.lastSlow > 100) {
      this.lastSlow = now;
      this.slowTime.value = t;
    }
  }

  /** Go to where the selected clips start or end; with no selection, to where the project does. */
  seekToEdge(edge: 'start' | 'end') {
    const clips = this.selectedClips;
    if (edge === 'start') this.seek(clips.length ? Math.min(...clips.map((c) => c.start)) : 0);
    else this.seek(clips.length ? Math.max(...clips.map(clipEnd)) : this.duration);
  }

  /** Time range playback loops over: the selected clips, or everything. */
  private get loopRange(): { start: TimeMs; end: TimeMs } {
    const clips = this.selectedClips;
    if (!clips.length) return { start: 0, end: this.duration };
    return { start: Math.min(...clips.map((c) => c.start)), end: Math.max(...clips.map(clipEnd)) };
  }

  stepFrames(n: number) {
    const fps = this.project.value.settings.fps;
    this.seek(snapToFrame(this.time.value, fps) + n * frameDuration(fps));
  }

  togglePlay() {
    if (this.playing.value) this.pause();
    else this.play();
  }

  play() {
    if (this.playing.value) return;
    const dur = this.duration;
    // A recording plays on from wherever it began, even on an empty timeline or past the end.
    const recording = this.recording.value;
    if (dur <= 0 && !recording) return;
    if (recording) {
      // Stay where the recording began.
    } else if (this.looping.value) {
      const { start, end } = this.loopRange;
      if (this.time.value < start || this.time.value >= end - 1) this.setTime(start, true);
    } else if (this.time.value >= dur - 1) this.setTime(0, true);
    const ctx = this.audio.context();
    if (ctx && ctx.state !== 'running') void ctx.resume();
    const ctxStart = ctx ? ctx.currentTime + 0.06 : 0;
    this.clock = { ctx, ctxStart, perfStart: performance.now() + 60, from: this.time.value };
    this.playing.value = true;
    this.audio.start(this.project.value, this.time.value, ctxStart);
    this.media.startPlayback(buildScene(this.project.value, this.time.value));
    const tick = () => {
      if (!this.playing.value || this.disposed) return;
      const t = this.clockTime();
      const end = this.duration;
      if (this.recording.value) {
        this.setTime(t);
        this.renderNow?.();
        this.raf = requestAnimationFrame(tick);
        return;
      }
      if (this.looping.value && t >= this.loopRange.end) {
        this.seek(this.loopRange.start);
        return;
      }
      if (t >= end) {
        this.pause();
        this.setTime(end, true);
        return;
      }
      if (t >= this.clock!.from) {
        this.setTime(t);
        for (const n of buildScene(this.project.value, t)) this.media.ensurePlaying(n);
        // Start decoding the next clip before the cut, so it is ready the moment it appears.
        const now = performance.now();
        if (now - this.lastPreroll > PREROLL_CHECK_MS) {
          this.lastPreroll = now;
          for (const n of buildScene(this.project.value, t + PREROLL_MS)) this.media.ensurePlaying(n);
        }
      }
      this.renderNow?.();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private clockTime(): TimeMs {
    const c = this.clock!;
    if (c.ctx && c.ctx.state === 'running') return c.from + (c.ctx.currentTime - c.ctxStart) * 1000;
    return c.from + (performance.now() - c.perfStart);
  }

  pause() {
    if (!this.playing.value) return;
    cancelAnimationFrame(this.raf);
    this.playing.value = false;
    this.audio.stop();
    this.media.stopPlayback();
    this.clock = null;
    this.setTime(this.time.value, true);
  }

  /** Document changed while playing: restart audio/video pipelines from the current time. */
  private scheduleResync() {
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.resyncTimer = setTimeout(() => {
      if (!this.playing.value) return;
      const t = this.time.value;
      this.pause();
      this.setTime(t, true);
      this.play();
    }, 150);
  }

  // ==========================================================================
  // Import
  // ==========================================================================

  /** Import files into the project's media bin. Returns the created assets. */
  async importFiles(files: File[] | FileList): Promise<Asset[]> {
    const list = [...files];
    const out: Asset[] = [];
    await Promise.all(
      list.map(async (file) => {
        const job: ImportJob = { id: Math.random().toString(36).slice(2), name: file.name, status: 'importing' };
        this.imports.value = [...this.imports.value, job];
        try {
          const { asset, thumbnail } = await probeFile(file);
          const projectId = this.project.value.id;
          await this.repo.putMedia(projectId, asset.id, file);
          this.media.addBlob(asset.id, file);
          if (thumbnail) {
            await this.repo.putDerived(projectId, derivedKeys.assetThumb(asset.id), thumbnail);
            this.setPreview(asset.id, { thumbUrl: URL.createObjectURL(thumbnail) });
          }
          this.apply(`Import ${asset.name}`, (p) => cmd.addAsset(p, asset));
          out.push(asset);
          this.imports.value = this.imports.value.filter((j) => j.id !== job.id);
          void this.generateTimelinePreviews(asset, file);
          void this.generateProxy(asset, file);
        } catch (e) {
          const msg = e instanceof ImportError ? e.message : `Could not import "${file.name}": ${(e as Error).message || e}`;
          this.imports.value = this.imports.value.map((j) => (j.id === job.id ? { ...j, status: 'error', error: msg } : j));
          this.toast(msg, 'error');
          setTimeout(() => (this.imports.value = this.imports.value.filter((j) => j.id !== job.id)), 6000);
        }
      }),
    );
    return out;
  }

  private setPreview(assetId: Id, patch: AssetPreview) {
    this.previews.value = { ...this.previews.value, [assetId]: { ...this.previews.value[assetId], ...patch } };
  }

  private async generateTimelinePreviews(asset: Asset, blob: Blob) {
    const pid = this.project.value.id;
    try {
      if (asset.kind === 'video' && asset.durationMs) {
        const strip = await this.previewJobs.run({ kind: 'filmstrip', blob, durationMs: asset.durationMs });
        if (strip) {
          await this.repo.putDerived(pid, derivedKeys.filmstrip(asset.id), strip);
          this.setPreview(asset.id, { filmstrip: { ...strip, url: URL.createObjectURL(strip.sprite) } });
        }
      }
      if (asset.kind === 'audio' || asset.hasAudio) {
        const peaks = await this.previewJobs.run({ kind: 'peaks', blob });
        if (peaks) {
          await this.repo.putDerived(pid, derivedKeys.peaks(asset.id), peaks);
          this.setPreview(asset.id, { peaks });
        }
      }
    } catch (e) {
      console.warn('[Editor] preview generation failed', e);
    }
  }

  /** Make a low-resolution copy of large videos for smoother previewing. Export always uses the original. */
  private async generateProxy(asset: Asset, blob: Blob) {
    if (!needsProxy(asset) || typeof Worker === 'undefined') return;
    const pid = this.project.value.id;
    this.setPreview(asset.id, { proxyProgress: 0 });
    try {
      const proxy = await this.proxyJobs.run({ kind: 'proxy', blob }, (fraction) => this.setPreview(asset.id, { proxyProgress: fraction }));
      if (proxy && !this.disposed) {
        await this.repo.putDerived(pid, derivedKeys.proxy(asset.id), proxy);
        this.media.setProxy(asset.id, proxy);
      }
    } catch (e) {
      if (!this.disposed) console.warn('[Editor] preview copy failed', e);
    }
    if (!this.disposed) this.setPreview(asset.id, { proxyProgress: undefined });
  }

  /** Load cached thumbnails/filmstrips/peaks for all assets (regenerates missing ones). */
  private async loadPreviews() {
    const assets = Object.values(this.project.value.assets);
    await Promise.all(
      assets.map(async (a) => {
        const [thumb, strip, peaks, proxy] = await Promise.all([
          this.repo.getDerived<Blob>(derivedKeys.assetThumb(a.id)),
          a.kind === 'video' ? this.repo.getDerived<Filmstrip>(derivedKeys.filmstrip(a.id)) : null,
          a.kind === 'audio' || a.hasAudio ? this.repo.getDerived<Float32Array>(derivedKeys.peaks(a.id)) : null,
          needsProxy(a) ? this.repo.getDerived<Blob>(derivedKeys.proxy(a.id)) : null,
        ]);
        if (this.disposed) return;
        if (proxy) this.media.setProxy(a.id, proxy);
        const patch: AssetPreview = {};
        if (thumb) patch.thumbUrl = URL.createObjectURL(thumb);
        if (strip) patch.filmstrip = { ...strip, url: URL.createObjectURL(strip.sprite) };
        if (peaks) patch.peaks = peaks;
        this.setPreview(a.id, patch);
        const missing = (a.kind === 'video' && !strip) || ((a.kind === 'audio' || a.hasAudio) && !peaks);
        if (missing || (needsProxy(a) && !proxy)) {
          const blob = await this.media.getBlob(a.id);
          if (blob && missing) void this.generateTimelinePreviews(a, blob);
          if (blob && !proxy) void this.generateProxy(a, blob);
        }
      }),
    );
  }

  /** Remove an asset from the bin (and its clips). */
  removeAsset(assetId: Id) {
    const a = this.project.value.assets[assetId];
    if (!a) return;
    this.apply(`Remove ${a.name}`, (p) => cmd.removeAsset(p, assetId));
    // Media blobs are kept until the project is deleted so undo keeps working.
  }

  // ==========================================================================
  // Timeline actions
  // ==========================================================================

  /** Add an asset as a clip at `time` (default: playhead), preferably on `trackId`. */
  addAssetToTimeline(assetId: Id, time = this.time.value, trackId?: Id): Id | null {
    const p = this.project.value;
    const asset = p.assets[assetId];
    if (!asset) return null;
    const clip = createMediaClip(p, asset, trackId ?? p.tracks[0].id, time);
    this.apply(`Add ${asset.name}`, (proj) => cmd.insertClip(proj, clip, { trackId, start: time }), [clip.id]);
    return clip.id;
  }

  addText(text = 'Your text', time = this.time.value, style: Partial<TextStyle> = {}): Id {
    const p = this.project.value;
    const clip = createTextClip(p, p.tracks[0].id, time, text, style);
    this.apply('Add text', (proj) => cmd.insertClip(proj, clip, { trackId: proj.tracks[0].id, start: time }), [clip.id]);
    return clip.id;
  }

  addSolid(color = '#1e293b', time = this.time.value): Id {
    const p = this.project.value;
    const clip = createSolidClip(p, p.tracks.at(-1)!.id, time, color);
    this.apply('Add color', (proj) => cmd.insertClip(proj, clip, { start: time }), [clip.id]);
    return clip.id;
  }

  addShape(preset: ShapePreset, time = this.time.value): Id {
    const p = this.project.value;
    const clip = createShapeClip(p, p.tracks[0].id, time, preset);
    this.apply(`Add ${preset.label.toLowerCase()}`, (proj) => cmd.insertClip(proj, clip, { trackId: proj.tracks[0].id, start: time }), [clip.id]);
    return clip.id;
  }

  addSticker(emoji: string, time = this.time.value): Id {
    const p = this.project.value;
    const clip = createStickerClip(p, p.tracks[0].id, time, emoji);
    this.apply('Add sticker', (proj) => cmd.insertClip(proj, clip, { trackId: proj.tracks[0].id, start: time }), [clip.id]);
    return clip.id;
  }

  /** The left clip of the cut a transition should go on: from the selection, else the cut nearest the playhead. */
  private cutForTransition(): Clip | null {
    const p = this.project.value;
    const unlockedVisual = (c: Clip) => p.tracks.find((t) => t.id === c.trackId)?.kind === 'visual' && !cmd.isClipLocked(p, c);
    const selected = this.selectedClips.filter(unlockedVisual);
    const leftOfSelected = selected.find((c) => clipAfter(p, c));
    if (leftOfSelected) return leftOfSelected;
    const all = Object.values(p.clips).filter(unlockedVisual);
    const beforeSelected = all.find((c) => selected.includes(clipAfter(p, c)!));
    if (beforeSelected) return beforeSelected;
    const cuts = all.filter((c) => clipAfter(p, c));
    const distance = (c: Clip) => Math.abs(clipEnd(c) - this.time.value);
    return cuts.sort((a, b) => distance(a) - distance(b))[0] ?? null;
  }

  /** Put a transition on `clipId`'s cut, or find a cut. Keeps the length of one already there. */
  setTransition(type: TransitionType, clipId?: Id): boolean {
    const clip = clipId ? this.project.value.clips[clipId] : this.cutForTransition();
    if (!clip || !clipAfter(this.project.value, clip)) {
      this.toast('Place two clips next to each other on a track to add a transition');
      return false;
    }
    const duration = ('transition' in clip && clip.transition?.duration) || DEFAULT_TRANSITION_DURATION;
    this.apply('Transition', (p) => cmd.updateClip(p, clip.id, { transition: { type, duration } } as never), [clip.id]);
    return true;
  }

  /** Apply a filter to the selected clips that can show one. */
  applyFilter(filter: ClipFilter) {
    const ids = this.selectedClips.filter((c) => 'transform' in c && !(c.type === 'media' && (c.audioOnly || this.project.value.assets[c.assetId]?.kind === 'audio'))).map((c) => c.id);
    if (!ids.length) {
      this.toast('Select a clip to apply a filter');
      return;
    }
    this.apply('Filter', (p) => ids.reduce((acc, id) => cmd.updateClip(acc, id, { filter } as never), p));
  }

  splitAtPlayhead() {
    const t = snapToFrame(this.time.value, this.project.value.settings.fps);
    const sel = this.selection.value;
    let newIds: Id[] = [];
    const changed = this.apply('Split', (p) => {
      const r = cmd.splitAt(p, t, sel.length ? sel : undefined);
      newIds = r.newIds;
      return r.project;
    });
    if (!changed) this.toast('Move the playhead over a clip to split it');
    else if (sel.length) this.select(newIds);
  }

  deleteSelection(ripple = false) {
    const gap = this.selectedGap.value;
    if (gap) {
      this.apply('Delete gap', (p) => cmd.closeGap(p, gap.trackId, gap.start));
      return;
    }
    const ids = this.selection.value;
    if (!ids.length) return;
    if (ids.every((id) => cmd.isClipLocked(this.project.value, this.project.value.clips[id]))) {
      this.toast('Unlock the track to delete this clip');
      return;
    }
    this.apply(ripple ? 'Ripple delete' : 'Delete', (p) => (ripple ? cmd.rippleDelete(p, ids) : cmd.deleteClips(p, ids)), []);
  }

  duplicateSelection() {
    const ids = this.selection.value;
    if (!ids.length) return;
    let newIds: Id[] = [];
    this.apply('Duplicate', (p) => {
      const r = cmd.duplicateClips(p, ids);
      newIds = r.newIds;
      return r.project;
    });
    this.select(newIds);
  }

  copySelection() {
    this.clipboard = this.selectedClips.map((c) => ({ ...c }));
    if (this.clipboard.length) this.toast(`Copied ${this.clipboard.length} clip${this.clipboard.length > 1 ? 's' : ''}`);
  }

  cutSelection() {
    this.copySelection();
    this.deleteSelection();
  }

  paste() {
    if (!this.clipboard.length) return;
    let newIds: Id[] = [];
    this.apply('Paste', (p) => {
      const r = cmd.pasteClips(p, this.clipboard, this.time.value);
      newIds = r.newIds;
      return r.project;
    });
    this.select(newIds);
  }

  setClipSpeed(clipId: Id, speed: number) {
    this.apply('Speed', (p) => cmd.setClipSpeed(p, clipId, speed));
  }

  /** Move a video clip's sound to its own clip on an audio track. */
  separateAudio(clipId: Id) {
    let newId: Id | null = null;
    this.apply('Separate audio', (p) => {
      const r = cmd.separateAudio(p, clipId);
      newId = r.newId;
      return r.project;
    });
    if (newId) this.select([newId]);
  }

  /** Set a volume or filter value at the playhead (keys it if animated). */
  setAnimated(clipId: Id, prop: KeyframeProp, value: number, label: string) {
    this.apply(label, (p) => cmd.setAnimatedValue(p, clipId, prop, value, this.time.value));
  }

  setCrop(clipId: Id, crop: Crop | undefined) {
    this.apply('Crop', (p) => cmd.setCrop(p, clipId, crop, this.time.value));
  }

  /** Add a marker at the playhead, or remove the one already there. */
  toggleMarker() {
    this.apply('Marker', (p) => cmd.toggleMarker(p, this.time.value, this.frameMs / 2));
  }

  addAdjustment(time = this.time.value): Id {
    const p = this.project.value;
    const clip = createAdjustmentClip(p, p.tracks[0].id, time);
    this.apply('Add adjustment layer', (proj) => cmd.insertClip(proj, clip, { trackId: proj.tracks[0].id, start: time }), [clip.id]);
    return clip.id;
  }

  /** Add a subtitle file's cues as text clips on a new track. */
  async importCaptions(file: File) {
    const cues = parseCaptions(await file.text());
    if (!cues.length) {
      this.toast(`No captions found in "${file.name}"`, 'error');
      return;
    }
    let ids: Id[] = [];
    this.apply('Import captions', (p) => {
      const r = cmd.addCaptions(p, cues);
      ids = r.ids;
      return r.project;
    }, []);
    this.toast(`Added ${ids.length} caption${ids.length === 1 ? '' : 's'}`);
  }

  /** Save the frame at the playhead as a PNG, at full project resolution. */
  async saveFrame() {
    try {
      const png = await exportFrame(this.project.value, (id) => this.media.getBlob(id), this.time.value);
      downloadBlob(png, `${this.project.value.name.replace(/[\\/:*?"<>|]+/g, '_') || 'frame'} frame.png`);
    } catch (e) {
      this.toast(`Could not save the frame: ${(e as Error).message || e}`, 'error');
    }
  }

  /**
   * Voiceover. The first click opens the microphone and counts down, so the first word is not lost to the
   * mic waking up. A second click cancels the countdown, or stops the recording a moment later so the
   * last word is not cut off. The result goes on an audio track where recording began.
   */
  async toggleRecording() {
    if (this.recorder) {
      if (this.recorder.media.state === 'recording') this.stopRecording(this.recorder);
      else this.cancelRecording(this.recorder);
      return;
    }
    if (this.recordCountdown.value != null) {
      this.recordCancelled = true;
      return;
    }
    this.pause();
    this.recordCancelled = false;
    this.recordCountdown.value = RECORD_COUNTDOWN;
    let stream: MediaStream;
    try {
      // The raw signal: the browser's noise suppression and gain control pump the level and clip word edges.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      this.recordCountdown.value = null;
      this.toast('Allow microphone access in your browser to record a voiceover', 'error');
      return;
    }
    for (let n = RECORD_COUNTDOWN; n > 0 && !this.recordCancelled; n--) {
      this.recordCountdown.value = n;
      await new Promise((r) => setTimeout(r, 1000));
    }
    this.recordCountdown.value = null;
    if (this.recordCancelled || this.disposed) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const media = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const session: RecordingSession = { media, stream, chunks: [], at: this.time.value };
    this.recorder = session;
    media.ondataavailable = (e) => session.chunks.push(e.data);
    media.onstop = () => void this.finishRecording(session);
    media.onstart = () => {
      session.at = this.time.value;
      this.recording.value = true;
      this.recordingSince.value = performance.now();
      // Without echo cancellation the speakers would be recorded too, so the project plays silently.
      this.audio.context();
      this.audio.setMasterVolume(0);
      this.play();
    };
    media.start(RECORD_TIMESLICE);
  }

  private stopRecording(session: RecordingSession) {
    if (session.stopping) return;
    session.stopping = true;
    this.pause();
    setTimeout(() => {
      if (session.media.state === 'recording') session.media.stop();
    }, RECORD_TAIL);
  }

  private cancelRecording(session: RecordingSession) {
    session.media.onstop = null;
    session.media.stop();
    for (const t of session.stream.getTracks()) t.stop();
    this.recorder = null;
    this.endRecordingState();
  }

  private endRecordingState() {
    this.recording.value = false;
    this.recordingSince.value = null;
    this.audio.setMasterVolume(1);
  }

  private async finishRecording(session: RecordingSession) {
    for (const t of session.stream.getTracks()) t.stop();
    this.recorder = null;
    this.pause();
    this.endRecordingState();
    const type = session.media.mimeType || 'audio/webm';
    const name = `Voiceover ${new Date().toLocaleTimeString().replace(/:/g, '.')}.${type.includes('mp4') ? 'm4a' : 'webm'}`;
    const [asset] = await this.importFiles([new File(session.chunks, name, { type: type.split(';')[0] })]);
    if (asset) this.addAssetToTimeline(asset.id, session.at);
  }

  /** Play a clip backwards. Makes a reversed copy of the file the first time, then reuses it. */
  async reverseClip(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    if (clip?.type !== 'media' || this.reversing.value) return;
    const source = this.project.value.assets[clip.assetId];
    if (!source || (source.kind !== 'video' && source.kind !== 'audio')) return;
    const existing = source.reverseOf ?? Object.values(this.project.value.assets).find((a) => a.reverseOf === source.id)?.id;
    if (existing) {
      this.apply('Reverse', (p) => cmd.reverseClip(p, clipId, existing));
      return;
    }
    const blob = await this.media.getBlob(source.id);
    if (!blob) return;
    this.reversing.value = { clipId, progress: 0 };
    try {
      const reversed = await this.proxyJobs.run({ kind: 'reverse', blob }, (progress) => (this.reversing.value = { clipId, progress }));
      if (!reversed) throw new Error('This browser cannot encode the reversed copy');
      const stem = source.name.replace(/\.[^.]+$/, '');
      const [asset] = await this.importFiles([new File([reversed], `${stem} (reversed).mp4`, { type: 'video/mp4' })]);
      if (!asset) return;
      this.apply('Reverse', (p) => cmd.reverseClip(cmd.addAsset(p, { ...p.assets[asset.id], reverseOf: source.id }), clipId, asset.id));
    } catch (e) {
      if (!this.disposed) this.toast(`Could not reverse the clip: ${(e as Error).message || e}`, 'error');
    } finally {
      this.reversing.value = null;
    }
  }

  /** Hold the frame at the playhead as a still inserted into the clip. */
  async freezeFrame(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    const time = this.time.value;
    if (clip?.type !== 'media' || time < clip.start || time >= clipEnd(clip)) {
      this.toast('Move the playhead over the clip to freeze a frame');
      return;
    }
    const blob = await this.media.getBlob(clip.assetId);
    if (!blob) return;
    const source = await VideoSource.create(blob, Infinity);
    let image: Blob;
    try {
      await source.seek(sourceTimeFor(clip, this.project.value.assets[clip.assetId], time));
      const canvas = new OffscreenCanvas(source.width, source.height);
      const frame = source.frameAt(sourceTimeFor(clip, this.project.value.assets[clip.assetId], time));
      if (!frame) return;
      canvas.getContext('2d')!.drawImage(frame, 0, 0);
      image = await canvas.convertToBlob({ type: 'image/png' });
    } finally {
      source.dispose();
    }
    const [asset] = await this.importFiles([new File([image], `${clip.name} (frame).png`, { type: 'image/png' })]);
    if (!asset) return;
    const p = this.project.value;
    const still = { ...createMediaClip(p, asset, clip.trackId, time), duration: FREEZE_DURATION, transform: resolveTransform(clip, time) };
    this.apply('Freeze frame', (proj) => cmd.insertStill(proj, clip.id, time, still), [still.id]);
  }

  /** Set transform values on a clip at the playhead (auto-keys animated props). */
  setTransform(clipId: Id, values: Partial<Transform>, label = 'Transform') {
    this.apply(label, (p) => cmd.setTransform(p, clipId, values, this.time.value));
  }

  /** Nudge the selected clips visible at the playhead by project pixels. */
  nudgeSelection(dx: number, dy: number) {
    const sel = new Set(this.selection.value);
    const nodes = buildScene(this.project.value, this.time.value).filter((n) => sel.has(n.clip.id));
    if (!nodes.length) return;
    this.apply('Nudge', (p) => nodes.reduce((acc, n) => cmd.setTransform(acc, n.clip.id, { x: (n.base ?? n.transform).x + dx, y: (n.base ?? n.transform).y + dy }, this.time.value), p));
  }

  toggleKeyframe(clipId: Id, prop: KeyframeProp) {
    this.apply('Keyframe', (p) => cmd.toggleKeyframe(p, clipId, prop, this.time.value));
  }

  updateClip(clipId: Id, patch: Record<string, unknown>, label = 'Edit clip') {
    this.apply(label, (p) => cmd.updateClip(p, clipId, patch as never));
  }

  updateClipField(clipId: Id, field: string, patch: Record<string, unknown>, label = 'Edit clip') {
    this.apply(label, (p) => cmd.updateClipField(p, clipId, field, patch));
  }

  /** Jump the playhead to the previous/next clip edge. */
  jumpToEdge(dir: -1 | 1) {
    const t = this.time.value;
    const edges = new Set<number>([0, ...(this.project.value.markers ?? []).map((m) => m.time)]);
    for (const c of Object.values(this.project.value.clips)) {
      edges.add(c.start);
      edges.add(clipEnd(c));
    }
    const sorted = [...edges].sort((a, b) => a - b);
    const target = dir > 0 ? sorted.find((e) => e > t + 0.5) : [...sorted].reverse().find((e) => e < t - 0.5);
    if (target != null) this.seek(target);
  }

  // ==========================================================================
  // Misc
  // ==========================================================================

  toast(text: string, kind: 'info' | 'error' = 'info') {
    this.notice.value = { id: Date.now() + Math.random(), text, kind };
  }

  async dispose() {
    this.pause();
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.previewJobs.dispose();
    this.proxyJobs.dispose();
    await this.save();
    this.disposed = true;
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.media.dispose();
    this.audio.dispose();
    for (const p of Object.values(this.previews.value)) {
      if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
      if (p.filmstrip) URL.revokeObjectURL(p.filmstrip.url);
    }
  }
}
