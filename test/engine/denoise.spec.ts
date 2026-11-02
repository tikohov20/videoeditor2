// @vitest-environment node
import { denoise } from '../../src/engine/audio/denoise';

const RATE = 48000;
function seeded() {
  let s = 12345;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}
const rms = (d: ArrayLike<number>, from = 0, to = d.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += d[i] * d[i];
  return Math.sqrt(sum / (to - from));
};

describe('denoise', () => {
  // One second of hiss, a second of tone with hiss, another of hiss.
  const random = seeded();
  const noisy = Float32Array.from({ length: RATE * 3 }, (_, i) => random() * 0.03 + (i >= RATE && i < RATE * 2 ? Math.sin((2 * Math.PI * 440 * i) / RATE) * 0.3 : 0));
  const [clean] = denoise([noisy]);

  it('lowers noise between sounds a lot', () => {
    expect(rms(clean, 3000, RATE - 3000)).toBeLessThan(rms(noisy, 3000, RATE - 3000) * 0.3);
  });

  it('keeps the sound itself', () => {
    const margin = 4000;
    const ratio = rms(clean, RATE + margin, RATE * 2 - margin) / rms(noisy, RATE + margin, RATE * 2 - margin);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it('keeps the length and handles every channel', () => {
    const out = denoise([noisy.slice(0, 5000), noisy.slice(0, 5000)]);
    expect(out.map((c) => c.length)).toEqual([5000, 5000]);
  });

  it('copes with silence', () => {
    const [q] = denoise([new Float32Array(10000)]);
    expect(q.every((v) => v === 0)).toBe(true);
  });
});
