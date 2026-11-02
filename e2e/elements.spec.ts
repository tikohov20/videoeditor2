import { expect, test, type Page } from '@playwright/test';
import { copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject } from './helpers';

const clips = (page: Page) => page.getByTestId('clip');

/** Share of the preview's pixels that are not black, and of those that are mostly blue or near white. */
const coverage = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    let blue = 0;
    let white = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
      if (d[i + 2] > 180 && d[i] < 140) blue++;
      if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) white++;
    }
    const total = d.length / 4;
    return { lit: lit / total, blue: blue / total, white: white / total };
  });

async function setNumber(page: Page, id: string, value: string) {
  const input = page.getByTestId(id).locator('input');
  await input.fill(value);
  await input.press('Enter');
}

test.beforeEach(async ({ page }) => {
  await createProject(page);
});

test.describe('text scale', () => {
  test('makes the text itself bigger, without rewrapping it', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await expect.poll(async () => (await coverage(page)).lit).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    const normal = (await coverage(page)).lit;

    await setNumber(page, 'prop-scale', '200');
    // Twice the size in each direction is four times the area.
    await expect.poll(async () => (await coverage(page)).lit / normal).toBeGreaterThan(3);
    expect((await coverage(page)).lit / normal).toBeLessThan(5);

    await setNumber(page, 'prop-scale', '50');
    await expect.poll(async () => (await coverage(page)).lit / normal).toBeLessThan(0.4);
  });

  test('a corner handle grows the text', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await page.waitForTimeout(200);
    const normal = (await coverage(page)).lit;
    const handle = (await page.locator('[data-handle=se]').boundingBox())!;
    await page.mouse.move(handle.x + 4, handle.y + 4);
    await page.mouse.down();
    await page.mouse.move(handle.x + 50, handle.y + 50, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await coverage(page)).lit / normal).toBeGreaterThan(1.2);
  });

  test('the inline editor matches the scaled text', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await setNumber(page, 'prop-scale', '200');
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    await page.keyboard.press('Escape');
    await page.mouse.dblclick(c.x + c.width / 2, c.y + c.height / 2);
    const editor = page.getByTestId('inline-text');
    await expect(editor).toBeFocused();
    const box = (await editor.boundingBox())!;
    // The default text box spans 80% of the frame at scale 1; the transform doubles it on screen.
    expect(box.width).toBeCloseTo(c.width * 1.6, -1);
  });
});

test.describe('elements', () => {
  test.beforeEach(async ({ page }) => {
    await page.getByRole('tab', { name: 'Elements' }).click();
  });

  test('every shape draws something, each one different', async ({ page }) => {
    const buttons = page.locator('[data-testid^="shape-"]');
    const count = await buttons.count();
    expect(count).toBeGreaterThan(10);
    const pictures = new Set<string>();
    for (let i = 0; i < count; i++) {
      await buttons.nth(i).click();
      await expect(clips(page)).toHaveCount(1);
      await expect.poll(async () => (await coverage(page)).lit).toBeGreaterThan(0.001);
      await page.waitForTimeout(50);
      pictures.add(await page.evaluate(() => {
        const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let h = 0;
        for (let j = 0; j < d.length; j += 53) h = (h * 31 + d[j]) | 0;
        return String(h);
      }));
      await page.keyboard.press('Delete');
      await expect(clips(page)).toHaveCount(0);
    }
    expect(pictures.size).toBe(count);
  });

  test('a shape has the usual transform, and its own colors with one undo step', async ({ page }) => {
    await page.getByTestId('shape-rectangle').click();
    await expect.poll(async () => (await coverage(page)).blue).toBeGreaterThan(0.01);
    const size = (await coverage(page)).blue;
    await setNumber(page, 'prop-scale', '150');
    await expect.poll(async () => (await coverage(page)).blue / size).toBeGreaterThan(2);

    await page.getByTestId('shape-fill').evaluate((el: HTMLInputElement) => {
      el.value = '#ff0000';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.value = '#00ff00';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect.poll(async () => (await coverage(page)).blue).toBe(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await coverage(page)).blue).toBeGreaterThan(0);
  });

  test('outline and fill can be switched', async ({ page }) => {
    await page.getByTestId('shape-ring').click();
    await expect.poll(async () => (await coverage(page)).white).toBeGreaterThan(0);
    await expect.poll(async () => (await coverage(page)).blue).toBe(0);
    await page.getByTestId('shape-fill-on').check();
    await expect.poll(async () => (await coverage(page)).blue).toBeGreaterThan(0.01);
    await page.getByTestId('shape-stroke-on').uncheck();
    await expect.poll(async () => (await coverage(page)).white).toBe(0);
  });

  test('a shape behaves like any clip on the timeline, and survives a reload', async ({ page }) => {
    await page.getByTestId('shape-arrow').click();
    await expect(clips(page).first()).toContainText('Arrow');
    await expect(clips(page).first()).toHaveClass(/shape/);
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
    await expect(clips(page)).toHaveCount(2);
    await expect(page.getByTestId('save-status')).toContainText('Saved');
    await page.reload();
    await expect(clips(page)).toHaveCount(2);
    await expect.poll(async () => (await coverage(page)).lit).toBeGreaterThan(0.001);
  });

  test('a sticker draws an emoji in a box that fits it', async ({ page }) => {
    await page.getByTestId('sticker-⭐').click();
    await expect(clips(page)).toHaveCount(1);
    await expect.poll(async () => (await coverage(page)).lit).toBeGreaterThan(0.005);
    const sel = (await page.locator('.sel').first().boundingBox())!;
    expect(Math.abs(sel.width - sel.height)).toBeLessThan(2);
  });

  test('shapes and scaled text reach the exported video', async ({ page }) => {
    test.setTimeout(120_000);
    await page.getByTestId('shape-rectangle').click();
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await setNumber(page, 'prop-y', '150');
    await setNumber(page, 'prop-scale', '150');
    await expect.poll(async () => (await coverage(page)).white).toBeGreaterThan(0.001);
    await page.waitForTimeout(200);
    const preview = await coverage(page);

    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByTestId('start-export').click();
    const path = join(tmpdir(), `elements-${Date.now()}.mp4`);
    copyFileSync((await (await download).path())!, path);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();

    // Bring the file back and compare it with what the preview showed.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.getByRole('tab', { name: 'Media' }).click();
    await page.getByTestId('file-input').setInputFiles([path]);
    const tile = page.getByTestId('asset').first();
    await tile.hover();
    await tile.getByTestId('add-asset').click();
    await expect.poll(async () => (await coverage(page)).blue, { timeout: 15_000 }).toBeGreaterThan(preview.blue * 0.8);
    const exported = await coverage(page);
    expect(exported.blue).toBeLessThan(preview.blue * 1.2);
    expect(exported.white).toBeGreaterThan(preview.white * 0.5);
    expect(exported.white).toBeLessThan(preview.white * 1.5);
  });
});
