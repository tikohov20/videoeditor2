/**
 * What the browser can decode and encode, the optional decoders and encoders that extend it, and plain
 * explanations for when something cannot be played or made. Works in workers too.
 */
import { UnsupportedInputFormatError, type InputAudioTrack, type InputVideoTrack } from 'mediabunny';

const NAMES: Record<string, string> = {
  avc: 'H.264',
  hevc: 'HEVC (H.265)',
  vp8: 'VP8',
  vp9: 'VP9',
  av1: 'AV1',
  prores: 'Apple ProRes',
  aac: 'AAC',
  opus: 'Opus',
  mp3: 'MP3',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  ac3: 'Dolby Digital (AC-3)',
  eac3: 'Dolby Digital Plus (E-AC-3)',
  dts: 'DTS',
  truehd: 'Dolby TrueHD',
};

/** A codec's everyday name, such as "HEVC (H.265)". */
export function codecName(codec: string | null | undefined): string {
  if (!codec) return 'an unknown format';
  if (codec.startsWith('pcm')) return 'uncompressed PCM';
  return NAMES[codec] ?? codec.toUpperCase();
}

// ---------------------------------------------------------------------------
// Optional coders. Each is a few MB of WebAssembly, so it loads the first time a file needs it.
// ---------------------------------------------------------------------------

const DECODERS: Record<string, () => Promise<void>> = {
  prores: () => import('@mediabunny/prores').then((m) => m.registerProresDecoder()),
  ac3: () => import('@mediabunny/ac3').then((m) => m.registerAc3Decoder()),
  eac3: () => import('@mediabunny/ac3').then((m) => m.registerAc3Decoder()),
};

const ENCODERS: Record<string, () => Promise<void>> = {
  aac: () => import('@mediabunny/aac-encoder').then((m) => m.registerAacEncoder()),
  mp3: () => import('@mediabunny/mp3-encoder').then((m) => m.registerMp3Encoder()),
  flac: () => import('@mediabunny/flac-encoder').then((m) => m.registerFlacEncoder()),
};

const loaded = new Map<string, Promise<boolean>>();

function load(key: string, loader: (() => Promise<void>) | undefined): Promise<boolean> {
  if (!loader) return Promise.resolve(false);
  let p = loaded.get(key);
  if (!p) {
    p = loader().then(
      () => true,
      (e) => {
        console.warn(`[codecs] could not load the ${key} extension`, e);
        loaded.delete(key);
        return false;
      },
    );
    loaded.set(key, p);
  }
  return p;
}

/** Whether a track can be decoded here, loading an extension decoder first when one exists for it. */
export async function canDecodeTrack(track: InputVideoTrack | InputAudioTrack): Promise<boolean> {
  if (await track.canDecode()) return true;
  const codec = track.codec;
  if (!codec || !(await load(`decode:${codec}`, DECODERS[codec]))) return false;
  return track.canDecode();
}

/** Load the extension encoder for a codec, so it can be encoded where the browser cannot. */
export function loadEncoder(codec: 'aac' | 'mp3' | 'flac'): Promise<boolean> {
  return load(`encode:${codec}`, ENCODERS[codec]);
}

// ---------------------------------------------------------------------------
// Explanations
// ---------------------------------------------------------------------------

const CONVERT = 'Converting the file to MP4 with H.264 video and AAC sound makes it work everywhere.';

/** Why a track cannot be decoded, and what to do about it. */
export function decodeAdvice(kind: 'video' | 'audio', codec: string | null | undefined): string {
  const name = codecName(codec);
  switch (codec) {
    case 'hevc':
      return `This browser can't decode ${name} video, which iPhones and many cameras record. It needs hardware support: Chrome or Edge on a Mac or on a PC with a recent graphics card usually work, and Firefox does not. ${CONVERT}`;
    case 'av1':
      return `This browser can't decode ${name} video. Recent Chrome, Edge and Firefox can, as can Safari on newer Apple devices. ${CONVERT}`;
    case 'vp8':
    case 'vp9':
      return `This browser can't decode ${name} video. Updating the browser usually helps. ${CONVERT}`;
    case 'dts':
    case 'truehd':
      return `${name} sound is not supported in browsers. ${CONVERT}`;
    default:
      return `This browser can't decode ${kind === 'video' ? 'the video' : 'the sound'}, which is ${name}. ${CONVERT}`;
  }
}

/** A plain description of an error from reading, decoding, encoding or storing media. */
export function describeError(e: unknown): string {
  if (e instanceof UnsupportedInputFormatError) return 'The file is not in a format that can be read. MP4, MOV, WebM, MKV, MP3, WAV, AAC, FLAC and OGG work.';
  const err = e as { name?: string; message?: string } | null;
  switch (err?.name) {
    case 'QuotaExceededError':
      return 'There is not enough space: browser storage or the disk is full. Delete unused projects or media, or free up disk space.';
    case 'NotReadableError':
      return 'The file could not be read. It may have been moved, changed or deleted, or be stored online only (for example in iCloud or OneDrive).';
    case 'NotAllowedError':
      return 'The browser did not give permission.';
    case 'NotSupportedError':
      return 'This browser does not support that.';
    case 'EncodingError':
      return 'The file looks damaged: part of it could not be decoded.';
    case 'OperationError':
      return 'The browser could not do this with the current settings, often because the video is too large for the encoder or decoder.';
    default:
      return err?.message || String(e);
  }
}
