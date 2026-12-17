/**
 * Recording the microphone, a camera or the screen straight into a proper media file, with mediabunny
 * encoding the live tracks. Unlike MediaRecorder, the result has a known length and is an MP4 or M4A
 * wherever the browser can encode one.
 */
import {
  BufferTarget,
  MediaStreamAudioTrackSource,
  MediaStreamVideoTrackSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { describeError, loadEncoder } from './codecs';

export type CaptureKind = 'voice' | 'camera' | 'screen';

/** The raw signal: noise suppression and gain control pump the level and clip the edges of words. */
const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export class CaptureError extends Error {}

/**
 * Safari (and every browser on iPhone, all built on WebKit). Its own AAC encoder fails on live sound with
 * "internal audio encoder (Cocoa) failed", so recordings there use the bundled one, which mediabunny prefers once
 * it is loaded.
 */
const webKit = typeof navigator !== 'undefined' && /^Apple/.test(navigator.vendor ?? '');

/** Ask for the stream. Throws CaptureError with a plain reason when the browser or the user says no. */
export async function openCaptureStream(kind: CaptureKind): Promise<MediaStream> {
  try {
    if (kind === 'screen') return await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
    if (kind === 'camera') return await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: RAW_AUDIO });
    return await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO });
  } catch (e) {
    const name = (e as Error).name;
    const what = kind === 'screen' ? 'screen sharing' : kind === 'camera' ? 'the camera and microphone' : 'the microphone';
    if (name === 'NotAllowedError') throw new CaptureError(`Allow ${what} in your browser to record. If you said no before, change it in the site settings by the address bar.`);
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new CaptureError(`No ${kind === 'voice' ? 'microphone' : kind === 'camera' ? 'camera' : 'screen'} was found.`);
    if (name === 'NotReadableError') throw new CaptureError(`The ${kind === 'voice' ? 'microphone' : 'camera'} is in use by another app, or blocked by the system. Close other apps using it and try again.`);
    throw new CaptureError(describeError(e));
  }
}

export class Capture {
  private stopped = false;

  private constructor(
    readonly kind: CaptureKind,
    private readonly stream: MediaStream,
    private readonly output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget>,
    private readonly extension: string,
    private readonly mimeType: string,
    /** Rejects when encoding fails while recording. */
    readonly failed: Promise<never>,
  ) {}

  /** Start encoding the stream at once. */
  static async start(kind: CaptureKind, stream: MediaStream): Promise<Capture> {
    const video = stream.getVideoTracks()[0];
    const audio = stream.getAudioTracks()[0];
    const settings = video?.getSettings();
    const size = { width: settings?.width ?? 1280, height: settings?.height ?? 720 };
    let videoCodec: 'avc' | 'vp9' | null = null;
    if (video) videoCodec = (await canEncodeVideo('avc', size)) ? 'avc' : (await canEncodeVideo('vp9', size)) ? 'vp9' : null;
    if (video && !videoCodec) throw new CaptureError("This browser can't encode video, so it can't record the screen or camera.");
    const audioConfig = { numberOfChannels: audio?.getSettings().channelCount ?? 1, sampleRate: audio?.getSettings().sampleRate ?? 48000 };
    let audioCodec: 'aac' | 'opus' | null = null;
    if (audio) {
      if (webKit && videoCodec !== 'vp9') await loadEncoder('aac');
      if (videoCodec !== 'vp9' && ((await canEncodeAudio('aac', audioConfig)) || ((await loadEncoder('aac')) && (await canEncodeAudio('aac', audioConfig))))) audioCodec = 'aac';
      else if (await canEncodeAudio('opus', audioConfig)) audioCodec = 'opus';
    }
    if (kind === 'voice' && !audioCodec) throw new CaptureError("This browser can't encode sound, so it can't record a voiceover.");

    const webm = videoCodec === 'vp9';
    const output = new Output({ format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const errors: Promise<void>[] = [];
    if (video && videoCodec) {
      const source = new MediaStreamVideoTrackSource(video, { codec: videoCodec, bitrate: QUALITY_HIGH });
      output.addVideoTrack(source, { frameRate: 30 });
      errors.push(source.errorPromise);
    }
    if (audio && audioCodec) {
      const source = new MediaStreamAudioTrackSource(audio, { codec: audioCodec, bitrate: QUALITY_HIGH });
      output.addAudioTrack(source);
      errors.push(source.errorPromise);
    }
    await output.start();
    const failed = Promise.race(errors).then(() => {
      throw new CaptureError('Recording stopped unexpectedly.');
    }) as Promise<never>;
    failed.catch(() => {});
    const extension = video ? (webm ? 'webm' : 'mp4') : 'm4a';
    const mimeType = video ? (webm ? 'video/webm' : 'video/mp4') : 'audio/mp4';
    return new Capture(kind, stream, output, extension, mimeType, failed);
  }

  /** Called when the user ends sharing from the browser's own controls. */
  onEnded(callback: () => void) {
    for (const track of this.stream.getTracks()) track.addEventListener('ended', callback, { once: true });
  }

  /** Finish the file. */
  async stop(name: string): Promise<File> {
    this.stopped = true;
    await this.output.finalize();
    this.release();
    return new File([this.output.target.buffer!], `${name}.${this.extension}`, { type: this.mimeType });
  }

  cancel() {
    if (!this.stopped) void this.output.cancel().catch(() => {});
    this.stopped = true;
    this.release();
  }

  private release() {
    for (const t of this.stream.getTracks()) t.stop();
  }
}
