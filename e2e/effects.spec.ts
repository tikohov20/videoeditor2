import { expect, test, type Page } from '@playwright/test';
import { copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import { addAsset, createProject, importFiles, showControl } from './helpers';

const RED = '#f05252';
const BLUE = '#4f8cff';
const clips = (page: Page) => page.getByTestId('clip');

/** Colour at a point of the preview, in fractions of its size. */
const pixel = (page: Page, x = 0.5, y = 0.5) =>
  page.evaluate(
    ([fx, fy]) => {
      const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data;
      return { r: d[0], g: d[1], b: d[2] };
    },
    [x, y],
  );
const canvasHash = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
    return h;
  });
/** Largest difference between colour channels over a grid of the preview: 0 means perfectly grey. */
const colorfulness = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let most = 0;
    for (let i = 0; i < d.length; i += 4 * 97) most = Math.max(most, Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2]));
    return most;
  });

async function setNumber(page: Page, id: string, value: string) {
  await showControl(page, id);
  const input = page.getByTestId(id).locator('input');
  await input.fill(value);
  await input.press('Enter');
}

/** A red and a blue full-frame clip, touching at 5 s. */
async function twoColors(page: Page) {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.locator(`button[title="${RED}"]`).click();
  await page.keyboard.press('End');
  await page.locator(`button[title="${BLUE}"]`).click();
  await page.keyboard.press('Escape');
  await expect(clips(page)).toHaveCount(2);
  await page.getByRole('tab', { name: 'Transitions' }).click();
}

async function goToCut(page: Page) {
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('timecode').locator('.now')).toHaveText('00:05:00');
}

test.beforeEach(async ({ page }) => {
  await createProject(page);
});

