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

  constructor(private readonly getBlob: (assetId: Id) => Promise<Blob | null>) {}

  /** Lazily create the AudioContext (must happen during a user gesture to be allowed to start). */
  context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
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
        if (!track || !(await track.canDecode())) return { input, sink: null, first: 0 };
        return { input, sink: new AudioBufferSink(track), first: await track.getFirstTimestamp() };
      })().catch((e) => {
        console.warn('[AudioPreview] cannot open audio', e);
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
    const gen = ++this.generation;
    for (const node of buildAudioPlan(project, from)) void this.playNode(node, from, ctxStart, gen);
  }

  private async playNode(node: AudioNode, from: TimeMs, ctxStart: number, gen: number) {
    const ctx = this.ctx!;
    const e = await this.entry(node.asset.id);
    if (!e?.sink || gen !== this.generation) return;
    const gain = ctx.createGain();
    gain.gain.value = node.volume;
    gain.connect(this.master!);

    // Timeline position (s) where this clip's audible part starts, relative to `from`.
    const startDelay = (node.timelineStart - from) / 1000;
    const srcStart = node.sourceOffset;
    const srcEnd = srcStart + (node.timelineEnd - node.timelineStart) / 1000;
    const it = e.sink.buffers(e.first + srcStart, e.first + srcEnd);
    try {
      for await (const { buffer, timestamp } of it) {
        if (gen !== this.generation) break;
        const rel = timestamp - e.first - srcStart; // seconds relative to clip audible start
        let when = ctxStart + startDelay + rel;
        let offset = 0;
        if (rel < 0) {
          offset = -rel;
          when = ctxStart + startDelay;
        }
        const maxDur = srcEnd - Math.max(srcStart, timestamp - e.first);
        if (maxDur <= 0) break;
        const now = ctx.currentTime;
        if (when + buffer.duration - offset > now) {
          if (when < now) {
            offset += now - when;
            when = now;
          }
          if (offset < buffer.duration) {
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(gain);
            src.start(when, offset, Math.min(buffer.duration - offset, maxDur));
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
    } finally {
      void it.return(undefined).catch(() => {});
    }
  }

  stop() {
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
