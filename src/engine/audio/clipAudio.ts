/**
 * Turns one audible clip into a stream of scheduled audio chunks, honouring speed and pitch.
 * The preview and the exporter both play these, so they cannot disagree.
 */
import type { AudioBufferSink } from 'mediabunny';
import { audioGainAt, hasGainAutomation, type AudioNode } from '../../core/scene';
import type { TimeMs } from '../../core/types';
import { TimeStretcher } from './timeStretch';

export interface AudioChunk {
  buffer: AudioBuffer;
  /** Seconds after `node.timelineStart` at which this chunk is heard. */
  when: number;
  /** Seconds into `buffer` to start from. */
  offset: number;
  /** Seconds of `buffer` to play. */
  duration: number;
  playbackRate: number;
}

function toBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate });
  channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return buffer;
}

export async function* clipAudioChunks(sink: AudioBufferSink, first: number, node: AudioNode): AsyncGenerator<AudioChunk> {
  const speed = node.speed;
  const srcStart = node.sourceOffset;
  const srcEnd = srcStart + ((node.timelineEnd - node.timelineStart) / 1000) * speed;
  const stretch = speed !== 1 && node.clip.keepPitch !== false;
  const heard = (srcEnd - srcStart) / speed;

  let stretcher: TimeStretcher | null = null;
  let rate = 0;
  let written = 0;
  const emit = (channels: Float32Array[]): AudioChunk | null => {
    const length = channels[0]?.length ?? 0;
    const when = written / rate;
    written += length;
    if (!length || when >= heard) return null;
    return { buffer: toBuffer(channels, rate), when, offset: 0, duration: Math.min(length / rate, heard - when), playbackRate: 1 };
  };

  for await (const { buffer, timestamp } of sink.buffers(first + srcStart, first + srcEnd)) {
    const rel = timestamp - first - srcStart;
    const offset = Math.max(0, -rel);
    const duration = Math.min(buffer.duration - offset, srcEnd - Math.max(srcStart, timestamp - first));
    if (duration <= 0) continue;
    if (!stretch) {
      yield { buffer, when: Math.max(0, rel) / speed, offset, duration, playbackRate: speed };
      continue;
    }
    rate = buffer.sampleRate;
    stretcher ??= new TimeStretcher(buffer.numberOfChannels, speed, rate);
    const from = Math.round(offset * rate);
    const to = from + Math.round(duration * rate);
    const input = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).subarray(from, to));
    const chunk = emit(stretcher.push(input));
    if (chunk) yield chunk;
  }
  if (stretcher) {
    const chunk = emit(stretcher.flush());
    if (chunk) yield chunk;
  }
}

const GAIN_STEP_MS = 40;

/** Automate a node's gain on `param` over timeline range [from, to], where `from` falls at context time `at`. */
export function scheduleGain(param: AudioParam, node: AudioNode, from: TimeMs, to: TimeMs, at: number) {
  let prev = audioGainAt(node, from);
  param.setValueAtTime(prev, at);
  if (!hasGainAutomation(node)) return;
  // Points only where the gain changes: a 10-minute clip with a fade-in is a few dozen events, not 15,000.
  let flatUntil: TimeMs | null = null;
  for (let t = from + GAIN_STEP_MS; ; t += GAIN_STEP_MS) {
    const end = Math.min(t, to);
    const value = audioGainAt(node, end);
    if (Math.abs(value - prev) < 1e-4 && end < to) {
      flatUntil = end;
      continue;
    }
    if (flatUntil != null) param.linearRampToValueAtTime(prev, at + (flatUntil - from) / 1000);
    flatUntil = null;
    param.linearRampToValueAtTime(value, at + (end - from) / 1000);
    prev = value;
    if (end >= to) return;
  }
}
