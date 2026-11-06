/**
 * Audio playback for the preview.
 *
 * Audio is decoded progressively with mediabunny and scheduled on an AudioContext a little
 * ahead of time. The AudioContext clock is also the master clock for playback (see Player),
 * so picture follows sound and they cannot drift.
 */
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildAudioPlan, type AudioNode } from '../../core/scene';
import { clipAudioChunks, scheduleGain } from './clipAudio';
import { canDecodeTrack, decodeAdvice, describeError } from '../media/codecs';

const LOOKAHEAD_S = 1.5;

interface InputEntry {
  input: Input;
  sink: AudioBufferSink | null;
  first: number;
}

export class AudioPreview {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private inputs = new Map<Id, Promise<InputEntry | null>>();
  private nodes = new Set<AudioScheduledSourceNode>();
  private generation = 0;
  /** Sound is meant to be playing. */
  private wanted = false;
  private project: Project | null = null;

  /** Called when an asset's sound cannot play, with the reason. */
  onProblem: ((assetId: Id, reason: string) => void) | null = null;

  constructor(private readonly getBlob: (assetId: Id) => Promise<Blob | null>) {}

  private report(assetId: Id, reason: string) {
    this.onProblem?.(assetId, reason);
  }

  /** Lazily create the AudioContext (must happen during a user gesture to be allowed to start). */
  context(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
    const Ctor = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    // An output device change or system interruption can suspend the context mid-playback; wake it again.
    const ctx = this.ctx;
    ctx.onstatechange = () => {
      if (this.wanted && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {});
    };
    return this.ctx;
  }

  setMasterVolume(v: number) {
    if (this.master) this.master.gain.value = v;
  }

  private entry(assetId: Id): Promise<InputEntry | null> {
    let p = this.inputs.get(assetId);
    if (!p) {
      p = (async () => {
        const blob = await this.getBlob(assetId);
        if (!blob) return null;
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        const track = await input.getPrimaryAudioTrack();
        if (!track) return { input, sink: null, first: 0 };
        if (!(await canDecodeTrack(track))) {
          this.report(assetId, decodeAdvice('audio', track.codec));
          return { input, sink: null, first: 0 };
        }
        return { input, sink: new AudioBufferSink(track), first: await track.getFirstTimestamp() };
      })().catch((e) => {
        console.warn('[AudioPreview] cannot open audio', e);
        this.report(assetId, describeError(e));
        // Not remembered: the next play tries again.
        if (this.inputs.get(assetId) === p) this.inputs.delete(assetId);
        return null;
      });
      this.inputs.set(assetId, p);
    }
    return p;
  }

  /**
   * Start playing the project from timeline time `from`, aligned so that timeline time `from`
   * is heard at AudioContext time `ctxStart`.
   */
  start(project: Project, from: TimeMs, ctxStart: number) {
    this.stop();
    const ctx = this.context();
    if (!ctx || !this.master) return;
    this.wanted = true;
    this.project = project;
    const gen = ++this.generation;
    for (const node of buildAudioPlan(project, from)) void this.playNode(node, from, ctxStart, gen);
  }

  /** Drop an asset's open file so it is opened afresh next time. */
  private forget(assetId: Id) {
    const p = this.inputs.get(assetId);
    this.inputs.delete(assetId);
    void p?.then((e) => e?.input.dispose()).catch(() => {});
  }

  private async playNode(node: AudioNode, from: TimeMs, ctxStart: number, gen: number, retried = false) {
    const ctx = this.ctx!;
    const e = await this.entry(node.asset.id);
    if (!e?.sink || gen !== this.generation) return;
    const gain = ctx.createGain();
    gain.connect(this.master!);

    // Timeline position (s) where this clip's audible part starts, relative to `from`.
    const startDelay = (node.timelineStart - from) / 1000;
    scheduleGain(gain.gain, node, node.timelineStart, node.timelineEnd, ctxStart + startDelay);
    const it = clipAudioChunks(e.sink, e.first, node);
    try {
      for await (const chunk of it) {
        if (gen !== this.generation) break;
        const { buffer, playbackRate } = chunk;
        let when = ctxStart + startDelay + chunk.when;
        let offset = chunk.offset;
        let duration = chunk.duration;
        const now = ctx.currentTime;
        if (when + duration / playbackRate > now) {
          if (when < now) {
            const late = (now - when) * playbackRate;
            offset += late;
            duration -= late;
            when = now;
          }
          if (duration > 0) {
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.playbackRate.value = playbackRate;
            src.connect(gain);
            src.start(when, offset, duration);
            this.nodes.add(src);
            src.onended = () => this.nodes.delete(src);
          }
        }
        // Throttle decoding to stay LOOKAHEAD_S ahead of the clock.
        while (gen === this.generation && when - ctx.currentTime > LOOKAHEAD_S) {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    } catch (err) {
      console.warn('[AudioPreview] decode error', err);
      // Reading the file failed part way: open it again and carry on from where playback is now, once.
      this.forget(node.asset.id);
      if (retried) this.report(node.asset.id, describeError(err));
      if (!retried && gen === this.generation && this.project) {
        const now = from + (ctx.currentTime - ctxStart) * 1000;
        const again = buildAudioPlan(this.project, Math.max(now, node.timelineStart)).find((n) => n.clip.id === node.clip.id);
        if (again) void this.playNode(again, from, ctxStart, gen, true);
      }
    } finally {
      void it.return(undefined).catch(() => {});
    }
  }

  stop() {
    this.wanted = false;
    this.generation++;
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {
        /* already stopped */
      }
    }
    this.nodes.clear();
  }

  /** Forget inputs for assets that no longer exist. */
  retain(assetIds: ReadonlySet<Id>) {
    for (const [k, p] of this.inputs) {
      if (!assetIds.has(k)) {
        this.inputs.delete(k);
        void p.then((e) => e?.input.dispose());
      }
    }
  }

  dispose() {
    this.stop();
    for (const p of this.inputs.values()) void p.then((e) => e?.input.dispose());
    this.inputs.clear();
    void this.ctx?.close();
    this.ctx = null;
  }
}
