/**
 * Noise reduction by spectral gating: learn each frequency's noise floor from the quietest moments of
 * the recording, then turn down whatever does not rise above it. No Web Audio, so it runs in a worker.
 */
const SIZE = 2048;
const HOP = SIZE / 4;
const BINS = SIZE / 2 + 1;
/** How far above the noise floor sound must be to pass untouched. */
const OVER_SUBTRACT = 4;
/** Noise is lowered by this much, not removed, which avoids the "underwater" sound of full removal. */
const FLOOR = 0.12;
const RELEASE = 0.65;
const PROFILE_FRAMES = 300;
const NOISE_PERCENTILE = 0.15;

const WINDOW = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));

/** In-place radix-2 FFT. `invert` gives the inverse, unscaled. */
function fft(re: Float64Array, im: Float64Array, invert: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((invert ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

function frameSpectrum(data: Float32Array, at: number, re: Float64Array, im: Float64Array) {
  for (let i = 0; i < SIZE; i++) {
    re[i] = (data[at + i] ?? 0) * WINDOW[i];
    im[i] = 0;
  }
  fft(re, im, false);
}

function noiseProfile(data: Float32Array): Float64Array {
  const frames = Math.max(1, Math.floor((data.length - SIZE) / HOP));
  const step = Math.max(1, Math.floor(frames / PROFILE_FRAMES));
  const rows: Float64Array[] = [];
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let f = 0; f < frames; f += step) {
    frameSpectrum(data, f * HOP, re, im);
    rows.push(Float64Array.from({ length: BINS }, (_, b) => Math.hypot(re[b], im[b])));
  }
  const profile = new Float64Array(BINS);
  const column = new Float64Array(rows.length);
  for (let b = 0; b < BINS; b++) {
    rows.forEach((r, i) => (column[i] = r[b]));
    column.sort();
    profile[b] = column[Math.floor(column.length * NOISE_PERCENTILE)];
  }
  return profile;
}

function denoiseChannel(data: Float32Array, onProgress: (fraction: number) => void): Float32Array {
  const profile = noiseProfile(data);
  const out = new Float64Array(data.length + SIZE);
  const norm = new Float64Array(data.length + SIZE);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const gains = new Float64Array(BINS).fill(1);
  for (let at = 0; at < data.length; at += HOP) {
    frameSpectrum(data, at, re, im);
    for (let b = 0; b < BINS; b++) {
      const magnitude = Math.hypot(re[b], im[b]);
      const target = magnitude > 0 ? Math.max(FLOOR, 1 - (profile[b] * OVER_SUBTRACT) / magnitude) : FLOOR;
      // Opens at once, closes slowly: the tails of words are not chopped.
      gains[b] = Math.max(target, gains[b] * RELEASE);
      const g = gains[b];
      re[b] *= g;
      im[b] *= g;
      if (b > 0 && b < SIZE / 2) {
        re[SIZE - b] *= g;
        im[SIZE - b] *= g;
      }
    }
    fft(re, im, true);
    for (let i = 0; i < SIZE; i++) {
      out[at + i] += (re[i] / SIZE) * WINDOW[i];
      norm[at + i] += WINDOW[i] * WINDOW[i];
    }
    if ((at / HOP) % 512 === 0) onProgress(at / data.length);
  }
  const result = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) result[i] = norm[i] > 1e-6 ? out[i] / norm[i] : 0;
  return result;
}

export function denoise(channels: readonly Float32Array[], onProgress: (fraction: number) => void = () => {}): Float32Array[] {
  return channels.map((c, i) => denoiseChannel(c, (f) => onProgress((i + f) / channels.length)));
}
