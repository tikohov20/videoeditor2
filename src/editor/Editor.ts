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
import type { Asset, Clip, ClipFilter, ClipLoop, Crop, KeyframeProp, TranscriptWord, Id, Project, TextStyle, TimeMs, Transform, TransitionType } from '../core/types';
import { ANIMATABLE_PROPS } from '../core/types';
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
  clipSpeed,
  clipsOnTrack,
  projectDuration,
  type ShapePreset,
} from '../core/project';
import { buildAudioPlan, buildScene, sourceTimeFor } from '../core/scene';
import { detectBeats, duckingKeyframes, findActiveRanges, findQuietRanges, type TimeRange } from '../core/audioAnalysis';
import { DEFAULT_ZOOM, clamp, clampZoom, frameDuration, gapAt, snapToFrame } from '../core/timeline';
import { PROJECT_THUMB_EVENT, ProjectRepository, derivedKeys } from '../storage/projectRepository';
import { MediaManager } from '../engine/media/mediaManager';
import { AudioPreview } from '../engine/audio/audioPreview';
import { ImportError, PEAKS_PER_SECOND, probeFile, remakeThumbnail, type Filmstrip } from '../engine/media/importer';
import { describeError } from '../engine/media/codecs';
import { Capture, CaptureError, openCaptureStream, type CaptureKind } from '../engine/media/capture';
import { MediaJobs } from '../engine/media/mediaJobs';
import { needsProxy } from '../engine/media/mediaTasks';
import { VideoSource } from '../engine/media/sources';
import { resolveTransform } from '../core/keyframes';
import { parseCaptions, type CaptionCue } from '../core/captions';
import { CAPTION_STYLES, fillerRanges, wordsToCues } from '../core/transcript';
import { AiCancelled, AiJobs, type AiProgress } from '../engine/ai/aiJobs';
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
}

interface Transaction {
  label: string;
  before: Project;
  selection: Id[];
}

const AUTOSAVE_DELAY = 600;
/** After a failed save, try again after this long, doubling up to a minute. */
const SAVE_RETRY_MS = 3000;
const THUMB_INTERVAL = 4000;
/** How far ahead of a cut the next clip starts decoding. */
const PREROLL_MS = 800;
const PREROLL_CHECK_MS = 200;
const IDLE_CHECK_MS = 5000;
const FREEZE_DURATION: TimeMs = 3000;
/** Longest wait for the audio device to wake before playing anyway. */
const AUDIO_WAKE_MS = 1000;
/** Frame rates a project can match an imported video to (29.97 counts as 30, and so on). */
const STANDARD_FRAME_RATES = [24, 25, 30, 50, 60];
const RECORD_COUNTDOWN = 3;
/** Keeps recording this long after the stop click, so the last word is not cut off. */
const RECORD_TAIL = 300;

