import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { addAsset, canvasLuma, createProject, fixture } from './helpers';

/**
 * 394 MB, 150 s, 2560x1440 at 60 fps, HEVC Main 8-bit (hvc1, level 5.2) with AAC audio.
 * Too big for git, so it is ignored and these tests skip when it is missing.
 * HEVC decoding depends on the platform: macOS has it, Windows needs a capable GPU.
 */
const FILE = 'large_mp4.mp4';
const CODEC = 'hvc1.1.6.L156.B0';

test.describe('large HEVC video', () => {
  test.skip(!existsSync(fixture(FILE)), `${FILE} is not in e2e/fixtures`);
  test.setTimeout(180_000);

  test('imports and plays where the platform can decode HEVC', async ({ page }) => {
    await createProject(page);
    const supported = await page.evaluate(async (codec) => (await VideoDecoder.isConfigSupported({ codec, codedWidth: 2560, codedHeight: 1440 })).supported, CODEC);
    test.skip(!supported, 'No HEVC decoder in this browser');

    await page.getByTestId('file-input').setInputFiles([fixture(FILE)]);
    await expect(page.getByTestId('asset').filter({ hasText: FILE })).toBeVisible({ timeout: 120_000 });

    await addAsset(page, FILE);
    await expect(page.getByTestId('clip')).toHaveCount(1);
    await expect.poll(() => canvasLuma(page), { timeout: 30_000 }).toBeGreaterThan(1000);

    const before = await page.getByTestId('timecode').innerText();
    await page.getByTestId('play').click();
    await page.waitForTimeout(1500);
    await page.getByTestId('play').click();
    expect(await page.getByTestId('timecode').innerText()).not.toBe(before);
  });

  test('previews from a smaller copy once it is made, and keeps working', async ({ page }) => {
    test.setTimeout(420_000);
    await createProject(page);
    const supported = await page.evaluate(async (codec) => (await VideoDecoder.isConfigSupported({ codec, codedWidth: 2560, codedHeight: 1440 })).supported, CODEC);
    test.skip(!supported, 'No HEVC decoder in this browser');

    await page.getByTestId('file-input').setInputFiles([fixture(FILE)]);
    await expect(page.getByTestId('proxy-status')).toBeVisible({ timeout: 120_000 });
    await addAsset(page, FILE);
    await expect.poll(() => canvasLuma(page), { timeout: 30_000 }).toBeGreaterThan(1000);
    await expect(page.getByTestId('proxy-status')).toHaveCount(0, { timeout: 400_000 });

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => canvasLuma(page), { timeout: 30_000 }).toBeGreaterThan(1000);
    const before = await page.getByTestId('timecode').innerText();
    await page.getByTestId('play').click();
    await page.waitForTimeout(1500);
    await page.getByTestId('play').click();
    expect(await page.getByTestId('timecode').innerText()).not.toBe(before);
  });

  test('explains the problem where the platform cannot decode HEVC', async ({ page }) => {
    // Simulates a machine without an HEVC decoder, such as Windows without a capable GPU.
    await page.addInitScript(() => {
      const original = VideoDecoder.isConfigSupported.bind(VideoDecoder);
      VideoDecoder.isConfigSupported = async (config) => (/^(hvc1|hev1)/.test(config.codec) ? { supported: false, config } : original(config));
    });
    await createProject(page);

    await page.getByTestId('file-input').setInputFiles([fixture(FILE)]);
    await expect(page.getByRole('status')).toContainText('cannot decode the hevc video', { timeout: 120_000 });
    await expect(page.getByTestId('asset')).toHaveCount(0);
  });
});