test.describe('transitions', () => {
  test('a dissolve blends the two clips around the cut, and only there', async ({ page }) => {
    await twoColors(page);
    await page.getByTestId('transition-dissolve').click();
    await expect(page.getByTestId('transition-band')).toHaveCount(1);
    await goToCut(page);
    // Half way between red (240, 82, 82) and blue (79, 140, 255).
    await expect.poll(async () => Math.abs((await pixel(page)).r - 160)).toBeLessThan(25);
    let c = await pixel(page);
    expect(Math.abs(c.b - 168)).toBeLessThan(25);

    await page.keyboard.press('Home');
    await expect.poll(async () => (await pixel(page)).r).toBeGreaterThan(230);
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await pixel(page)).b).toBeGreaterThan(245);
    c = await pixel(page);
    expect(c.r).toBeLessThan(90);
  });

  test.describe('look at the cut', () => {
    const left = { x: 0.1, y: 0.5 };
    const right = { x: 0.9, y: 0.5 };
    const isRed = (c: { r: number; b: number }) => c.r > c.b + 100;
    const isBlue = (c: { r: number; b: number }) => c.b > c.r + 100;

    for (const [type, first, second] of [
      ['wipeLeft', isRed, isBlue],
      ['wipeRight', isBlue, isRed],
      ['slideLeft', isRed, isBlue],
      ['slideRight', isBlue, isRed],
    ] as const) {
      test(`${type} splits the frame the right way round`, async ({ page }) => {
        await twoColors(page);
        await page.getByTestId(`transition-${type}`).click();
        await goToCut(page);
        await expect.poll(async () => first(await pixel(page, left.x, left.y)) && second(await pixel(page, right.x, right.y))).toBe(true);
      });
    }

    test('wipe up and down split top from bottom', async ({ page }) => {
      await twoColors(page);
      await page.getByTestId('transition-wipeUp').click();
      await goToCut(page);
      await expect.poll(async () => isRed(await pixel(page, 0.5, 0.1)) && isBlue(await pixel(page, 0.5, 0.9))).toBe(true);
      await page.getByTestId('transition-wipeDown').click();
      await expect.poll(async () => isBlue(await pixel(page, 0.5, 0.1)) && isRed(await pixel(page, 0.5, 0.9))).toBe(true);
    });

    test('dips pass through black or white; iris opens from the center', async ({ page }) => {
      await twoColors(page);
      await page.getByTestId('transition-dipBlack').click();
      await goToCut(page);
      await expect.poll(async () => (await pixel(page)).r).toBeLessThan(10);
      await page.getByTestId('transition-dipWhite').click();
      await expect.poll(async () => (await pixel(page)).g).toBeGreaterThan(245);
      await page.getByTestId('transition-iris').click();
      await expect.poll(async () => isBlue(await pixel(page)) && isRed(await pixel(page, 0.01, 0.01))).toBe(true);
    });
  });

  test('every type renders its own picture without errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type()) && /shader|effects|webgl/i.test(m.text())) errors.push(m.text());
    });
    await importFiles(page, ['image.jpg', 'video.mp4']);
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Transitions' }).click();
    await goToCut(page);
    await page.waitForTimeout(300);
    const buttons = page.locator('[data-testid^="transition-"]:not([data-testid="transition-band"])');
    const count = await buttons.count();
    expect(count).toBe(16);
    const seen = new Set<number>();
    await canvasHash(page);
    for (let i = 0; i < count; i++) {
      await buttons.nth(i).click();
      await page.waitForTimeout(150);
      seen.add(await canvasHash(page));
    }
    expect(seen.size).toBe(count);
    expect(errors).toEqual([]);
  });

  test('the marker on a cut adds, then opens; length, removal and undo work', async ({ page }) => {
    await twoColors(page);
    const lane = page.locator('[data-track-id]').first();
    await lane.hover();
    await page.getByTestId('cut').click();
    await expect(page.getByTestId('transition-band')).toHaveCount(1);
    await showControl(page, 'transition-type');
    await expect(page.getByTestId('transition-type')).toHaveValue('dissolve');
    const narrow = (await page.getByTestId('transition-band').boundingBox())!.width;
    await setNumber(page, 'transition-duration', '1');
    expect((await page.getByTestId('transition-band').boundingBox())!.width).toBeCloseTo(narrow * 2, 0);

    await page.keyboard.press('Escape');
    await page.getByTestId('cut').click();
    await expect(page.getByTestId('transition-type')).toHaveValue('dissolve');
    await page.getByTestId('transition-remove').click();
    await expect(page.getByTestId('transition-band')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('transition-band')).toHaveCount(1);
  });

  test('moving the next clip away switches it off; moving it back restores it', async ({ page }) => {
    await twoColors(page);
    await page.getByTestId('transition-dissolve').click();
    const second = clips(page).nth(1);
    const b = (await second.boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 140, b.y + 20, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId('transition-band')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('transition-band')).toHaveCount(1);
  });

  test('without touching clips the panel explains what to do', async ({ page }) => {
    await page.getByRole('tab', { name: 'Transitions' }).click();
    await page.getByTestId('transition-dissolve').click();
    await expect(page.getByTestId('toast')).toContainText('next to each other');
  });

  test('video keeps moving through a transition during playback', async ({ page }) => {
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Transitions' }).click();
    await page.getByTestId('transition-dissolve').click();
    await page.keyboard.press('Home');
    for (let pass = 0; pass < 2; pass++) {
      await page.keyboard.press('Home');
      await page.waitForTimeout(200);
      await page.getByTestId('play').click();
      await expect.poll(() => page.getByTestId('timecode').locator('.now').innerText(), { intervals: [30] }).toMatch(/^00:01:[01]/);
      const seen = new Set<number>();
      for (let i = 0; i < 6; i++) {
        seen.add(await canvasHash(page));
        await page.waitForTimeout(80);
      }
      expect(seen.size).toBeGreaterThan(2);
      await page.getByTestId('play').click();
    }
  });
});

