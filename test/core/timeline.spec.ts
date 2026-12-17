import {
  clampZoom,
  collectSnapTargets,
  findFreeSlot,
  formatRulerLabel,
  formatTimecode,
  freeGaps,
  overlaps,
  pxToTime,
  rulerSteps,
  snapRange,
  snapTime,
  snapToFrame,
  timeToPx,
  zoomToFit,
  MAX_ZOOM,
  MIN_ZOOM,
} from '../../src/core/timeline';
import { projectWith } from './fixtures';

describe('time <-> px', () => {
  it('round-trips at many zoom levels', () => {
    for (const z of [MIN_ZOOM, 13, 60, 333, MAX_ZOOM]) {
      expect(pxToTime(timeToPx(12_345, z), z)).toBeCloseTo(12_345);
    }
  });
  it('clamps zoom', () => {
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(1e9)).toBe(MAX_ZOOM);
  });
  it('zoomToFit fits the duration into the width with margin', () => {
    const z = zoomToFit(10_000, 1000);
    expect(timeToPx(10_000, z)).toBeLessThanOrEqual(1000);
    expect(timeToPx(10_000, z)).toBeGreaterThan(800);
  });
});

describe('frames and timecode', () => {
  it('snaps to frame boundaries', () => {
    expect(snapToFrame(1010, 30)).toBeCloseTo(1000);
    expect(snapToFrame(1020, 30)).toBeCloseTo(1033.333, 2);
  });
  it('formats timecode', () => {
    expect(formatTimecode(0, 30)).toBe('00:00:00');
    expect(formatTimecode(61_500, 30)).toBe('01:01:15');
    expect(formatTimecode(3_600_000, 25)).toBe('01:00:00:00');
  });
});

describe('ruler', () => {
  it('keeps labelled ticks at least minLabelPx apart', () => {
    for (const fps of [24, 25, 30, 50, 60]) {
      for (const z of [2, 10, 60, 200, 1000]) {
        const { major, minor } = rulerSteps(z, fps, 80);
        expect(timeToPx(major, z)).toBeGreaterThanOrEqual(80);
        expect(Math.abs(major / minor - Math.round(major / minor))).toBeLessThan(1e-6);
      }
    }
  });
  it('puts every tick on a frame the playhead can stop on', () => {
    for (const fps of [24, 25, 30, 50, 60]) {
      for (const z of [2, 10, 60, 120, 200, 400, 1000]) {
        const { minor } = rulerSteps(z, fps);
        for (let i = 0; i < 200; i++) {
          const frames = (i * minor * fps) / 1000;
          expect(Math.abs(frames - Math.round(frames))).toBeLessThan(1e-6);
        }
      }
    }
  });
  it('marks every frame when zoomed all the way in', () => {
    expect(rulerSteps(1000, 30).minor).toBeCloseTo(1000 / 30, 9);
    expect(rulerSteps(1000, 24).minor).toBeCloseTo(1000 / 24, 9);
  });
  it('formats labels', () => {
    expect(formatRulerLabel(5000, 30)).toBe('5s');
    expect(formatRulerLabel(65_000, 30)).toBe('1:05');
    expect(formatRulerLabel(1500, 30)).toBe('1s 15f');
    expect(formatRulerLabel((10 * 1000) / 30, 30)).toBe('0s 10f');
    expect(formatRulerLabel(1000 + 1000 / 24, 24)).toBe('1s 1f');
  });
});

describe('snapping', () => {
  it('snaps to the closest target within threshold', () => {
    expect(snapTime(1040, [0, 1000, 1100], 50)).toEqual({ time: 1000, target: 1000 });
    expect(snapTime(1040, [0, 2000], 50)).toEqual({ time: 1040, target: null });
  });
  it('snaps a range by whichever edge is closer', () => {
    // end (1000+990) is 10 from 2000; start is 1000 from 0 -> snap by end
    expect(snapRange(1000, 990, [0, 2000], 50).time).toBe(1010);
  });
  it('collects targets excluding given clips', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 6000 }]);
    const t = collectSnapTargets(project, 123, new Set([clipIds[0]]));
    expect(t).toContain(123);
    expect(t).toContain(6000);
    expect(t).toContain(11_000);
    expect(t).not.toContain(5000);
  });
});

describe('collision helpers', () => {
  const { project, trackId, clipIds } = projectWith('image', [{ start: 0 }, { start: 8000 }]); // [0,5000) [8000,13000)

  it('computes free gaps', () => {
    const clips = Object.values(project.clips);
    expect(freeGaps(clips)).toEqual([
      { start: 5000, end: 8000 },
      { start: 13_000, end: Infinity },
    ]);
  });

  it('finds the nearest free slot', () => {
    expect(findFreeSlot(project, trackId, 4000, 2000)).toBe(5000);
    expect(findFreeSlot(project, trackId, 7900, 2000)).toBe(6000);
    expect(findFreeSlot(project, trackId, 9000, 4000)).toBe(13_000);
  });

  it('respects maxShift', () => {
    expect(findFreeSlot(project, trackId, 1000, 2000, new Set(), 100)).toBeNull();
  });

  it('ignores excluded clips', () => {
    expect(findFreeSlot(project, trackId, 1000, 2000, new Set([clipIds[0]]))).toBe(1000);
  });

  it('detects overlaps', () => {
    expect(overlaps(project, trackId, 4000, 2000)).toBe(true);
    expect(overlaps(project, trackId, 5000, 3000)).toBe(false);
  });
});
