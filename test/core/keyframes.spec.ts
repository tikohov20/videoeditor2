import {
  EASINGS,
  evaluateKeyframes,
  keyframeTimes,
  removeKeyframeAt,
  resolveTransform,
  shiftKeyframes,
  splitKeyframes,
  upsertKeyframe,
} from '../../src/core/keyframes';
import type { Keyframe, VisualClipBase } from '../../src/core/types';

const kf = (time: number, value: number, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ time, value, easing });

describe('evaluateKeyframes', () => {
  it('holds the first value before and the last value after the keyframes', () => {
    const frames = [kf(100, 10), kf(200, 20)];
    expect(evaluateKeyframes(frames, 0)).toBe(10);
    expect(evaluateKeyframes(frames, 500)).toBe(20);
  });

  it('interpolates linearly between keyframes', () => {
    const frames = [kf(0, 0), kf(1000, 100)];
    expect(evaluateKeyframes(frames, 250)).toBeCloseTo(25);
    expect(evaluateKeyframes(frames, 500)).toBeCloseTo(50);
  });

  it('finds the right segment among many keyframes', () => {
    const frames = Array.from({ length: 50 }, (_, i) => kf(i * 100, i * 2));
    expect(evaluateKeyframes(frames, 1234)).toBeCloseTo(24.68);
  });

  it('applies the easing of the segment start keyframe', () => {
    const frames = [kf(0, 0, 'easeIn'), kf(1000, 100)];
    expect(evaluateKeyframes(frames, 500)).toBeCloseTo(EASINGS.easeIn(0.5) * 100);
    expect(evaluateKeyframes([kf(0, 0, 'hold'), kf(1000, 100)], 999)).toBe(0);
  });

  it('returns NaN for no keyframes', () => {
    expect(Number.isNaN(evaluateKeyframes([], 0))).toBe(true);
  });

  it('easings start at 0 and end at 1', () => {
    for (const [name, fn] of Object.entries(EASINGS)) {
      if (name === 'hold') continue;
      expect(fn(0)).toBeCloseTo(0);
      expect(fn(1)).toBeCloseTo(1);
    }
  });
});

describe('keyframe list helpers', () => {
  it('upsert keeps frames sorted and replaces frames at the same time', () => {
    let f = upsertKeyframe([], 500, 1);
    f = upsertKeyframe(f, 100, 2);
    f = upsertKeyframe(f, 500.5, 3);
    expect(f.map((k) => [k.time, k.value])).toEqual([
      [100, 2],
      [500, 3],
    ]);
  });

  it('removes a keyframe at a time', () => {
    expect(removeKeyframeAt([kf(0, 1), kf(100, 2)], 100)).toEqual([kf(0, 1)]);
  });

  it('lists distinct keyframe times across props', () => {
    expect(keyframeTimes({ x: [kf(0, 0), kf(500, 1)], opacity: [kf(500, 1), kf(900, 0)] })).toEqual([0, 500, 900]);
  });

  it('shifts keyframes', () => {
    expect(shiftKeyframes({ x: [kf(100, 1)] }, -50).x![0].time).toBe(50);
  });

  it('splits keyframes continuously', () => {
    const [l, r] = splitKeyframes({ x: [kf(0, 0), kf(1000, 100)] }, 400);
    expect(l.x!.map((k) => [k.time, k.value])).toEqual([
      [0, 0],
      [400, 40],
    ]);
    expect(r.x!.map((k) => [k.time, k.value])).toEqual([
      [0, 40],
      [600, 100],
    ]);
  });
});

describe('resolveTransform', () => {
  const clip = {
    start: 1000,
    transform: { x: 10, y: 20, width: 100, height: 50, scale: 1, rotation: 0, opacity: 1 },
    keyframes: { x: [kf(0, 0), kf(1000, 100)] },
  } as unknown as VisualClipBase;

  it('applies keyframes relative to the clip start', () => {
    const t = resolveTransform(clip, 1500);
    expect(t.x).toBeCloseTo(50);
    expect(t.y).toBe(20);
  });

  it('does not mutate the clip', () => {
    resolveTransform(clip, 1500);
    expect(clip.transform.x).toBe(10);
  });

  it('returns the same transform object when there are no keyframes', () => {
    const plain = { ...clip, keyframes: {} } as VisualClipBase;
    expect(resolveTransform(plain, 1500)).toBe(plain.transform);
  });
});
