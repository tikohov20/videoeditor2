import { detectBeats, duckingKeyframes, findActiveRanges, findQuietRanges, mergeRanges } from '../../src/core/audioAnalysis';

const RATE = 50;
/** Peaks from a list of [seconds, level]. */
function peaksOf(...parts: [number, number][]) {
  return Float32Array.from(parts.flatMap(([s, v]) => Array.from({ length: s * RATE }, () => v)));
}

describe('findQuietRanges', () => {
  it('finds pauses in the middle and at both ends, leaving padding around sound', () => {
    const quiet = findQuietRanges(peaksOf([1, 0], [1, 0.5], [1, 0], [1, 0.5], [1, 0]), { rate: RATE, padding: 100 });
    expect(quiet).toEqual([
      { start: 0, end: 900 },
      { start: 2100, end: 2900 },
      { start: 4100, end: 5000 },
    ]);
  });

  it('leaves short pauses alone', () => {
    expect(findQuietRanges(peaksOf([1, 0.5], [0.2, 0], [1, 0.5]), { rate: RATE })).toEqual([]);
  });

  it('is relative to the loudest sound, so a quiet recording still works', () => {
    expect(findQuietRanges(peaksOf([1, 0.02], [1, 0.0001], [1, 0.02]), { rate: RATE, padding: 0 })).toEqual([{ start: 1000, end: 2000 }]);
  });

  it('finds nothing in silence', () => {
    expect(findQuietRanges(peaksOf([3, 0]), { rate: RATE })).toEqual([]);
  });
});

describe('active ranges', () => {
  it('bridges short gaps only', () => {
    expect(findActiveRanges(peaksOf([1, 0.5], [0.2, 0], [1, 0.5], [2, 0], [1, 0.5]), RATE)).toEqual([
      { start: 0, end: 2200 },
      { start: 4200, end: 5200 },
    ]);
  });

  it('merges overlaps', () => {
    expect(mergeRanges([{ start: 5, end: 8 }, { start: 0, end: 6 }, { start: 20, end: 21 }])).toEqual([
      { start: 0, end: 8 },
      { start: 20, end: 21 },
    ]);
  });
});

describe('duckingKeyframes', () => {
  it('ramps down before sound and up after it', () => {
    const f = duckingKeyframes([{ start: 2000, end: 3000 }], 6000, 1, 0.25, 200, 400);
    expect(f.map((k) => [k.time, k.value])).toEqual([[0, 1], [1800, 1], [2000, 0.25], [3000, 0.25], [3400, 1], [6000, 1]]);
  });

  it('stays down when sound starts at the top, and joins close ranges', () => {
    const f = duckingKeyframes([{ start: 0, end: 1000 }, { start: 1200, end: 2000 }], 3000, 1, 0.5);
    expect(f[0]).toMatchObject({ time: 0, value: 0.5 });
    expect(f.filter((k) => k.value === 1)).toHaveLength(2);
    expect(f.map((k) => k.time)).toEqual([...f.map((k) => k.time)].sort((a, b) => a - b));
  });

  it('gives no keyframes without overlap', () => {
    expect(duckingKeyframes([{ start: 9000, end: 9500 }], 3000, 1, 0.5)).toEqual([]);
  });
});

describe('detectBeats', () => {
  function clicks(bpm: number, seconds: number, offset = 0) {
    const peaks = new Float32Array(seconds * RATE);
    const period = (60 / bpm) * RATE;
    for (let t = offset * RATE; t < peaks.length; t += period) {
      const at = Math.round(t);
      peaks[at] = 1;
      if (at + 1 < peaks.length) peaks[at + 1] = 0.5;
    }
    return peaks;
  }

  it.each([90, 120, 150])('finds the tempo and positions at %s BPM', (bpm) => {
    const r = detectBeats(clicks(bpm, 20, 0.3), RATE)!;
    expect(Math.abs(r.bpm - bpm)).toBeLessThan(bpm * 0.05);
    expect(r.times[0] % (60000 / bpm)).toBeLessThan(400);
    expect(r.times.length).toBeGreaterThan(20 * (bpm / 60) * 0.8);
  });

  it('finds nothing in steady sound or silence', () => {
    expect(detectBeats(new Float32Array(1000), RATE)).toBeNull();
    expect(detectBeats(new Float32Array(1000).fill(0.5), RATE)).toBeNull();
  });
});
