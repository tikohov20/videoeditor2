/**
 * Features that run a real model. They download it from Hugging Face on every run, so they only run
 * when asked: E2E_MODELS=1 npx playwright test e2e/models.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addAsset, createProject, importFiles } from './helpers';

test.skip(!process.env.E2E_MODELS, 'Set E2E_MODELS=1 to run the tests that download models');
test.setTimeout(420_000);

const clips = (page: Page) => page.getByTestId('clip');

test.describe('auto-captions', () => {
  test('turns real speech into timed captions', async ({ page }) => {
    await createProject(page);
    await importFiles(page, ['speech.wav']);
    await addAsset(page, 'speech.wav');
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByTestId('auto-captions').click();
    await page.getByTestId('caption-language').selectOption('english');
    await page.getByTestId('caption-style').selectOption('yellow');
    await page.getByTestId('caption-words').check();
    await page.getByTestId('caption-start').click();
    await expect(page.getByTestId('caption-progress')).toBeVisible();
    await expect(page.getByTestId('caption-progress')).toHaveCount(0, { timeout: 400_000 });

    const texts = await clips(page).evaluateAll((els) => els.map((e) => e.textContent ?? ''));
    const captions = texts.filter((t) => !t.includes('speech.wav')).join(' ').toLowerCase();
    console.log('captions:', captions);
    for (const word of ['welcome', 'video', 'browser', 'music', 'friends', 'watching']) expect(captions).toContain(word);
    expect(texts.length).toBeGreaterThan(2);

    // The first caption starts near the start of the speech, not at some arbitrary place.
    const speech = (await clips(page).filter({ hasText: 'speech.wav' }).boundingBox())!;
    const first = await clips(page).evaluateAll((els) => Math.min(...els.filter((e) => e.classList.contains('text')).map((e) => e.getBoundingClientRect().x)));
    expect(Math.abs(first - speech.x)).toBeLessThan(60);

    // Editing the words is ordinary text editing, and one undo removes them all.
    const count = await clips(page).count();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(clips(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(clips(page)).toHaveCount(count);

    // Filler search uses the saved words, and this clear speech has none.
    await clips(page).filter({ hasText: 'speech.wav' }).click();
    await page.getByTestId('find-fillers').click();
    await expect(page.getByTestId('silence-result')).toContainText('Nothing found');
    await page.getByTestId('silence-cancel').click();
    await page.keyboard.press('Escape');

    // Doing it again reuses the transcript instead of listening again.
    await page.getByTestId('auto-captions').click();
    await page.getByTestId('caption-language').selectOption('english');
    const t = Date.now();
    await page.getByTestId('caption-start').click();
    await expect(clips(page)).toHaveCount(count * 2 - 1, { timeout: 5000 });
    expect(Date.now() - t).toBeLessThan(5000);
  });

  test('can be cancelled while the model loads', async ({ page }) => {
    await createProject(page);
    await importFiles(page, ['speech.wav']);
    await addAsset(page, 'speech.wav');
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByTestId('auto-captions').click();
    await page.getByTestId('caption-start').click();
    await page.getByTestId('caption-cancel').click();
    await expect(page.getByTestId('caption-progress')).toHaveCount(0);
    await expect(clips(page)).toHaveCount(1);
  });
});

test.describe('background removal', () => {
  const RED = { r: 240, g: 82, b: 82 };
  const pixel = (page: Page, x: number, y: number) =>
    page.evaluate(
      ([fx, fy]) => {
        const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
        const d = c.getContext('2d')!.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data;
        return { r: d[0], g: d[1], b: d[2] };
      },
      [x, y],
    );
  const near = (a: { r: number; g: number; b: number }, b: typeof RED, by = 40) => Math.abs(a.r - b.r) < by && Math.abs(a.g - b.g) < by && Math.abs(a.b - b.b) < by;

  test('cuts a person out of a photo: the clip below shows around them, in preview and export', async ({ page, request }) => {
    const response = await request.get('https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/portrait-of-woman_small.jpg');
    const path = join(tmpdir(), `portrait-${Date.now()}.jpg`);
    writeFileSync(path, await response.body());

    await createProject(page);
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.locator('button[title="#f05252"]').click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.getByRole('tab', { name: 'Media' }).click();
    await page.getByTestId('file-input').setInputFiles([path]);
    await expect(page.getByTestId('asset')).toHaveCount(1);
    await page.getByTestId('asset').first().hover();
    await page.getByTestId('add-asset').click();
    await expect(clips(page)).toHaveCount(2);
    await page.waitForTimeout(500);
    // Find a spot of the frame the photo covers, away from the middle.
    expect(near(await pixel(page, 0.5, 0.5), RED)).toBe(false);

    await page.getByTestId('matte-on').click();
    await expect(page.getByTestId('matte-off')).toBeVisible({ timeout: 300_000 });
    await expect(page.getByTestId('asset')).toHaveCount(1); // The cut-out stays out of the media bin.

    // Red shows through beside the head and at the top corners of the photo. The face and, importantly,
    // dark hair stay: a broken model run loses exactly those.
    await expect.poll(async () => near(await pixel(page, 0.68, 0.25), RED)).toBe(true);
    expect(near(await pixel(page, 0.42, 0.04), RED)).toBe(true);
    const hair = await pixel(page, 0.495, 0.13);
    expect(hair.r + hair.g + hair.b).toBeLessThan(200);
    expect(near(await pixel(page, 0.5, 0.5), RED)).toBe(false);

    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 120_000 });
    await page.getByTestId('start-export').click();
    const out = join(tmpdir(), `cutout-${Date.now()}.mp4`);
    copyFileSync((await (await download).path())!, out);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Home');
    await page.getByTestId('file-input').setInputFiles([out]);
    const tile = page.getByTestId('asset').filter({ hasText: 'cutout-' });
    await tile.hover();
    await tile.getByTestId('add-asset').click();
    await expect.poll(async () => near(await pixel(page, 0.42, 0.04), RED), { timeout: 15_000 }).toBe(true);
    expect(near(await pixel(page, 0.5, 0.5), RED)).toBe(false);

    await page.keyboard.press('ControlOrMeta+z');
  });

  test('works on video through to a finished export, and can be turned off', async ({ page }) => {
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.getByTestId('matte-on').click();
    await expect(page.getByTestId('matte-status')).toBeVisible();
    await expect(page.getByTestId('matte-off')).toBeVisible({ timeout: 400_000 });
    await page.keyboard.press('Home');
    await page.getByTestId('play').click();
    await page.waitForTimeout(800);
    await page.getByTestId('play').click();
    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 120_000 });
    await page.getByTestId('start-export').click();
    await download;
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.getByTestId('matte-off').click();
    await expect(page.getByTestId('matte-on')).toBeVisible();
  });
});
