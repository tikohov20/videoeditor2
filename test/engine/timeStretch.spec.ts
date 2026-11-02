import { TimeStretcher } from '../../src/engine/audio/timeStretch';

const RATE = 48000;
const tone = (hz: number, seconds: number) => Float32Array.from({ length: RATE * seconds }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE));

/** Run audio through in small pieces, as a decoder would deliver it. */
function stretch(input: Float32Array[], speed: number, piece = 1024): Float32Array[] {
  const s = new TimeStretcher(input.length, speed, RATE);
  const out: Float32Array[][] = [];
  for (let i = 0; i < input[0].length; i += piece) out.push(s.push(input.map((c) => c.subarray(i, i + piece))));
  out.push(s.flush());
  return input.map((_, c) => {
    const merged = new Float32Array(out.reduce((n, b) => n + b[c].length, 0));
    let at = 0;
    for (const b of out) {
      merged.set(b[c], at);
      at += b[c].length;
    }
    return merged;
  });
}

function frequency(data: Float32Array): number {
  // Away from the edges, where the window fades in and out.
  const mid = data.subarray(4800, data.length - 4800);
  let crossings = 0;
  for (let i = 1; i < mid.length; i++) if (mid[i - 1] < 0 !== mid[i] < 0) crossings++;
  return (crossings / 2 / mid.length) * RATE;
}

describe('TimeStretcher', () => {
  it.each([0.25, 0.5, 1.5, 2, 4])('changes length but not pitch at %s×', (speed) => {
    const [out] = stretch([tone(440, 2)], speed);
    expect(Math.abs(out.length / RATE - 2 / speed)).toBeLessThan(0.1);
    expect(frequency(out)).toBeGreaterThan(420);
    expect(frequency(out)).toBeLessThan(460);
  });

  it('keeps the level steady, with no dips at the joins', () => {
    const [out] = stretch([tone(440, 2)], 1.5);
    const peaks: number[] = [];
    const step = 2400; // 50 ms, several periods of the tone
    for (let i = 4800; i + step < out.length - 4800; i += step) peaks.push(Math.max(...out.subarray(i, i + step).map(Math.abs)));
    expect(Math.min(...peaks)).toBeGreaterThan(0.85);
    expect(Math.max(...peaks)).toBeLessThan(1.15);
  });

  it('stretches every channel the same way', () => {
    const left = tone(440, 1);
    const [a, b] = stretch([left, left.slice()], 2);
    expect(a.length).toBe(b.length);
    expect(a.every((v, i) => v === b[i])).toBe(true);
  });

  it('gives the same length however the input is split', () => {
    const lengths = [256, 1000, 48000].map((piece) => stretch([tone(300, 1)], 2, piece)[0].length);
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(2000);
  });
});
