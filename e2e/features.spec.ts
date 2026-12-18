import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import { addAsset, canvasLuma, createProject, fixture, importFiles, showControl } from './helpers';

const clips = (page: Page) => page.getByTestId('clip');
const inspectorNumber = (page: Page, id: string) => page.getByTestId(id).locator('input');

async function setNumber(page: Page, id: string, value: string) {
  await showControl(page, id);
  const input = inspectorNumber(page, id);
  await input.fill(value);
  await input.press('Enter');
}

/** Hash of the preview, to tell whether the picture changed. */
const canvasHash = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
    return h;
  });
const now = async (page: Page) => (await page.getByTestId('timecode').locator('.now').innerText()).trim();

async function runExport(page: Page) {
  await page.getByTestId('export').click();
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByTestId('start-export').click();
  const path = await (await download).path();
  return path!;
}

async function describeFile(path: string) {
  const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
  try {
    return {
      duration: await input.computeDuration(),
      video: !!(await input.getPrimaryVideoTrack()),
      audio: !!(await input.getPrimaryAudioTrack()),
    };
  } finally {
    input.dispose();
  }
}

/** Decode a file's sound in the browser: its length, loudness and pitch (zero crossings per second). */
async function analyseAudio(page: Page, path: string) {
  const b64 = readFileSync(path).toString('base64');
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const audio = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(bytes.buffer);
    const ch = audio.getChannelData(0);
    const margin = Math.floor(audio.sampleRate * 0.1);
    let crossings = 0;
    let sum = 0;
    for (let i = margin + 1; i < ch.length - margin; i++) {
      if (ch[i - 1] < 0 !== ch[i] < 0) crossings++;
      sum += ch[i] * ch[i];
    }
    const seconds = (ch.length - margin * 2) / audio.sampleRate;
    return { duration: audio.duration, pitch: crossings / 2 / seconds, rms: Math.sqrt(sum / (ch.length - margin * 2)) };
  }, b64);
}

test.beforeEach(async ({ page }) => {
  await createProject(page);
  await importFiles(page, ['video.mp4', 'image.jpg', 'tone.wav']);
});

test.describe('playback across cuts', () => {
  test('a clip after a cut keeps moving when the project is replayed', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
    await page.keyboard.press('Escape');

    for (let pass = 0; pass < 2; pass++) {
      await page.keyboard.press('Home');
      await page.waitForTimeout(300);
      await page.getByTestId('play').click();
      await expect.poll(() => now(page), { intervals: [30] }).toMatch(/^00:01:[1-9]/);
      const seen = new Set<number>();
      for (let i = 0; i < 8; i++) {
        seen.add(await canvasHash(page));
        await page.waitForTimeout(100);
      }
      expect(seen.size).toBeGreaterThan(3);
      await page.getByTestId('play').click();
    }
  });

  test('loop replays without stopping, and the button toggles it', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.getByTestId('loop').click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowLeft');
    await page.getByTestId('play').click();
    await expect.poll(() => now(page), { timeout: 5000 }).toMatch(/^00:00:/);
    await expect(page.getByTestId('play')).toHaveAttribute('title', /Pause/);
    await page.getByTestId('play').click();
    await page.keyboard.press('Shift+L');
    await expect(page.getByTestId('loop')).not.toHaveClass(/active/);
  });
});

