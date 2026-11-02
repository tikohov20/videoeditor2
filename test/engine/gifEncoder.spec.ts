// @vitest-environment node
import { GifReader } from 'omggif';
import { GifEncoder } from '../../src/engine/export/gifEncoder';

function frame(w: number, h: number, paint: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...paint(x, y), 255], (y * w + x) * 4);
  return data;
}

describe('GifEncoder', () => {
  it('writes a valid file a decoder reads back frame by frame', () => {
    const encoder = new GifEncoder(32, 16, 7);
    encoder.addFrame(frame(32, 16, () => [255, 0, 0]));
    encoder.addFrame(frame(32, 16, () => [0, 0, 255]));
    const gif = new GifReader(new Uint8Array(encoder.finish()));
    expect([gif.width, gif.height, gif.numFrames()]).toEqual([32, 16, 2]);
    expect(gif.frameInfo(0).delay).toBe(7);
    const out = new Array<number>(32 * 16 * 4);
    gif.decodeAndBlitFrameRGBA(0, out);
    expect(out.slice(0, 3)).toEqual([255, 0, 0]);
    gif.decodeAndBlitFrameRGBA(1, out);
    expect(out.slice(0, 3)).toEqual([0, 0, 255]);
  });

  it('keeps a gradient close to the original with its palette', () => {
    const encoder = new GifEncoder(256, 8, 4);
    const paint = (x: number): [number, number, number] => [x, 255 - x, 128];
    encoder.addFrame(frame(256, 8, paint));
    const gif = new GifReader(new Uint8Array(encoder.finish()));
    const out = new Array<number>(256 * 8 * 4);
    gif.decodeAndBlitFrameRGBA(0, out);
    let worst = 0;
    for (let x = 0; x < 256; x++) worst = Math.max(worst, Math.abs(out[x * 4] - x));
    expect(worst).toBeLessThan(16);
  });
});