test.describe('filters', () => {
  test.beforeEach(async ({ page }) => {
    await importFiles(page, ['image.jpg']);
    await addAsset(page, 'image.jpg');
    await page.getByRole('tab', { name: 'Filters' }).click();
    await expect.poll(() => colorfulness(page)).toBeGreaterThan(10);
  });

  test('B&W removes colour; undo brings it back; None clears it', async ({ page }) => {
    await page.getByTestId('filter-preset-bw').click();
    await expect.poll(() => colorfulness(page)).toBeLessThan(4);
    await expect(page.getByTestId('filter-preset-bw')).toHaveClass(/on/);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => colorfulness(page)).toBeGreaterThan(10);
    await page.getByTestId('filter-preset-bw').click();
    await page.getByTestId('filter-preset-none').click();
    await expect.poll(() => colorfulness(page)).toBeGreaterThan(10);
  });

  test('a filter leaves the picture exactly in place', async ({ page }) => {
    // A filter that does nothing visible, forced through the GPU path, must match the plain drawing.
    const plain = await page.evaluate(() => {
      const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
      return Array.from(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4001 === 0));
    });
    await setNumber(page, 'filter-sharpen', '0.01');
    await page.waitForTimeout(300);
    const processed = await page.evaluate(() => {
      const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
      return Array.from(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4001 === 0));
    });
    const mean = processed.reduce((s, v, i) => s + Math.abs(v - plain[i]), 0) / processed.length;
    expect(mean).toBeLessThan(6);
  });

  test('sliders act in the expected direction', async ({ page }) => {
    const center = async () => {
      await page.waitForTimeout(200);
      return pixel(page);
    };
    const luma = (c: { r: number; g: number; b: number }) => c.r + c.g + c.b;
    await page.waitForTimeout(200);
    await canvasHash(page);
    await page.waitForTimeout(200);
    const before = await center();
    await setNumber(page, 'filter-brightness', '60');
    expect(luma(await center())).toBeGreaterThan(luma(before));
    await setNumber(page, 'filter-brightness', '-60');
    expect(luma(await center())).toBeLessThan(luma(before));
    await showControl(page, 'filter-reset');
    await page.getByTestId('filter-reset').click();

    await setNumber(page, 'filter-temperature', '100');
    const warm = await center();
    await setNumber(page, 'filter-temperature', '-100');
    const cool = await center();
    expect(warm.r - warm.b).toBeGreaterThan(cool.r - cool.b + 20);
    await page.getByTestId('filter-reset').click();

    const corner = await pixel(page, 0.02, 0.02);
    await setNumber(page, 'filter-vignette', '100');
    await page.waitForTimeout(200);
    expect(luma(await pixel(page, 0.02, 0.02))).toBeLessThan(luma(corner) * 0.6 + 3);
  });

  test('blur softens a shape', async ({ page }) => {
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.getByTestId('shape-rectangle').click();
    // Just outside the rectangle's top edge: dark until blur spreads the edge over it.
    const box = (await page.locator('.sel').first().boundingBox())!;
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    const x = (box.x + box.width / 2 - c.x) / c.width;
    const y = (box.y - 4 - c.y) / c.height;
    await page.waitForTimeout(200);
    const before = await pixel(page, x, y);
    await setNumber(page, 'filter-blur', '40');
    await expect.poll(async () => (await pixel(page, x, y)).b - before.b).toBeGreaterThan(15);
  });

  test('applying with nothing selected explains why', async ({ page }) => {
    await page.keyboard.press('Escape');
    await page.getByTestId('filter-preset-bw').click();
    await expect(page.getByTestId('toast')).toContainText('Select a clip');
  });
});

test.describe('export', () => {
  async function exportAndReimport(page: Page) {
    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByTestId('start-export').click();
    const path = join(tmpdir(), `effects-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`);
    copyFileSync((await (await download).path())!, path);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Home');
    await page.getByRole('tab', { name: 'Media' }).click();
    await page.getByTestId('file-input').setInputFiles([path]);
    const tile = page.getByTestId('asset').filter({ hasText: 'effects-' });
    await tile.hover();
    await tile.getByTestId('add-asset').click();
    await page.keyboard.press('Escape');
    return path;
  }

  test('a transition reaches the file, at the right moment and length', async ({ page }) => {
    test.setTimeout(120_000);
    await twoColors(page);
    await page.getByTestId('transition-dissolve').click();
    const path = await exportAndReimport(page);

    const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
    expect(await input.computeDuration()).toBeCloseTo(10, 0);
    input.dispose();

    await expect.poll(async () => (await pixel(page)).r, { timeout: 15_000 }).toBeGreaterThan(220);
    for (let i = 0; i < 150; i++) await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('timecode').locator('.now')).toHaveText('00:05:00');
    await expect.poll(async () => Math.abs((await pixel(page)).r - 160), { timeout: 10_000 }).toBeLessThan(30);
  });

  test('a filter reaches the file', async ({ page }) => {
    test.setTimeout(120_000);
    await importFiles(page, ['image.jpg']);
    await addAsset(page, 'image.jpg');
    await page.getByRole('tab', { name: 'Filters' }).click();
    await page.getByTestId('filter-preset-bw').click();
    await exportAndReimport(page);
    await expect.poll(async () => (await pixel(page)).r + (await pixel(page)).g, { timeout: 15_000 }).toBeGreaterThan(10);
    await page.waitForTimeout(300);
    // Video compression leaves a little colour noise.
    expect(await colorfulness(page)).toBeLessThan(15);
  });

  test('a cut video with a transition exports at its full length', async ({ page }) => {
    test.setTimeout(120_000);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Transitions' }).click();
    await page.getByTestId('transition-glitch').click();
    const path = await exportAndReimport(page);
    const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
    expect(await input.computeDuration()).toBeCloseTo(3, 0);
    input.dispose();
  });
});