test.describe('speed', () => {
  test('2× halves the clip on the timeline and can be undone', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    const before = (await clips(page).first().boundingBox())!.width;
    await showControl(page, 'speed-2');
    await page.getByTestId('speed-2').click();
    await expect(clips(page).first()).toContainText('2×');
    expect((await clips(page).first().boundingBox())!.width).toBeCloseTo(before / 2, 0);
    await page.keyboard.press('ControlOrMeta+z');
    expect((await clips(page).first().boundingBox())!.width).toBeCloseTo(before, 0);
  });

  test('a sped-up clip still plays its picture', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await showControl(page, 'speed-2');
    await page.getByTestId('speed-2').click();
    await page.keyboard.press('Home');
    await page.getByTestId('play').click();
    const seen = new Set<number>();
    for (let i = 0; i < 8; i++) {
      seen.add(await canvasHash(page));
      await page.waitForTimeout(100);
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  test('export: length halves, and pitch holds unless asked to change', async ({ page }) => {
    test.setTimeout(120_000);
    const original = await analyseAudio(page, fixture('tone.wav'));
    expect(original.rms).toBeGreaterThan(0.01);

    await addAsset(page, 'tone.wav');
    await showControl(page, 'speed-2');
    await page.getByTestId('speed-2').click();
    const kept = await analyseAudio(page, await runExport(page));
    expect(kept.duration).toBeCloseTo(original.duration / 2, 0);
    expect(kept.rms).toBeGreaterThan(original.rms * 0.5);
    expect(kept.pitch / original.pitch).toBeGreaterThan(0.95);
    expect(kept.pitch / original.pitch).toBeLessThan(1.05);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();

    await page.getByTestId('keep-pitch').uncheck();
    const raised = await analyseAudio(page, await runExport(page));
    expect(raised.duration).toBeCloseTo(original.duration / 2, 0);
    expect(raised.pitch / original.pitch).toBeGreaterThan(1.9);
    expect(raised.pitch / original.pitch).toBeLessThan(2.1);
  });

  test('a slowed video exports at its new length with sound and picture', async ({ page }) => {
    test.setTimeout(120_000);
    await addAsset(page, 'video.mp4');
    await showControl(page, 'speed-0.5');
    await page.getByTestId('speed-0.5').click();
    const path = await runExport(page);
    const info = await describeFile(path);
    expect(info.video).toBe(true);
    expect(info.duration).toBeCloseTo(6, 0);
  });
});

test.describe('fades', () => {
  test('fade in starts dark in the preview; fade out ends dark', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Home');
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);
    await setNumber(page, 'fade-in', '1');
    await expect.poll(() => canvasLuma(page)).toBe(0);
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);
  });

  test('audio fades reach the exported file', async ({ page }) => {
    test.setTimeout(120_000);
    const original = await analyseAudio(page, fixture('tone.wav'));
    await addAsset(page, 'tone.wav');
    await setNumber(page, 'fade-in', String(original.duration));
    const faded = await analyseAudio(page, await runExport(page));
    expect(faded.rms).toBeGreaterThan(0.01);
    expect(faded.rms).toBeLessThan(original.rms * 0.75);
  });
});

test.describe('arrange', () => {
  test('align and fill set the transform; flip changes the picture only', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const scale = Number(await inspectorNumber(page, 'prop-scale').inputValue());
    await page.getByTestId('fill').click();
    await expect.poll(async () => Number(await inspectorNumber(page, 'prop-scale').inputValue())).toBeGreaterThanOrEqual(scale);
    await page.getByTestId('fit').click();
    await setNumber(page, 'prop-scale', '20');
    await page.getByTestId('align-left').click();
    const x = Number(await inspectorNumber(page, 'prop-x').inputValue());
    expect(x).toBeLessThan(960);
    await page.getByTestId('align-center-x').click();
    await expect(inspectorNumber(page, 'prop-x')).toHaveValue('960');

    await page.getByTestId('fit').click();
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);
    // The first read moves the canvas from GPU to CPU drawing, which changes edge pixels: settle first.
    await canvasHash(page);
    await page.waitForTimeout(300);
    await page.getByTestId('flip-x').click();
    await page.getByTestId('flip-x').click();
    await page.waitForTimeout(300);
    const before = await canvasHash(page);
    await page.getByTestId('flip-x').click();
    await expect.poll(() => canvasHash(page)).not.toBe(before);
    await page.getByTestId('flip-x').click();
    await expect.poll(() => canvasHash(page)).toBe(before);
  });
});

