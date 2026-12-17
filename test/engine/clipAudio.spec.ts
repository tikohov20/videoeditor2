import { describe, expect, it } from 'vitest';
import { scheduleGain } from '../../src/engine/audio/clipAudio';
import { audioGainAt, type AudioNode } from '../../src/core/scene';
import { makeAsset } from '../core/fixtures';
import type { MediaClip } from '../../src/core/types';

/** Records automation like an AudioParam and evaluates it as the browser would (linear between points). */
function fakeParam() {
  const points: { t: number; v: number }[] = [];
  const param = {
    setValueAtTime: (v: number, t: number) => points.push({ t, v }),
    linearRampToValueAtTime: (v: number, t: number) => points.push({ t, v }),
  } as unknown as AudioParam;
  const valueAt = (t: number) => {
    let i = points.findIndex((p) => p.t >= t);
    if (i === -1) return points[points.length - 1].v;
    if (i === 0) return points[0].v;
    const a = points[i - 1];
    const b = points[i];
    return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  };
  return { param, points, valueAt };
}

describe('scheduleGain', () => {
  const asset = makeAsset('audio', { durationMs: 600_000 });
  const clip = { id: 'c', type: 'media', assetId: asset.id, trackId: 't', start: 0, duration: 600_000, sourceStart: 0, volume: 1, speed: 1, fadeIn: 1000, fadeOut: 2000, keyframes: {} } as unknown as MediaClip & { type: 'media' };
  const node: AudioNode = { clip, asset, sourceOffset: 0, timelineStart: 0, timelineEnd: 600_000, volume: 1, speed: 1 };

  it('uses a few points for a long clip with fades, and follows the gain', () => {
    const { param, points, valueAt } = fakeParam();
    scheduleGain(param, node, 0, 600_000, 5);
    expect(points.length).toBeLessThan(200);
    for (const ms of [0, 500, 999, 1000, 300_000, 598_500, 599_000, 600_000]) {
      expect(valueAt(5 + ms / 1000)).toBeCloseTo(audioGainAt(node, ms), 2);
    }
  });
});
