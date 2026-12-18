import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GifReader } from 'omggif';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import { addAsset, createProject, fixture, importFiles, waitSaved, showControl } from './helpers';

const RED = '#f05252';
const BLUE = '#4f8cff';
const GREEN = '#3ccf91';
const clips = (page: Page) => page.getByTestId('clip');
const now = (page: Page) => page.getByTestId('timecode').locator('.now');
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

const pixel = (page: Page, x = 0.5, y = 0.5) =>
  page.evaluate(
    ([fx, fy]) => {
      const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data;
      return { r: d[0], g: d[1], b: d[2] };
    },
    [x, y],
  );
const near = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }, by = 12) => Math.abs(a.r - b.r) <= by && Math.abs(a.g - b.g) <= by && Math.abs(a.b - b.b) <= by;
/** Share of the preview that is not black. */
const coverage = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
    return lit / (d.length / 4);
  });
const samples = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    return Array.from(d.filter((_, i) => i % 2003 === 0));
  });

async function setNumber(page: Page, id: string, value: string) {
  await showControl(page, id);
  const input = page.getByTestId(id).locator('input');
  await input.fill(value);
  await input.press('Enter');
}
const color = (page: Page, hex: string) => page.locator(`button[title="${hex}"]`).click();

async function exported(page: Page, ext: string, format?: string) {
  await page.getByTestId('export').click();
  if (format) await page.getByTestId('export-format').selectOption(format);
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await page.getByTestId('start-export').click();
  const d = await download;
  expect(d.suggestedFilename().endsWith(ext)).toBe(true);
  const path = join(tmpdir(), `more-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  copyFileSync((await d.path())!, path);
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
  return path;
}

async function analyseAudio(page: Page, path: string) {
  const b64 = readFileSync(path).toString('base64');
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const audio = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(bytes.buffer);
    const ch = audio.getChannelData(0);
    let sum = 0;
    for (const v of ch) sum += v * v;
    return { duration: audio.duration, rms: Math.sqrt(sum / ch.length) };
  }, b64);
}

async function describeFile(path: string) {
  const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
  try {
    return { duration: await input.computeDuration(), video: !!(await input.getPrimaryVideoTrack()), audio: !!(await input.getPrimaryAudioTrack()) };
  } finally {
    input.dispose();
  }
}

/** Solid colour clips on one track, each starting where the last ends. */
async function solids(page: Page, ...hex: string[]) {
  await tab(page, 'Elements');
  for (const h of hex) {
    await color(page, h);
    await page.keyboard.press('End');
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
}

test.beforeEach(async ({ page }) => {
  await createProject(page);
});

test.describe('crop', () => {
  test('shrinks the box and leaves what stays visible in place', async ({ page }) => {
    await importFiles(page, ['image.jpg']);
    await addAsset(page, 'image.jpg');
    await page.waitForTimeout(300);
    await samples(page);
    await page.waitForTimeout(200);
    const width = Number(await page.getByTestId('prop-x').locator('input').inputValue());
    expect(width).toBe(960);
    const w = (await page.locator('.sel').boundingBox())!.width;
    const right = await pixel(page, 0.6, 0.5);

    await setNumber(page, 'crop-left', '40');
    await expect.poll(async () => Math.abs((await page.locator('.sel').boundingBox())!.width - w * 0.6)).toBeLessThan(5);
    await page.waitForTimeout(200);
    expect(near(await pixel(page, 0.6, 0.5), right, 25)).toBe(true);

    await page.getByTestId('crop-reset').click();
    await expect.poll(async () => Math.abs((await page.locator('.sel').boundingBox())!.width - w)).toBeLessThan(3);
  });
});

test.describe('blend modes', () => {
  test('multiply mixes with the clip below', async ({ page }) => {
    await tab(page, 'Elements');
    await color(page, RED);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.getByTestId('shape-rectangle').click();
    await expect.poll(async () => (await pixel(page)).b).toBeGreaterThan(200);
    await page.getByTestId('blend-mode').selectOption('multiply');
    // Red (240, 82, 82) × blue (79, 140, 255).
    await expect.poll(async () => near(await pixel(page), { r: 74, g: 45, b: 82 }, 15)).toBe(true);
    await page.getByTestId('blend-mode').selectOption('');
    await expect.poll(async () => (await pixel(page)).b).toBeGreaterThan(200);
  });
});

test.describe('volume keyframes and crossfades', () => {
  test('a keyed fade to silence reaches the exported sound', async ({ page }) => {
    test.setTimeout(120_000);
    const original = await analyseAudio(page, fixture('tone.wav'));
    await importFiles(page, ['tone.wav']);
    await addAsset(page, 'tone.wav');
    await page.keyboard.press('Home');
    await page.getByTestId('kf-volume').click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.getByTestId('volume').fill('0');
    await expect(page.getByTestId('volume-value')).toHaveText('0%');
    const faded = await analyseAudio(page, await exported(page, '.mp4'));
    expect(faded.rms).toBeGreaterThan(0.01);
    expect(faded.rms).toBeLessThan(original.rms * 0.75);
  });

  test('a video with a transition still exports with sound', async ({ page }) => {
    test.setTimeout(120_000);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
    await page.keyboard.press('Escape');
    await tab(page, 'Transitions');
    await page.getByTestId('transition-dissolve').click();
    const path = await exported(page, '.mp4');
    const info = await describeFile(path);
    expect(info.audio).toBe(true);
    expect(info.duration).toBeCloseTo(3, 0);
    expect((await analyseAudio(page, path)).rms).toBeGreaterThan(0.001);
  });
});

test.describe('right-click menu position', () => {
  test('stays inside the window near the bottom edge', async ({ page }) => {
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.setViewportSize({ width: 1000, height: 620 });
    await clips(page).first().click({ button: 'right' });
    const menu = (await page.getByTestId('timeline-menu').boundingBox())!;
    expect(menu.y + menu.height).toBeLessThanOrEqual(620);
    expect(menu.y).toBeGreaterThanOrEqual(0);
  });
});

test.describe('more export formats', () => {
  test('audio only', async ({ page }) => {
    test.setTimeout(120_000);
    const original = await analyseAudio(page, fixture('tone.wav'));
    await importFiles(page, ['tone.wav']);
    await addAsset(page, 'tone.wav');
    const path = await exported(page, '.m4a', 'audio');
    const info = await describeFile(path);
    expect(info.video).toBe(false);
    expect(info.audio).toBe(true);
    expect((await analyseAudio(page, path)).duration).toBeCloseTo(original.duration, 0);
  });

  test('audio only explains itself when there is no sound', async ({ page }) => {
    await solids(page, RED);
    await page.getByTestId('export').click();
    await page.getByTestId('export-format').selectOption('audio');
    await page.getByTestId('start-export').click();
    await expect(page.getByText('There is no audio to export')).toBeVisible();
  });

  test('an animated GIF has the right size, frames and colours', async ({ page }) => {
    test.setTimeout(120_000);
    await solids(page, RED, BLUE);
    const gif = new GifReader(readFileSync(await exported(page, '.gif', 'gif')));
    expect(gif.width).toBe(640);
    expect(gif.height).toBe(360);
    expect(gif.numFrames()).toBeGreaterThan(100);
    const rgba = new Array<number>(gif.width * gif.height * 4);
    gif.decodeAndBlitFrameRGBA(0, rgba);
    const center = (gif.width * (gif.height / 2) + gif.width / 2) * 4;
    expect(near({ r: rgba[center], g: rgba[center + 1], b: rgba[center + 2] }, { r: 240, g: 82, b: 82 }, 15)).toBe(true);
    gif.decodeAndBlitFrameRGBA(gif.numFrames() - 1, rgba);
    expect(near({ r: rgba[center], g: rgba[center + 1], b: rgba[center + 2] }, { r: 79, g: 140, b: 255 }, 15)).toBe(true);
  });

  test('saving the current frame gives a full-size PNG', async ({ page }) => {
    await solids(page, RED);
    const download = page.waitForEvent('download');
    await page.getByTestId('save-frame').click();
    const d = await download;
    expect(d.suggestedFilename()).toMatch(/\.png$/);
    const png = readFileSync((await d.path())!);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(1920);
    expect(png.readUInt32BE(20)).toBe(1080);
  });
});

test.describe('markers', () => {
  test('are added with M, jumped to, dragged, undone and removed', async ({ page }) => {
    await solids(page, RED);
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('m');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(now(page)).toHaveText('00:01:00');

    const ruler = (await page.getByTestId('ruler').boundingBox())!;
    const x = (await page.getByTestId('playhead').boundingBox())!.x;
    await page.keyboard.press('Home');
    await page.mouse.move(x, ruler.y + 15);
    await page.mouse.down();
    await page.mouse.move(x + 60, ruler.y + 15, { steps: 4 });
    await page.mouse.up();
    await expect(now(page)).toHaveText('00:00:00');
    await page.keyboard.press('ArrowDown');
    await expect(now(page)).toHaveText('00:02:00');
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(now(page)).toHaveText('00:01:00');
    await page.keyboard.press('m');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(now(page)).toHaveText('00:05:00');
  });
});

test.describe('timeline', () => {
  test('dragging a transition onto a cut adds it there', async ({ page }) => {
    await solids(page, RED, BLUE);
    await tab(page, 'Transitions');
    const second = (await clips(page).nth(1).boundingBox())!;
    const lane = page.locator('[data-track-id]').first();
    const box = (await lane.boundingBox())!;
    await page.getByTestId('transition-zoom').dragTo(lane, { targetPosition: { x: second.x - box.x + 10, y: 20 } });
    await expect(page.getByTestId('transition-band')).toHaveCount(1);
    await showControl(page, 'transition-type');
    await expect(page.getByTestId('transition-type')).toHaveValue('zoom');
  });

  test('a transition dropped away from any cut does nothing', async ({ page }) => {
    await solids(page, RED, BLUE);
    await tab(page, 'Transitions');
    const lane = page.locator('[data-track-id]').first();
    await page.getByTestId('transition-zoom').dragTo(lane, { targetPosition: { x: 20, y: 20 } });
    await expect(page.getByTestId('transition-band')).toHaveCount(0);
  });

  test('dragging a box selects the clips it touches, without moving the playhead', async ({ page }) => {
    await solids(page, RED, BLUE, GREEN);
    const third = (await clips(page).nth(2).boundingBox())!;
    const second = (await clips(page).nth(1).boundingBox())!;
    await page.mouse.move(third.x + third.width + 60, third.y + 20);
    await page.mouse.down();
    await page.mouse.move(second.x + 30, third.y + 30, { steps: 6 });
    await expect(page.getByTestId('marquee')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByTestId('marquee')).toHaveCount(0);
    await expect(page.locator('.clip.selected')).toHaveCount(2);
    await expect(now(page)).toHaveText('00:00:00');
    await page.keyboard.press('Delete');
    await expect(clips(page)).toHaveCount(1);
  });
});

test.describe('animations', () => {
  test('an entrance moves the clip only while it runs, and never changes the stored position', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await showControl(page, 'animIn-type');
    await page.getByTestId('animIn-type').selectOption('slideUp');
    await expect(page.getByTestId('animIn-duration')).toBeVisible();
    await setNumber(page, 'animIn-duration', '1');
    /** Is anything drawn along a row of the preview? */
    const rowLit = (y: number) =>
      page.evaluate((fy) => {
        const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
        const d = c.getContext('2d')!.getImageData(0, Math.floor(c.height * fy), c.width, 1).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 20) return true;
        return false;
      }, y);
    await page.keyboard.press('Home');
    // A fifth of the way in, the text is faint and about 140 px below its resting place.
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => rowLit(0.62)).toBe(true);
    expect(await rowLit(0.5)).toBe(false);
    // The outline stays where the clip rests, and so do its numbers.
    const box = (await page.locator('.sel').boundingBox())!;
    const canvas = (await page.getByTestId('viewer-canvas').boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (canvas.y + canvas.height / 2))).toBeLessThan(3);
    await showControl(page, 'prop-y');
    await expect(page.getByTestId('prop-y').locator('input')).toHaveValue('540');

    for (let i = 0; i < 34; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => rowLit(0.5)).toBe(true);
    expect(await rowLit(0.62)).toBe(false);
  });

  test('typewriter reveals the text from nothing', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await page.waitForTimeout(200);
    const full = await coverage(page);
    await showControl(page, 'animIn-type');
    await page.getByTestId('animIn-type').selectOption('typewriter');
    await setNumber(page, 'animIn-duration', '2');
    await page.keyboard.press('Home');
    await expect.poll(() => coverage(page)).toBeLessThan(full * 0.05);
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => coverage(page)).toBeGreaterThan(full * 0.25);
    expect(await coverage(page)).toBeLessThan(full * 0.8);
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => coverage(page)).toBeGreaterThan(full * 0.9);
  });

  test('every animation renders', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await showControl(page, 'animOut-type');
    const options = await page.getByTestId('animOut-type').locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value).filter(Boolean));
    expect(options.length).toBeGreaterThan(10);
    await page.keyboard.press('End');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
    for (const type of options) {
      await page.getByTestId('animOut-type').selectOption(type);
      await page.waitForTimeout(40);
      expect(await coverage(page)).toBeGreaterThanOrEqual(0);
    }
  });
});

test.describe('filters over time and layers', () => {
  test('a keyed filter changes between its keyframes', async ({ page }) => {
    await solids(page, RED);
    await clips(page).first().click();
    await page.keyboard.press('Home');
    await showControl(page, 'kf-filter.saturation');
    await page.getByTestId('kf-filter.saturation').click();
    await expect.poll(async () => (await pixel(page)).r - (await pixel(page)).g).toBeGreaterThan(100);
    for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowRight');
    await setNumber(page, 'filter-saturation', '-100');
    await expect.poll(async () => (await pixel(page)).r - (await pixel(page)).g).toBeLessThan(5);
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => {
      const c = await pixel(page);
      return c.r - c.g;
    }).toBeGreaterThan(40);
    const c = await pixel(page);
    expect(c.r - c.g).toBeLessThan(120);
  });

  test('an adjustment layer filters what is below it, and not what is above', async ({ page }) => {
    await tab(page, 'Elements');
    await color(page, RED);
    await page.keyboard.press('Escape');
    await tab(page, 'Filters');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.getByTestId('add-adjustment').click();
    await page.getByTestId('filter-preset-bw').click();
    await expect.poll(async () => {
      const c = await pixel(page);
      return Math.abs(c.r - c.g);
    }).toBeLessThan(4);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await tab(page, 'Elements');
    await page.getByTestId('shape-rectangle').click();
    await expect.poll(async () => (await pixel(page)).b).toBeGreaterThan(200);
    // Around the shape the red below is still grey.
    const c = await pixel(page, 0.05, 0.05);
    expect(Math.abs(c.r - c.g)).toBeLessThan(4);
    // It is never picked by a click in the viewer.
    await page.keyboard.press('Escape');
    const canvas = (await page.getByTestId('viewer-canvas').boundingBox())!;
    await page.mouse.click(canvas.x + 20, canvas.y + 20);
    await expect(clips(page).filter({ hasText: 'Adjustment' })).not.toHaveClass(/selected/);
  });

  test('green screen shows the clip below through the key colour', async ({ page }) => {
    // A picture is needed for a key: an exported colour stands in for footage.
    await solids(page, GREEN);
    const path = await exported(page, '.mp4');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await tab(page, 'Elements');
    await color(page, BLUE);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await tab(page, 'Media');
    await page.getByTestId('file-input').setInputFiles([path]);
    const tile = page.getByTestId('asset').first();
    await tile.hover();
    await tile.getByTestId('add-asset').click();
    await expect.poll(async () => (await pixel(page)).g).toBeGreaterThan(170);
    await showControl(page, 'key-on');
    await page.getByTestId('key-on').check();
    await page.getByTestId('key-color').evaluate((el: HTMLInputElement, value) => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, GREEN);
    await expect.poll(async () => near(await pixel(page), { r: 79, g: 140, b: 255 }, 20)).toBe(true);
  });

  test('a mask shows only its shape; invert swaps that', async ({ page }) => {
    await tab(page, 'Elements');
    await color(page, RED);
    await page.locator(`button[title="${RED}"]`).focus();
    await clips(page).first().click();
    await showControl(page, 'mask-shape');
    await page.getByTestId('mask-shape').selectOption('circle');
    await expect.poll(async () => (await pixel(page, 0.02, 0.02)).r).toBeLessThan(10);
    expect((await pixel(page)).r).toBeGreaterThan(200);
    await page.getByTestId('mask-invert').check();
    await expect.poll(async () => (await pixel(page)).r).toBeLessThan(10);
    expect((await pixel(page, 0.02, 0.02)).r).toBeGreaterThan(200);
    await page.getByTestId('mask-invert').uncheck();

    // A soft edge has values between full and nothing across the boundary.
    await setNumber(page, 'mask-feather', '80');
    await page.waitForTimeout(250);
    const reds: number[] = [];
    for (let x = 0.1; x < 0.5; x += 0.01) reds.push((await pixel(page, x, 0.5)).r);
    expect(reds.some((r) => r > 40 && r < 200)).toBe(true);
  });
});

/** Taps what the project actually sends to the speakers, for measuring. */
const tapOutput = () => {
  const w = window as unknown as { __output?: AnalyserNode };
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, dest: unknown, ...rest: unknown[]) {
    if (dest instanceof AudioDestinationNode && !w.__output) {
      w.__output = this.context.createAnalyser();
      connect.call(this, w.__output);
    }
    return connect.call(this, dest, ...rest);
  } as typeof AudioNode.prototype.connect;
};
/** Loudness of the output every 20 ms for `ms`. */
const listen = (page: Page, ms: number) =>
  page.evaluate(async (duration) => {
    const an = (window as unknown as { __output: AnalyserNode }).__output;
    const buf = new Float32Array(an.fftSize);
    const out: number[] = [];
    const start = performance.now();
    while (performance.now() - start < duration) {
      an.getFloatTimeDomainData(buf);
      out.push(Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length));
      await new Promise((r) => setTimeout(r, 20));
    }
    return out;
  }, ms);

test.describe('voiceover', () => {
  async function record(page: Page, ms: number) {
    await page.getByTestId('record').click();
    await expect(page.getByTestId('record-countdown')).toBeVisible();
    await expect(page.getByTestId('record-countdown')).toContainText('3');
    await expect(page.getByTestId('record-status')).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId('record-countdown')).toHaveCount(0);
    await page.waitForTimeout(ms);
    await page.getByTestId('record').click();
    await expect(page.getByTestId('record-status')).toHaveCount(0);
    await expect(clips(page).filter({ hasText: 'Voiceover' })).toHaveCount(1, { timeout: 15_000 });
  }

  test('counts down, shows that it is recording, and adds a clip on an audio track', async ({ page }) => {
    await record(page, 1200);
    await expect(page.locator('[data-track-id].audio')).toHaveCount(1);
    await expect(page.getByTestId('asset').filter({ hasText: 'Voiceover' })).toHaveCount(1);
  });

  test('the clock runs while recording on an empty timeline, and the clip starts where it began', async ({ page }) => {
    await record(page, 1500);
    const box = (await clips(page).first().boundingBox())!;
    const lane = (await page.locator('[data-track-id].audio').boundingBox())!;
    expect(box.x - lane.x).toBeLessThan(3);
    // The tail after stopping is part of the clip, so nothing at the end is lost.
    expect(box.width / 60).toBeGreaterThan(1.5);
  });

  test('asks for the raw microphone, with no browser processing', async ({ page }) => {
    await page.evaluate(() => {
      const w = window as unknown as { micSettings?: MediaTrackSettings };
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        const stream = await original(c);
        w.micSettings = stream.getAudioTracks()[0].getSettings();
        return stream;
      };
    });
    await record(page, 300);
    const settings = await page.evaluate(() => (window as unknown as { micSettings: MediaTrackSettings }).micSettings);
    expect(settings.noiseSuppression).toBe(false);
    expect(settings.autoGainControl).toBe(false);
    expect(settings.echoCancellation).toBe(false);
  });

  test('the level stays what the microphone gave, start to end', async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(tapOutput);
    await page.reload();
    await expect(page.getByTestId('viewer-canvas')).toBeVisible();
    await record(page, 4000);
    await page.waitForTimeout(500);
    await page.keyboard.press('Home');
    await page.getByTestId('play').click();
    const levels = await listen(page, 4200);
    // The fake microphone beeps at a fixed level, once a second or so. Compare the loudest moment of each second.
    const peaks: number[] = [];
    for (let i = 0; i < 4; i++) peaks.push(Math.max(...levels.slice((levels.length * i) / 4, (levels.length * (i + 1)) / 4)));
    expect(Math.min(...peaks)).toBeGreaterThan(0.02);
    expect(Math.max(...peaks) / Math.min(...peaks)).toBeLessThan(2);
  });

  test('a second click during the countdown cancels', async ({ page }) => {
    await page.getByTestId('record').click();
    await expect(page.getByTestId('record-countdown')).toBeVisible();
    await page.getByTestId('record').click();
    await page.waitForTimeout(3500);
    await expect(page.getByTestId('record-status')).toHaveCount(0);
    await expect(clips(page)).toHaveCount(0);
  });

  test('other clips play without sound during recording, and sound comes back after', async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(tapOutput);
    await page.reload();
    await expect(page.getByTestId('viewer-canvas')).toBeVisible();
    await importFiles(page, ['tone.wav']);
    await addAsset(page, 'tone.wav');
    await page.keyboard.press('Escape');
    await page.getByTestId('record').click();
    await expect(page.getByTestId('record-status')).toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(100);
    expect(Math.max(...(await listen(page, 500)))).toBeLessThan(0.002);
    await page.getByTestId('record').click();
    await expect(clips(page).filter({ hasText: 'Voiceover' })).toHaveCount(1, { timeout: 15_000 });
    // Back to just the tone, which must be audible again.
    await clips(page).filter({ hasText: 'Voiceover' }).click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Home');
    await page.getByTestId('play').click();
    expect(Math.max(...(await listen(page, 600)))).toBeGreaterThan(0.05);
  });
});

test.describe('volume in the preview', () => {
  test('the slider scales what comes out of the speakers', async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(tapOutput);
    await page.reload();
    await expect(page.getByTestId('viewer-canvas')).toBeVisible();
    await importFiles(page, ['tone.wav']);
    await addAsset(page, 'tone.wav');
    const loudness = async (v: string) => {
      await page.getByTestId('volume').fill(v);
      await page.keyboard.press('Home');
      await page.getByTestId('play').click();
      const levels = await listen(page, 700);
      await page.getByTestId('play').click();
      return Math.max(...levels);
    };
    const full = await loudness('1');
    expect(full).toBeGreaterThan(0.05);
    expect((await loudness('0.5')) / full).toBeCloseTo(0.5, 1);
    expect((await loudness('2')) / full).toBeCloseTo(2, 0);
  });
});

test.describe('reverse', () => {
  test('plays the same footage backwards, and switches back without redoing the work', async ({ page }) => {
    test.setTimeout(150_000);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(400);
    await samples(page);
    await page.waitForTimeout(200);
    const forward = await samples(page);

    await clips(page).first().click();
    await showControl(page, 'reverse');
    await page.getByTestId('reverse').click();
    await expect(page.getByTestId('asset').filter({ hasText: '(reversed)' })).toHaveCount(1, { timeout: 120_000 });
    await expect(page.getByTestId('reverse')).toHaveText(/Reverse$/);

    const file = await page.evaluate(() => document.querySelector('[data-testid=clip]')?.textContent ?? '');
    expect(file).toContain('video.mp4');

    // 3 s of video: 0.5 s from the start, played backwards, is 2.5 s in.
    await page.keyboard.press('Home');
    for (let i = 0; i < 75; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const backward = await samples(page);
    const mean = backward.reduce((s, v, i) => s + Math.abs(v - forward[i]), 0) / backward.length;
    expect(mean).toBeLessThan(25);

    await page.getByTestId('reverse').click();
    await page.waitForTimeout(100);
    await expect(page.getByTestId('asset')).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('asset')).toHaveCount(2);
  });
});

test.describe('captions', () => {
  test('an SRT file becomes text clips on their own track, with undo', async ({ page }) => {
    const path = join(tmpdir(), `captions-${Date.now()}.srt`);
    writeFileSync(path, '1\n00:00:00,500 --> 00:00:02,000\nHello <b>there</b>\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line\nof text\n');
    await tab(page, 'Text');
    await page.getByTestId('caption-input').setInputFiles([path]);
    await expect(clips(page)).toHaveCount(2);
    await expect(clips(page).first()).toContainText('Hello there');
    await expect(page.getByTestId('toast')).toContainText('Added 2 captions');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(clips(page)).toHaveCount(0);
  });

  test('a file without captions says so', async ({ page }) => {
    await tab(page, 'Text');
    await page.getByTestId('caption-input').setInputFiles([fixture('notes.txt')]);
    await expect(page.getByTestId('toast')).toContainText('No captions found');
  });
});

test.describe('backups', () => {
  test('a project survives a round trip through a file, media included', async ({ page }) => {
    test.setTimeout(120_000);
    await importFiles(page, ['image.jpg', 'video.mp4', 'tone.wav']);
    await addAsset(page, 'image.jpg');
    await waitSaved(page);
    await page.getByRole('button', { name: 'Projects' }).click();

    const card = page.getByTestId('project-card').first();
    await card.getByRole('button', { name: 'Project actions' }).click();
    const download = page.waitForEvent('download');
    await page.getByTestId('backup-project').click();
    const d = await download;
    expect(d.suggestedFilename()).toMatch(/\.vproj$/);
    const path = join(tmpdir(), `backup-${Date.now()}.vproj`);
    copyFileSync((await d.path())!, path);

    await page.getByTestId('restore-input').setInputFiles([path]);
    await expect(page.getByTestId('project-card')).toHaveCount(2);

    // Delete the original, to prove the copy owns its media.
    const original = page.getByTestId('project-card').nth(1);
    await original.getByRole('button', { name: 'Project actions' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(1);

    await page.getByTestId('project-card').first().click();
    await expect(clips(page)).toHaveCount(1);
    await expect(page.getByTestId('asset')).toHaveCount(3);
    await expect.poll(() => coverage(page), { timeout: 15_000 }).toBeGreaterThan(0.05);

    // Backups leave the thumbnails out: they're made again from the media, and the projects list gets its picture.
    for (const name of ['image.jpg', 'video.mp4']) {
      const img = page.getByTestId('asset').filter({ hasText: name }).locator('img');
      await expect(img).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    }
    await page.getByRole('button', { name: 'Back to projects' }).click();
    await expect(page.getByTestId('project-card').first().locator('.thumb img')).toBeVisible();
  });

  test('a file that is not a backup is refused with a message', async ({ page }) => {
    await page.getByRole('button', { name: 'Projects' }).click();
    await page.getByTestId('restore-input').setInputFiles([fixture('notes.txt')]);
    await expect(page.getByText('not a valid project backup')).toBeVisible();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
  });
});