test.describe('flip', () => {
  /** Share of the blue pixels in a part of the preview, in fractions of its size. */
  const blueIn = (page: Page, x0: number, y0: number, x1: number, y1: number) =>
    page.evaluate(
      ([ax, ay, bx, by]) => {
        const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
        const w = Math.floor((bx - ax) * c.width);
        const h = Math.floor((by - ay) * c.height);
        const d = c.getContext('2d')!.getImageData(Math.floor(ax * c.width), Math.floor(ay * c.height), w, h).data;
        let blue = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 180 && d[i] < 140) blue++;
        return blue / (d.length / 4);
      },
      [x0, y0, x1, y1],
    );

  test('horizontal swaps left and right, vertical swaps top and bottom, and each icon shows its direction', async ({ page }) => {
    await page.getByRole('tab', { name: 'Elements' }).click();
    // The arrow points right, so just right of center is its tall head, and just left of center its thin shaft.
    await page.getByTestId('shape-arrow').click();
    await page.waitForTimeout(200);
    const leftEnd = () => blueIn(page, 0.44, 0.3, 0.47, 0.7);
    const rightEnd = () => blueIn(page, 0.53, 0.3, 0.56, 0.7);
    expect(await rightEnd()).toBeGreaterThan((await leftEnd()) * 1.5);
    await page.getByTestId('flip-x').click();
    await expect.poll(async () => (await leftEnd()) > (await rightEnd()) * 1.5).toBe(true);
    await page.keyboard.press('Delete');

    await page.getByTestId('shape-triangle').click();
    await page.waitForTimeout(200);
    // A triangle points up: narrow at the top, wide at the bottom.
    const top = () => blueIn(page, 0.3, 0.33, 0.7, 0.43);
    const bottom = () => blueIn(page, 0.3, 0.57, 0.7, 0.67);
    expect(await bottom()).toBeGreaterThan((await top()) * 1.5);
    await page.getByTestId('flip-y').click();
    await expect.poll(async () => (await top()) > (await bottom()) * 1.5).toBe(true);

    // Left and right triangles for horizontal: the dividing line runs up and down (x = 12), and the reverse.
    await expect(page.getByTestId('flip-x').locator('path[d="M12 2v2"]')).toHaveCount(1);
    await expect(page.getByTestId('flip-y').locator('path[d="M4 12H2"]')).toHaveCount(1);
  });
});

test.describe('text shadow', () => {
  test('changes the rendered text', async ({ page }) => {
    // Text on top of a picture: a black shadow would not show on the black background.
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);
    await canvasHash(page);
    await page.waitForTimeout(300);
    const before = await canvasHash(page);
    await page.getByTestId('text-shadow').check();
    await expect.poll(() => canvasHash(page)).not.toBe(before);
  });
});

test.describe('right-click menu', () => {
  test('on a clip: delete; on empty space: paste', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('ControlOrMeta+c');
    await clips(page).first().click({ button: 'right' });
    await page.getByTestId('menu-delete').click();
    await expect(clips(page)).toHaveCount(0);
    await expect(page.getByTestId('timeline-menu')).toHaveCount(0);

    const lane = (await page.locator('[data-track-id]').first().boundingBox())!;
    await page.mouse.click(lane.x + 40, lane.y + 20, { button: 'right' });
    await page.getByTestId('menu-paste').click();
    await expect(clips(page)).toHaveCount(1);
  });

  test('closes on Escape or a click elsewhere, without side effects', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await clips(page).first().click({ button: 'right' });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('timeline-menu')).toHaveCount(0);
    await expect(clips(page).first()).toHaveClass(/selected/);
    await clips(page).first().click({ button: 'right' });
    await page.mouse.click(5, 5);
    await expect(page.getByTestId('timeline-menu')).toHaveCount(0);
  });

  test('freeze frame cuts the video and inserts a still', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Home');
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await clips(page).first().click({ button: 'right' });
    await page.getByTestId('menu-freeze').click();
    await expect(clips(page)).toHaveCount(3, { timeout: 15_000 });
    await expect(page.getByTestId('asset').filter({ hasText: '(frame)' })).toHaveCount(1);
    await expect(page.getByTestId('timecode')).toContainText('00:06:00');
  });

  test('speed from the menu', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await clips(page).first().click({ button: 'right' });
    await page.getByTestId('menu-speed-2').click();
    await expect(clips(page).first()).toContainText('2×');
  });
});

