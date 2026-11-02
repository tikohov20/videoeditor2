/**
 * Turns one audible clip into a stream of scheduled audio chunks, honouring speed and pitch.
 * The preview and the exporter both play these, so they cannot disagree.
 */
import type { AudioBufferSink } from 'mediabunny';
import type { AudioNode } from '../../core/scene';
import { fadeFactor } from '../../core/project';
import type { Clip, TimeMs } from '../../core/types';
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

/** Automate a clip's volume and fades on `param`, where clip-local time `local` falls at context time `at`. */
export function scheduleVolume(param: AudioParam, clip: Clip, volume: number, local: TimeMs, at: number) {
  const value = (l: TimeMs) => volume * fadeFactor(clip, l);
  param.setValueAtTime(value(local), at);
  const corners = [clip.fadeIn ?? 0, clip.duration - (clip.fadeOut ?? 0), clip.duration];
  for (const c of corners) {
    if (c > local) param.linearRampToValueAtTime(value(c), at + (c - local) / 1000);
  }
}
