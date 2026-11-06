/**
 * Mixes the project's sound for export, one window at a time. Each clip keeps one decode stream across
 * windows, so a chunk can span a window boundary and time-stretching stays continuous.
 */
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildAudioPlan, type AudioNode } from '../../core/scene';
import { clipAudioChunks, scheduleGain, type AudioChunk } from '../audio/clipAudio';
import { AUDIO_SAMPLE_RATE } from './renderExport';
import { canDecodeTrack } from '../media/codecs';

interface ClipStream {
  chunks: AsyncGenerator<AudioChunk>;
  /** Next chunk, kept when it reaches into a later window. */
  pending: AudioChunk | null;
}

export class AudioMixer {
  private readonly plan: AudioNode[];
  private inputs = new Map<Id, Promise<{ input: Input; sink: AudioBufferSink; first: number } | null>>();
  private streams = new Map<Id, Promise<ClipStream | null>>();

  constructor(
    project: Project,
    private readonly getBlob: (assetId: Id) => Promise<Blob | null>,
    from: TimeMs,
    to: TimeMs,
  ) {
    this.plan = buildAudioPlan(project, from, to);
  }

  private open(assetId: Id) {
    let p = this.inputs.get(assetId);
    if (!p) {
      p = (async () => {
        const blob = await this.getBlob(assetId);
        if (!blob) return null;
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        const track = await input.getPrimaryAudioTrack();
        if (!track || !(await canDecodeTrack(track))) return null;
        return { input, sink: new AudioBufferSink(track), first: await track.getFirstTimestamp() };
      })();
      this.inputs.set(assetId, p);
    }
    return p;
  }

  private stream(node: AudioNode) {
    let p = this.streams.get(node.clip.id);
    if (!p) {
      p = this.open(node.asset.id).then((e) => (e ? { chunks: clipAudioChunks(e.sink, e.first, node), pending: null } : null));
      this.streams.set(node.clip.id, p);
    }
    return p;
  }

  /** Stereo samples for [from, to). */
  async mix(from: TimeMs, to: TimeMs): Promise<Float32Array[]> {
    const length = Math.max(1, Math.round(((to - from) / 1000) * AUDIO_SAMPLE_RATE));
    const offline = new OfflineAudioContext(2, length, AUDIO_SAMPLE_RATE);
    const startS = from / 1000;
    const endS = to / 1000;
    for (const node of this.plan) {
      if (node.timelineEnd <= from || node.timelineStart >= to) continue;
      const stream = await this.stream(node);
      if (!stream) continue;
      const gain = offline.createGain();
      gain.connect(offline.destination);
      const audibleFrom = Math.max(from, node.timelineStart);
      scheduleGain(gain.gain, node, audibleFrom, Math.min(to, node.timelineEnd), (audibleFrom - from) / 1000);
      for (;;) {
        const chunk = stream.pending ?? (await stream.chunks.next()).value;
        if (!chunk) break;
        const at = node.timelineStart / 1000 + chunk.when;
        const heard = chunk.duration / chunk.playbackRate;
        if (at >= endS) {
          stream.pending = chunk;
          break;
        }
        const skip = Math.max(0, startS - at);
        if (at + heard > startS) {
          const src = offline.createBufferSource();
          src.buffer = chunk.buffer;
          src.playbackRate.value = chunk.playbackRate;
          src.connect(gain);
          src.start(Math.max(0, at - startS), chunk.offset + skip * chunk.playbackRate, chunk.duration - skip * chunk.playbackRate);
        }
        if (at + heard > endS) {
          stream.pending = chunk;
          break;
        }
        stream.pending = null;
      }
    }
    const rendered = await offline.startRendering();
    return [rendered.getChannelData(0), rendered.getChannelData(1)];
  }

  dispose() {
    for (const p of this.streams.values()) void p.then((s) => s?.chunks.return(undefined)).catch(() => {});
    for (const p of this.inputs.values()) void p.then((e) => e?.input.dispose()).catch(() => {});
  }
}