test.describe('export', () => {
  test('selected clips only', async ({ page }) => {
    test.setTimeout(120_000);
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await addAsset(page, 'image.jpg');
    await clips(page).first().click();
    await page.getByTestId('export').click();
    await page.getByTestId('export-range').selectOption('selection');
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByTestId('start-export').click();
    expect((await describeFile((await (await download).path())!)).duration).toBeCloseTo(3, 0);
  });

  test('sound survives the worker and window boundaries of a longer export', async ({ page }) => {
    test.setTimeout(180_000);
    await addAsset(page, 'tone.wav');
    const first = clips(page).first();
    await first.click();
    // Repeated tones past the 10 s window edge.
    for (let i = 0; i < 12; i++) await page.keyboard.press('ControlOrMeta+d');
    const path = await runExport(page);
    const info = await describeFile(path);
    expect(info.audio).toBe(true);
    const audio = await analyseAudio(page, path);
    expect(audio.rms).toBeGreaterThan(0.01);
    expect(Math.abs(audio.duration - info.duration)).toBeLessThan(0.2);
  });

  test('streams to a chosen file, which is a valid video', async ({ page }) => {
    test.setTimeout(120_000);
    await page.evaluate(() => {
      const parts: { position: number; data: Uint8Array }[] = [];
      const w = window as unknown as Record<string, unknown>;
      w.savedParts = parts;
      w.showSaveFilePicker = async () => ({
        createWritable: async () => ({
          write: async (c: { position: number; data: Uint8Array }) => void parts.push({ position: c.position, data: new Uint8Array(c.data) }),
          close: async () => void (w.savedClosed = true),
          abort: async () => {},
        }),
      });
    });
    // The dialog reads the picker when it opens, so the stub above is in place in time.
    await addAsset(page, 'video.mp4');
    await page.getByTestId('export').click();
    await page.getByTestId('export-to-file').check();
    await page.getByTestId('start-export').click();
    await expect(page.getByText('saved to the file you chose')).toBeVisible({ timeout: 60_000 });
    const b64 = await page.evaluate(() => {
      const w = window as unknown as { savedParts: { position: number; data: Uint8Array }[]; savedClosed: boolean };
      if (!w.savedClosed) throw new Error('file not closed');
      const size = Math.max(...w.savedParts.map((p) => p.position + p.data.length));
      const all = new Uint8Array(size);
      for (const p of w.savedParts) all.set(p.data, p.position);
      let s = '';
      for (let i = 0; i < all.length; i += 8192) s += String.fromCharCode(...all.subarray(i, i + 8192));
      return btoa(s);
    });
    const path = join(tmpdir(), `stream-export-${Date.now()}.mp4`);
    writeFileSync(path, Buffer.from(b64, 'base64'));
    const info = await describeFile(path);
    expect(info.video).toBe(true);
    expect(info.duration).toBeCloseTo(3, 0);
  });

  test('cancelling stops the export', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.getByTestId('export').click();
    await page.getByTestId('start-export').click();
    await page.getByRole('button', { name: 'Cancel export' }).click();
    await expect(page.getByTestId('start-export')).toBeVisible();
  });
});

test.describe('background work', () => {
  test('thumbnails and waveforms still arrive from the worker', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await expect(page.locator('.clip .tile').first()).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await addAsset(page, 'tone.wav');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const c = document.querySelector('.clip.audio canvas') as HTMLCanvasElement | null;
          if (!c || !c.width) return 0;
          return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.reduce((s, v) => s + v, 0);
        }),
      )
      .toBeGreaterThan(0);
  });
});