interface RecordingSession {
  capture: Capture;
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
  /** A recording is running. */
  readonly recording = shallowRef(false);
  /** What is being recorded. */
  readonly recordingKind = shallowRef<CaptureKind | null>(null);
  /** Seconds left before a recording starts; null when not counting down. */
  readonly recordCountdown = shallowRef<number | null>(null);
  /** `performance.now()` when the recording started. */
  readonly recordingSince = shallowRef<number | null>(null);
  /** Moving a clip inserts it between others, and deleting closes the gap. */
  readonly rippleMode = shallowRef(false);
  /** Clip whose edges the preview handles crop instead of resize. */
  readonly cropping = shallowRef<Id | null>(null);
  /** Pauses found in a clip's sound, waiting for the user to accept them (source ms). */
  readonly silenceProposal = shallowRef<{ clipId: Id; ranges: TimeRange[] } | null>(null);
  /** Background removal in progress. */
  readonly matteJob = shallowRef<{ clipId: Id; stage: AiProgress['stage']; fraction: number } | null>(null);
  /** Auto-captions in progress. */
  readonly captionJob = shallowRef<{ stage: AiProgress['stage'] | 'start'; fraction: number; clipName: string } | null>(null);
  /** Clip whose sound is being cleaned, with progress 0..1. */
  readonly denoising = shallowRef<{ clipId: Id; progress: number } | null>(null);
  /** Clip being reversed, with progress 0..1. */
  readonly reversing = shallowRef<{ clipId: Id; progress: number } | null>(null);
  readonly saveStatus = shallowRef<SaveStatus>('saved');
  readonly imports = shallowRef<ImportJob[]>([]);
  readonly previews = shallowRef<Record<Id, AssetPreview>>({});
  /**
   * 0..1 per asset while a low-resolution preview copy is being made. Apart from `previews`, which the timeline
   * reads, and moved in whole percents: the encoder reports every frame.
   */
  readonly proxyProgress = shallowRef<Record<Id, number>>({});
  readonly canUndo = shallowRef(false);
  readonly canRedo = shallowRef(false);
  /** Bumped when media finished loading/decoding (viewer re-renders). */
  readonly mediaVersion = shallowRef(0);
  /** Asset currently being dragged from the media panel (for the timeline drop ghost). */
  readonly draggedAsset = shallowRef<Id | null>(null);
  /** Bumped on every history change so undo/redo labels stay reactive. */
  private readonly historyVersion = shallowRef(0);
  /** Transient message shown to the user (toast). */
  readonly notice = shallowRef<{ id: number; text: string; kind: 'info' | 'warning' | 'error' } | null>(null);
  /** Why an asset's sound cannot play, per asset. */
  readonly audioProblems = shallowRef<Record<Id, string>>({});
  /** Why sound cannot play at all, such as a blocked audio device. */
  readonly soundBlocked = shallowRef<string | null>(null);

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
  /** Failed saves in a row: the first one is reported, and retries back off. */
  private saveFailures = 0;
  private lastThumbAt = 0;
    /** Saved since the projects list's picture was last made. */
  private thumbStale = false;
  private thumbPromise: Promise<void> | null = null;
  private clipboard: Clip[] = [];
  private raf = 0;
  private clock: { ctxStart: number; perfStart: number; from: TimeMs; ctx: AudioContext | null } | null = null;
  private lastSlow = 0;
  private disposed = false;
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private lastPreroll = 0;
  /** Changes on every play and pause, so a play still waiting for the audio device can tell it was cancelled. */
  private playToken = 0;
  private recorder: RecordingSession | null = null;
  private recordCancelled = false;
  /** Separate workers, so a long preview copy never holds up thumbnails and waveforms. */
  private previewJobs = new MediaJobs();
  private ai = new AiJobs();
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
    // Each problem is said once, and stays visible in the clip's Audio section.
    this.audio.onProblem = (assetId, reason) => {
      if (this.audioProblems.value[assetId] === reason) return;
      this.audioProblems.value = { ...this.audioProblems.value, [assetId]: reason };
      const name = this.project.value.assets[assetId]?.name ?? 'A clip';
      this.toast(`The sound of "${name}" can't play. ${reason}`, 'warning');
    };
    void this.loadPreviews();
    if (typeof window !== 'undefined') this.idleTimer = setInterval(() => this.releaseIdleDecoders(), IDLE_CHECK_MS);
  }

  private releaseIdleDecoders() {
    const t = this.time.value;
    const nodes = [...buildScene(this.project.value, t), ...buildScene(this.project.value, t + PREROLL_MS)];
    const assets = new Set(nodes.flatMap((n) => [n.asset?.id, n.matte?.asset?.id]).filter((id): id is Id => !!id));
    this.media.releaseIdle(undefined, new Set(nodes.map((n) => n.clip.id)), assets);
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
    if (prev.clips !== p.clips || prev.tracks !== p.tracks) {
      this.selectedGap.value = null;
      this.silenceProposal.value = null;
    }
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
    // A closed editor must never write: the project may be open again in a new one by now.
    if (this.disposed) return;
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
    // One save at a time: callers that arrive during one wait for it, then only one of them saves again.
    while (this.savePromise) await this.savePromise;
    if (this.saveStatus.value === 'saved' || this.disposed) return;
    const p = { ...this.project.value, updatedAt: Date.now() };
    this.saveStatus.value = 'saving';
    this.savePromise = (async () => {
      try {
        await this.repo.saveProject(p);
        this.saveFailures = 0;
        // Only mark saved if nothing changed while saving.
        if (this.saveStatus.value === 'saving') this.saveStatus.value = 'saved';
        this.thumbStale = true;
        if (Date.now() - this.lastThumbAt > THUMB_INTERVAL) void this.saveProjectThumbnail();
      } catch (e) {
        console.error('[Editor] save failed', e);
        this.saveStatus.value = 'error';
        if (this.saveFailures++ === 0) this.toast(`Could not save the project. ${describeError(e)} Your changes are kept here and saving will be retried.`, 'error');
        // Keep trying in the background: storage may be freed, or the problem may pass.
        if (!this.disposed && !this.saveTimer) {
          const wait = Math.min(60_000, SAVE_RETRY_MS * 2 ** (this.saveFailures - 1));
          this.saveTimer = setTimeout(() => void this.save(), wait);
        }
      } finally {
        this.savePromise = null;
      }
    })();
    await this.savePromise;
  }

  /** Render a small poster frame for the projects list. One at a time. */
  saveProjectThumbnail(): Promise<void> {
    this.thumbPromise ??= this.renderProjectThumbnail().finally(() => (this.thumbPromise = null));
    return this.thumbPromise;
  }

  private async renderProjectThumbnail() {
    if (typeof OffscreenCanvas === 'undefined') return;
    try {
      const p = this.project.value;
      const dur = projectDuration(p);
      // An empty project has nothing to show, and doesn't hold back the picture once something is added.
      if (!dur) return;
      this.lastThumbAt = Date.now();
      this.thumbStale = false;
      // Where the user left the playhead; at the very start, a little way in, once titles have usually animated in.
      const t = this.time.value > 0 ? Math.min(dur - 1, this.time.value) : Math.min(dur / 2, 2500);
      const nodes = buildScene(p, t);
      await this.media.prepare(nodes);
      const scale = 320 / Math.max(p.settings.width, p.settings.height);
      const c = new OffscreenCanvas(Math.round(p.settings.width * scale), Math.round(p.settings.height * scale));
      renderScene(c.getContext('2d')!, p.settings, nodes, (n) => this.media.frameFor(n), { scale });
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
      await this.repo.putDerived(p.id, derivedKeys.projectThumb(p.id), blob);
      // The projects list may already be showing (this runs as the editor closes): it picks the new one up.
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PROJECT_THUMB_EVENT, { detail: p.id }));
    } catch (e) {
      this.thumbStale = true;
      console.warn('[Editor] thumbnail failed', e);
    }
  }

  // ==========================================================================
  // Selection & view
  // ==========================================================================

  select(ids: Id[]) {
    this.selectedGap.value = null;
    if (this.cropping.value && !ids.includes(this.cropping.value)) this.cropping.value = null;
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
    this.playing.value = true;
    const token = ++this.playToken;
    // A sleeping audio device (Bluetooth especially) can take a moment to wake. Starting the clock before it
    // runs would schedule the opening sound in the past, where it is silently skipped.
    if (!ctx) this.reportSound('This browser cannot play sound (Web Audio is not available).');
    if (ctx && ctx.state !== 'running') {
      const wake = Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, AUDIO_WAKE_MS))]).catch(() => {});
      void wake.then(() => {
        if (!this.playing.value || token !== this.playToken) return;
        if (ctx.state !== 'running') {
          this.reportSound(
            ctx.state === 'suspended'
              ? 'The browser has not allowed sound to start. Click play again, and check the site is not muted in the browser.'
              : 'The audio device is not available. Check that speakers or headphones are connected, then press play again.',
          );
        } else this.soundBlocked.value = null;
        this.startClock(ctx);
      });
      return;
    }
    this.soundBlocked.value = null;
    this.startClock(ctx);
  }

  private reportSound(reason: string) {
    if (this.soundBlocked.value === reason) return;
    this.soundBlocked.value = reason;
    this.toast(`No sound: ${reason}`, 'warning');
  }

  private startClock(ctx: AudioContext | null) {
    const ctxStart = ctx ? ctx.currentTime + 0.06 : 0;
    this.clock = { ctx, ctxStart, perfStart: performance.now() + 60, from: this.time.value };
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
    this.playToken++;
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
          const { asset, thumbnail, warning } = await probeFile(file);
          const projectId = this.project.value.id;
          if (this.disposed) return;
          await this.repo.putMedia(projectId, asset.id, file);
          // Left the project meanwhile: the file is no use to anyone now.
          if (this.disposed) return void this.repo.deleteMedia(asset.id).catch(() => {});
          // Read media back from storage from now on. A picked File stops being readable when the file on
          // disk changes or moves, or when a cloud drive evicts it, which silences playback mid-session.
          const stored = (await this.repo.getMedia(asset.id)) ?? file;
          if (this.disposed) return void this.repo.deleteMedia(asset.id).catch(() => {});
          this.media.addBlob(asset.id, stored);
          if (thumbnail) {
            this.setPreview(asset.id, { thumbUrl: URL.createObjectURL(thumbnail) });
            // Only a cache: when it can't be stored (say storage is nearly full) the import still goes ahead.
            await this.repo.putDerived(projectId, derivedKeys.assetThumb(asset.id), thumbnail).catch((e) => console.warn('[Editor] thumbnail not stored', e));
          }
          this.apply(`Import ${asset.name}`, (p) => cmd.addAsset(p, asset));
          out.push(asset);
          if (warning) this.toast(warning, 'warning');
          this.matchFrameRate(asset);
          this.imports.value = this.imports.value.filter((j) => j.id !== job.id);
          void this.generateTimelinePreviews(asset, stored);
          void this.generateProxy(asset, stored);
        } catch (e) {
          const msg = e instanceof ImportError ? e.message : `Could not import "${file.name}": ${describeError(e)}`;
          this.imports.value = this.imports.value.map((j) => (j.id === job.id ? { ...j, status: 'error', error: msg } : j));
          this.toast(msg, 'error');
          setTimeout(() => (this.imports.value = this.imports.value.filter((j) => j.id !== job.id)), 6000);
        }
      }),
    );
    return out;
  }

  /** The first video of an empty project sets its frame rate, so its motion stays smooth. */
  private matchFrameRate(asset: Asset) {
    const p = this.project.value;
    if (asset.kind !== 'video' || !asset.frameRate || Object.keys(p.clips).length) return;
    if (Object.values(p.assets).some((a) => a.id !== asset.id && a.kind === 'video')) return;
    const fps = STANDARD_FRAME_RATES.find((f) => Math.abs(f - asset.frameRate!) / f < 0.03);
    if (!fps || fps === p.settings.fps) return;
    this.apply('Frame rate', (proj) => cmd.updateSettings(proj, { fps }));
    this.toast(`Project frame rate set to ${fps} fps, to match "${asset.name}"`);
  }

  private setProxyProgress(assetId: Id, fraction: number | undefined) {
    const current = this.proxyProgress.value[assetId];
    if (fraction != null && current != null && Math.round(fraction * 100) === Math.round(current * 100)) return;
    const next = { ...this.proxyProgress.value };
    if (fraction == null) delete next[assetId];
    else next[assetId] = fraction;
    this.proxyProgress.value = next;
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
    this.setProxyProgress(asset.id, 0);
    try {
      const proxy = await this.proxyJobs.run({ kind: 'proxy', blob }, (fraction) => this.setProxyProgress(asset.id, fraction));
      if (proxy && !this.disposed) {
        await this.repo.putDerived(pid, derivedKeys.proxy(asset.id), proxy);
        this.media.setProxy(asset.id, proxy);
      }
    } catch (e) {
      if (!this.disposed) console.warn('[Editor] preview copy failed', e);
    }
    if (!this.disposed) this.setProxyProgress(asset.id, undefined);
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
        const noThumb = !thumb && a.kind !== 'audio';
        if (missing || noThumb || (needsProxy(a) && !proxy)) {
          const blob = await this.media.getBlob(a.id);
          if (blob && noThumb) void this.remakeThumbnail(a, blob);
          if (blob && missing) void this.generateTimelinePreviews(a, blob);
          if (blob && needsProxy(a) && !proxy) void this.generateProxy(a, blob);
        }
      }),
    );
    // A restored backup has no poster frame for the projects list yet: make one without waiting for an edit.
    const p = this.project.value;
    if (!this.disposed && !(await this.repo.getDerived(derivedKeys.projectThumb(p.id)).catch(() => null))) void this.saveProjectThumbnail();
  }

  /** Thumbnails are a cache that backups leave out: make a missing one again from the stored file. */
  private async remakeThumbnail(asset: Asset, blob: Blob) {
    const pid = this.project.value.id;
    try {
      const thumb = await remakeThumbnail(blob, asset);
      if (!thumb || this.disposed) return;
      this.setPreview(asset.id, { thumbUrl: URL.createObjectURL(thumb) });
      await this.repo.putDerived(pid, derivedKeys.assetThumb(asset.id), thumb);
    } catch (e) {
      console.warn('[Editor] thumbnail could not be made again', e);
    }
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
    // A template's placeholder takes the media: when selected, or when it is dropped onto one.
    const selected = this.selectedClips.length === 1 ? this.selectedClips[0] : null;
    const target = selected?.type === 'solid' && selected.placeholder ? selected : trackId ? clipsOnTrack(p, trackId).find((c) => c.type === 'solid' && c.placeholder && time >= c.start && time < clipEnd(c)) : undefined;
    if (target && asset.kind !== 'audio') {
      const before = new Set(Object.keys(p.clips));
      this.apply('Fill placeholder', (proj) => cmd.fillPlaceholder(proj, target.id, asset));
      const added = Object.keys(this.project.value.clips).find((id) => !before.has(id)) ?? null;
      if (added) this.select([added]);
      return added;
    }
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

  addSticker(emoji: string, time = this.time.value, loop?: ClipLoop): Id {
    const p = this.project.value;
    const clip = { ...createStickerClip(p, p.tracks[0].id, time, emoji), loop };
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

  /** Cut every clip under the playhead, on all unlocked tracks, whatever is selected. */
  splitAllAtPlayhead() {
    const t = snapToFrame(this.time.value, this.project.value.settings.fps);
    if (!this.apply('Split all tracks', (p) => cmd.splitAt(p, t).project)) this.toast('Move the playhead over a clip to split it');
  }

  /** Select every clip from the playhead on, to move the rest of the edit along together. */
  selectFromPlayhead() {
    const t = this.time.value;
    this.select(Object.values(this.project.value.clips).filter((c) => c.start >= t - 0.5).map((c) => c.id));
  }

  /** Move the selected clips in time by whole frames. Nothing moves when another clip is in the way. */
  nudgeInTime(frames: number) {
    const ids = this.selection.value;
    if (!ids.length) return;
    this.apply('Move clips', (p) => cmd.moveClipsBy(p, ids, (frames * 1000) / p.settings.fps));
  }

  deleteSelection(ripple = this.rippleMode.value) {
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

  /** Words in an asset's sound: from the project if already worked out, otherwise from the model. */
  private async transcriptFor(asset: Asset, model: string, language: string | null, onProgress: (p: AiProgress) => void): Promise<TranscriptWord[]> {
    const saved = this.project.value.transcripts?.[asset.id];
    if (saved && saved.model === model && saved.language === language) return saved.words;
    const blob = await this.media.getBlob(asset.id);
    if (!blob) return [];
    const words = await this.ai.transcribe(blob, model, language, onProgress);
    const project = this.project.value;
    this.setProject({ ...project, transcripts: { ...project.transcripts, [asset.id]: { model, language, words } } });
    return words;
  }

  /** Captions for the selected clip's speech, or all speech on the timeline. Returns whether any were added. */
  async autoCaption(options: { model: string; language: string | null; style: string; wordByWord: boolean }): Promise<boolean> {
    if (this.captionJob.value || this.matteJob.value) return false;
    const plan = buildAudioPlan(this.project.value, 0);
    const selected = new Set(this.selection.value);
    const nodes = plan.some((n) => selected.has(n.clip.id)) ? plan.filter((n) => selected.has(n.clip.id)) : plan;
    if (!nodes.length) {
      this.toast('Add a clip with sound first');
      return false;
    }
    const cues: CaptionCue[] = [];
    try {
      for (const node of nodes) {
        this.captionJob.value = { stage: 'start', fraction: 0, clipName: node.clip.name };
        const words = await this.transcriptFor(node.asset, options.model, options.language, (p) => {
          this.captionJob.value = { stage: p.stage, fraction: p.fraction, clipName: node.clip.name };
        });
        const { clip, speed } = node;
        const from = clip.sourceStart;
        const to = from + clip.duration * speed;
        const onTimeline = words
          .filter((w) => w.start >= from && w.start < to)
          .map((w) => ({ text: w.text, start: clip.start + (w.start - from) / speed, end: clip.start + (Math.min(w.end, to) - from) / speed }));
        cues.push(...wordsToCues(onTimeline));
      }
    } catch (e) {
      if (!(e instanceof AiCancelled) && !this.disposed) this.toast(`Could not create captions: ${(e as Error).message || e}`, 'error');
      return false;
    } finally {
      this.captionJob.value = null;
    }
    if (!cues.length) {
      this.toast('No speech was found');
      return false;
    }
    cues.sort((a, b) => a.start - b.start);
    const style = CAPTION_STYLES.find((s) => s.id === options.style)?.style;
    let count = 0;
    this.apply('Auto-captions', (p) => {
      const r = cmd.addCaptions(p, cues, { style, wordByWord: options.wordByWord });
      count = r.ids.length;
      return r.project;
    }, []);
    this.toast(`Added ${count} caption${count === 1 ? '' : 's'}`);
    return true;
  }

  cancelCaptions() {
    this.ai.cancel();
  }

  /** Cut the subject out of a clip. The cut-out is worked out once per file, then reused. */
  async removeBackground(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    if (clip?.type !== 'media' || this.matteJob.value || this.captionJob.value) return;
    const source = this.project.value.assets[clip.assetId];
    if (!source || source.kind === 'audio') return;
    const use = (matte: Id) => this.apply('Remove background', (p) => cmd.updateClip(p, clipId, { matte } as never));
    const existing = Object.values(this.project.value.assets).find((a) => a.matteOf === source.id);
    if (existing) {
      use(existing.id);
      return;
    }
    const blob = await this.media.getBlob(source.id);
    if (!blob) return;
    this.matteJob.value = { clipId, stage: 'download', fraction: 0 };
    try {
      const isVideo = source.kind === 'video';
      const matte = await this.ai.matte(blob, isVideo, (p) => (this.matteJob.value = { clipId, stage: p.stage, fraction: p.fraction }));
      if (!matte) throw new Error('This file has no picture the browser can read');
      const stem = source.name.replace(/\.[^.]+$/, '');
      const name = `${stem} (cut-out).${isVideo ? 'mp4' : 'png'}`;
      const [asset] = await this.importFiles([new File([matte], name, { type: matte.type })]);
      if (!asset) return;
      this.apply('Remove background', (p) => cmd.updateClip(cmd.addAsset(p, { ...p.assets[asset.id], matteOf: source.id }), clipId, { matte: asset.id } as never));
    } catch (e) {
      if (!(e instanceof AiCancelled) && !this.disposed) this.toast(`Could not remove the background: ${(e as Error).message || e}`, 'error');
    } finally {
      this.matteJob.value = null;
    }
  }

  cancelMatte() {
    this.ai.cancel();
  }

  /** Whether a clip's file has been transcribed, so its filler words can be looked for. */
  hasTranscript(clip: Clip) {
    return clip.type === 'media' && !!this.project.value.transcripts?.[clip.assetId];
  }

  /** Propose the filler sounds in a clip for removal, using its transcript. Nothing changes until accepted. */
  findFillers(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    const words = clip?.type === 'media' ? this.project.value.transcripts?.[clip.assetId]?.words : undefined;
    if (clip?.type !== 'media' || !words) {
      this.toast('Create auto-captions for this clip first');
      return;
    }
    const to = clip.sourceStart + clip.duration * clipSpeed(clip);
    const ranges = fillerRanges(words).filter((r) => r.start >= clip.sourceStart && r.end <= to);
    this.silenceProposal.value = { clipId, ranges };
  }

  private peaksFor(clip: Clip): Float32Array | null {
    if (clip.type !== 'media') return null;
    const peaks = this.previews.value[clip.assetId]?.peaks;
    if (!peaks) this.toast('The waveform is still being prepared. Try again in a moment.');
    return peaks ?? null;
  }

  /** Propose the pauses in a clip's sound. Nothing changes until `applySilenceRemoval`. */
  findSilences(clipId: Id, threshold?: number) {
    const clip = this.project.value.clips[clipId];
    const peaks = clip && this.peaksFor(clip);
    if (clip?.type !== 'media' || !peaks) return;
    const speed = clipSpeed(clip);
    const from = clip.sourceStart;
    const to = from + clip.duration * speed;
    const ranges = findQuietRanges(peaks, { rate: PEAKS_PER_SECOND, threshold })
      .map((r) => ({ start: Math.max(from, r.start), end: Math.min(to, r.end) }))
      .filter((r) => r.end - r.start >= 100);
    this.silenceProposal.value = { clipId, ranges };
  }

  applySilenceRemoval() {
    const proposal = this.silenceProposal.value;
    if (!proposal) return;
    let ids: Id[] = [];
    this.apply('Remove pauses', (p) => {
      const r = cmd.removeSourceRanges(p, proposal.clipId, proposal.ranges);
      ids = r.ids;
      return r.project;
    });
    this.silenceProposal.value = null;
    if (ids.length) this.select(ids);
  }

  cancelSilenceProposal() {
    this.silenceProposal.value = null;
  }

  /** Ranges (timeline ms) in which clips other than `clipId` have sound. */
  private otherSoundRanges(clipId: Id): TimeRange[] {
    const ranges: TimeRange[] = [];
    for (const node of buildAudioPlan(this.project.value, 0)) {
      if (node.clip.id === clipId) continue;
      const peaks = this.previews.value[node.asset.id]?.peaks;
      if (!peaks) continue;
      const speed = node.speed;
      for (const r of findActiveRanges(peaks, PEAKS_PER_SECOND)) {
        const start = node.clip.start + (r.start - node.clip.sourceStart) / speed;
        const end = node.clip.start + (r.end - node.clip.sourceStart) / speed;
        if (end > node.timelineStart && start < node.timelineEnd) ranges.push({ start: Math.max(start, node.timelineStart), end: Math.min(end, node.timelineEnd) });
      }
    }
    return ranges;
  }

  /** Turn a clip down wherever another clip has sound, with volume keyframes that stay editable. */
  duckClip(clipId: Id, amount = 0.25) {
    const clip = this.project.value.clips[clipId];
    if (clip?.type !== 'media') return;
    const local = this.otherSoundRanges(clipId).map((r) => ({ start: r.start - clip.start, end: r.end - clip.start }));
    const frames = duckingKeyframes(local, clip.duration, clip.volume, clip.volume * amount);
    if (!frames.length) {
      this.toast('No other sound plays during this clip');
      return;
    }
    this.apply('Lower under other sound', (p) => cmd.updateClip(p, clipId, { keyframes: { ...clip.keyframes, volume: frames } } as never));
  }

  /** Add a timeline marker on each beat of a clip. */
  markBeats(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    const peaks = clip && this.peaksFor(clip);
    if (clip?.type !== 'media' || !peaks) return;
    const beats = detectBeats(peaks, PEAKS_PER_SECOND);
    if (!beats) {
      this.toast('No steady beat found in this clip');
      return;
    }
    const speed = clipSpeed(clip);
    const times = beats.times.map((t) => clip.start + (t - clip.sourceStart) / speed).filter((t) => t >= clip.start && t < clipEnd(clip));
    this.apply('Add beat markers', (p) => cmd.addMarkers(p, times, this.frameMs));
    this.toast(`Added markers at about ${beats.bpm} BPM`);
  }

  /** Clean up a clip's sound. Makes the cleaned copy once, then reuses it. */
  async reduceNoise(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    if (clip?.type !== 'media' || this.denoising.value) return;
    const source = this.project.value.assets[clip.assetId];
    if (!source) return;
    const existing = Object.values(this.project.value.assets).find((a) => a.denoiseOf === source.id);
    const use = (assetId: Id) => {
      let id: Id | null = null;
      this.apply('Reduce noise', (p) => {
        const r = cmd.useCleanAudio(p, clipId, assetId);
        id = r.id;
        return r.project;
      });
      if (id) this.select([id]);
    };
    if (existing) {
      use(existing.id);
      return;
    }
    const blob = await this.media.getBlob(source.id);
    if (!blob) return;
    this.denoising.value = { clipId, progress: 0 };
    try {
      const clean = await this.proxyJobs.run({ kind: 'denoise', blob }, (progress) => (this.denoising.value = { clipId, progress }));
      if (!clean) throw new Error('This file has no sound the browser can read');
      const stem = source.name.replace(/\.[^.]+$/, '');
      const [asset] = await this.importFiles([new File([clean], `${stem} (clean).m4a`, { type: 'audio/mp4' })]);
      if (!asset) return;
      this.apply('Reduce noise', (p) => cmd.addAsset(p, { ...p.assets[asset.id], denoiseOf: source.id }));
      use(asset.id);
    } catch (e) {
      if (!this.disposed) this.toast(`Could not reduce noise: ${(e as Error).message || e}`, 'error');
    } finally {
      this.denoising.value = null;
    }
  }

  /** Back to a clip's original sound, for an audio clip using a cleaned copy. */
  restoreNoise(clipId: Id) {
    const clip = this.project.value.clips[clipId];
    const original = clip?.type === 'media' ? this.project.value.assets[clip.assetId]?.denoiseOf : undefined;
    if (original && this.project.value.assets[original]?.kind === 'audio') {
      this.apply('Restore sound', (p) => cmd.updateClip(p, clipId, { assetId: original } as never));
    } else this.toast('Undo, or delete this clip and turn the video back up, to use the original sound');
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
   * Record into the project: a voiceover from the microphone, the camera, or the screen. Voiceovers count
   * down first, so the first word is not lost to the microphone waking up, and play the project silently
   * meanwhile; without echo cancellation the speakers would be recorded too. A second click cancels the
   * countdown, or stops a moment later so the last word is not cut off. The recording lands on the
   * timeline where it began.
   */
  async toggleRecording(kind: CaptureKind = 'voice') {
    if (this.recorder) {
      this.stopRecording(this.recorder);
      return;
    }
    if (this.recordCountdown.value != null) {
      this.recordCancelled = true;
      return;
    }
    this.pause();
    this.recordCancelled = false;
    const countdown = kind === 'voice';
    if (countdown) this.recordCountdown.value = RECORD_COUNTDOWN;
    let stream: MediaStream;
    try {
      stream = await openCaptureStream(kind);
    } catch (e) {
      this.recordCountdown.value = null;
      this.toast(e instanceof CaptureError ? e.message : describeError(e), 'error');
      return;
    }
    for (let n = RECORD_COUNTDOWN; countdown && n > 0 && !this.recordCancelled; n--) {
      this.recordCountdown.value = n;
      await new Promise((r) => setTimeout(r, 1000));
    }
    this.recordCountdown.value = null;
    if (this.recordCancelled || this.disposed) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    let capture: Capture;
    try {
      capture = await Capture.start(kind, stream);
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      this.toast(e instanceof CaptureError ? e.message : `Could not start recording. ${describeError(e)}`, 'error');
      return;
    }
    const session: RecordingSession = { capture, at: this.time.value };
    this.recorder = session;
    this.recordingKind.value = kind;
    this.recording.value = true;
    this.recordingSince.value = performance.now();
    capture.onEnded(() => this.stopRecording(session));
    capture.failed.catch((e) => {
      if (this.recorder !== session) return;
      this.recorder = null;
      this.endRecordingState();
      capture.cancel();
      this.toast((e as Error).message, 'error');
    });
    if (kind === 'voice') {
      this.audio.context();
      this.audio.setMasterVolume(0);
      this.play();
    }
  }

  private stopRecording(session: RecordingSession) {
    if (session.stopping || this.recorder !== session) return;
    session.stopping = true;
    this.pause();
    setTimeout(() => void this.finishRecording(session), session.capture.kind === 'voice' ? RECORD_TAIL : 0);
  }

  private endRecordingState() {
    this.recording.value = false;
    this.recordingSince.value = null;
    this.recordingKind.value = null;
    this.audio.setMasterVolume(1);
  }

  private async finishRecording(session: RecordingSession) {
    this.recorder = null;
    this.pause();
    this.endRecordingState();
    const label = { voice: 'Voiceover', camera: 'Camera', screen: 'Screen recording' }[session.capture.kind];
    let file: File;
    try {
      file = await session.capture.stop(`${label} ${new Date().toLocaleTimeString().replace(/:/g, '.')}`);
    } catch (e) {
      this.toast(`The recording could not be saved. ${describeError(e)}`, 'error');
      return;
    }
    const [asset] = await this.importFiles([file]);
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

  /** Key several values at once at the playhead, or remove them all when all are keyed there. */
  toggleKeyframes(clipId: Id, props: readonly KeyframeProp[]) {
    this.apply('Keyframe', (p) => cmd.toggleKeyframes(p, clipId, props, this.time.value));
  }

  /** Key the whole transform of each selected clip under the playhead (Shift+K). */
  keyframeSelection() {
    const t = this.time.value;
    const ids = this.selectedClips.filter((c) => 'transform' in c && t >= c.start && t <= c.start + c.duration).map((c) => c.id);
    if (!ids.length) {
      this.toast('Select a clip under the playhead to keyframe it');
      return;
    }
    this.apply('Keyframe', (p) => ids.reduce((acc, id) => cmd.toggleKeyframes(acc, id, ANIMATABLE_PROPS, t), p));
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

  toast(text: string, kind: 'info' | 'warning' | 'error' = 'info') {
    this.notice.value = { id: Date.now() + Math.random(), text, kind };
  }

  async dispose() {
    // A recording in progress is kept: it goes into the project before it closes.
    if (this.recorder) await this.finishRecording(this.recorder).catch(() => {});
    this.recordCancelled = true;
    this.pause();
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.ai.cancel();
    this.previewJobs.dispose();
    this.proxyJobs.dispose();
    await this.save();
    // The projects list shows the project as it was left, even when it was edited for only a moment.
    await this.thumbPromise;
    if (this.thumbStale) await this.saveProjectThumbnail();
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
