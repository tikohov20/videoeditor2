import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, importFiles, addAsset, showControl } from './helpers';

const RATE = 48000;
const clips = (page: Page) => page.getByTestId('clip');

/** Write a mono 16-bit WAV of `seconds`, with samples from `f(t)`. */
function wav(name: string, seconds: number, f: (t: number, i: number) => number): string {
  const n = Math.round(seconds * RATE);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-1, Math.min(1, f(i / RATE, i))) * 32767, 44 + i * 2);
  const path = join(tmpdir(), `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
  writeFileSync(path, b);
  return path;
}

async function addWav(page: Page, path: string) {
  await page.getByTestId('file-input').setInputFiles([path]);
  const tile = page.getByTestId('asset').filter({ hasText: path.split('/').pop()!.slice(0, 8) });
  await expect(tile).toBeVisible();
  await tile.hover();
  await tile.getByTestId('add-asset').click();
}

const tone = (t: number) => Math.sin(2 * Math.PI * 440 * t) * 0.5;

test.beforeEach(async ({ page }) => {
  await createProject(page);
});

test.describe('removing pauses', () => {
  const speech = (t: number) => ((t >= 1 && t < 2) || (t >= 3.5 && t < 4.5) ? tone(t) : 0);

  test('marks the pauses first, changes nothing until accepted, then closes them in one undo', async ({ page }) => {
    await addWav(page, wav('pauses', 5.5, speech));
    await page.waitForTimeout(800);
    const box = (await clips(page).first().boundingBox())!;
    await page.getByTestId('find-silences').click();
    await expect(page.getByTestId('silence-result')).toContainText('Found 3 places');
    await expect(page.getByTestId('silence-band')).toHaveCount(3);
    await expect(clips(page)).toHaveCount(1);

    await page.getByTestId('silence-apply').click();
    await expect(clips(page)).toHaveCount(2);
    await expect(page.getByTestId('silence-band')).toHaveCount(0);
    const parts = await clips(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, right: r.right })));
    expect(Math.abs(parts[1].x - parts[0].right)).toBeLessThan(2);
    expect(parts[1].right - parts[0].x).toBeLessThan(box.width * 0.55);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(clips(page)).toHaveCount(1);
    expect((await clips(page).first().boundingBox())!.width).toBeCloseTo(box.width, 0);
  });

  test('cancel leaves everything as it was, and so does editing', async ({ page }) => {
    await addWav(page, wav('pauses', 5.5, speech));
    await page.waitForTimeout(800);
    await showControl(page, 'find-silences');
    await page.getByTestId('find-silences').click();
    await page.getByTestId('silence-cancel').click();
    await expect(page.getByTestId('silence-band')).toHaveCount(0);
    await page.getByTestId('find-silences').click();
    await expect(page.getByTestId('silence-band')).toHaveCount(3);
    await showControl(page, 'speed-2');
    await page.getByTestId('speed-2').click();
    await expect(page.getByTestId('silence-band')).toHaveCount(0);
  });
});

test.describe('lowering music under other sound', () => {
  test('writes volume keyframes that dip where the voice speaks', async ({ page }) => {
    const music = wav('music', 6, tone);
    const voice = wav('voice', 6, (t) => (t >= 2 && t < 3 ? tone(t) : 0));
    await addWav(page, music);
    await addWav(page, voice);
    await page.waitForTimeout(1000);
    await clips(page).filter({ hasText: 'music' }).click();
    await page.getByTestId('duck').click();
    const level = async () => Number((await page.getByTestId('volume-value').innerText()).replace('%', ''));
    await page.keyboard.press('Home');
    await expect.poll(level).toBe(100);
    for (let i = 0; i < 75; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(level).toBeLessThan(30);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(level).toBe(100);
  });

  test('explains itself when nothing else plays', async ({ page }) => {
    await addWav(page, wav('music', 3, tone));
    await page.waitForTimeout(800);
    await page.getByTestId('duck').click();
    await expect(page.getByTestId('toast')).toContainText('No other sound');
  });
});

test.describe('beat markers', () => {
  test('marks a steady pulse', async ({ page }) => {
    // 120 BPM clicks.
    await addWav(page, wav('clicks', 8, (t) => (t % 0.5 < 0.03 ? tone(t * 3) * 1.6 : 0)));
    await page.waitForTimeout(800);
    await page.getByTestId('mark-beats').click();
    await expect(page.getByTestId('toast')).toContainText('120 BPM');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const text = await page.getByTestId('timecode').locator('.now').innerText();
    expect(text).toMatch(/^00:00:(1[0-9]|2[0-9])|^00:01:0/);
  });
});

test.describe('noise reduction', () => {
  test('makes a clean copy that is quieter between sounds, and can be undone', async ({ page }) => {
    test.setTimeout(120_000);
    let seed = 1;
    const hiss = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
    const path = wav('noisy', 4, (t) => hiss() * 0.04 + (t >= 1.5 && t < 2.5 ? tone(t) : 0));
    await addWav(page, path);
    await page.getByTestId('reduce-noise').click();
    await expect(page.getByTestId('asset').filter({ hasText: '(clean)' })).toHaveCount(1, { timeout: 60_000 });
    await expect(clips(page).first()).toBeVisible();
    await expect(page.getByTestId('noise-restore')).toBeVisible();

    await page.getByTestId('export').click();
    await page.getByTestId('export-format').selectOption('audio');
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByTestId('start-export').click();
    const out = join(tmpdir(), `clean-${Date.now()}.m4a`);
    copyFileSync((await (await download).path())!, out);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
    const { readFileSync } = await import('node:fs');
    const b64 = readFileSync(out).toString('base64');
    const { noise, sound } = await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const audio = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(bytes.buffer);
      const ch = audio.getChannelData(0);
      const rms = (a: number, b: number) => {
        let s = 0;
        for (let i = a; i < b; i++) s += ch[i] * ch[i];
        return Math.sqrt(s / (b - a));
      };
      return { noise: rms(9600, 57600), sound: rms(76800, 115200) };
    }, b64);
    // Hiss alone measures about 0.023 before cleaning.
    expect(noise).toBeLessThan(0.008);
    expect(sound).toBeGreaterThan(0.25);

    await page.getByTestId('noise-restore').click();
    await expect(clips(page).first()).toContainText('noisy');
    await expect(page.getByTestId('reduce-noise')).toBeVisible();
  });

  test('a video keeps its picture and gets a separate clean sound clip', async ({ page }) => {
    test.setTimeout(120_000);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await showControl(page, 'reduce-noise');
    await page.getByTestId('reduce-noise').click();
    await expect(clips(page)).toHaveCount(2, { timeout: 60_000 });
    await expect(page.locator('[data-track-id].audio')).toHaveCount(1);
    await expect(clips(page).filter({ hasText: 'clean audio' })).toHaveCount(1);
  });
});
