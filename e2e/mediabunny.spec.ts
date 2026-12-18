import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import { addAsset, createProject, importFiles, showControl } from './helpers';

const clips = (page: Page) => page.getByTestId('clip');
const status = (page: Page) => page.getByTestId('toast');

/** Make the browser say it cannot decode or encode codecs whose string matches `pattern`. */
function refuse(page: Page, api: 'VideoDecoder' | 'AudioDecoder' | 'AudioEncoder', pattern: string, untilFlag = false) {
  return page.addInitScript(
    ([name, source, gated]) => {
      const w = window as unknown as Record<string, unknown>;
      const Api = w[name] as { isConfigSupported(c: { codec: string }): Promise<{ supported: boolean; config: unknown }> };
      const original = Api.isConfigSupported.bind(Api);
      // Gated refusals start when the test says so, and carry over a reload.
      const on = () => !gated || w.refuseNow || sessionStorage.getItem('refuseNow') === '1';
      Api.isConfigSupported = async (config) => (on() && new RegExp(source).test(config.codec) ? { supported: false, config } : original(config));
    },
    [api, pattern, untilFlag] as const,
  );
}

async function exportFile(page: Page, ext: string, setup?: () => Promise<void>) {
  await page.getByTestId('export').click();
  await setup?.();
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await page.getByTestId('start-export').click();
  const d = await download;
  expect(d.suggestedFilename().endsWith(ext)).toBe(true);
  const path = join(tmpdir(), `mb-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  copyFileSync((await d.path())!, path);
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
  return path;
}

async function inspect(path: string) {
  const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
  try {
    const tracks = await input.getTracks();
    const audio = await input.getPrimaryAudioTrack();
    return { duration: await input.computeDuration(), types: tracks.map((t) => t.type), audioCodec: audio?.codec ?? null, tags: await input.getMetadataTags() };
  } finally {
    input.dispose();
  }
}

const decodeAudio = (page: Page, path: string) =>
  page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const audio = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(bytes.buffer);
    const ch = audio.getChannelData(0);
    let sum = 0;
    for (const v of ch) sum += v * v;
    return { duration: audio.duration, rms: Math.sqrt(sum / ch.length) };
  }, readFileSync(path).toString('base64'));

async function setNumber(page: Page, id: string, value: string) {
  await showControl(page, id);
  const input = page.getByTestId(id).locator('input');
  await input.fill(value);
  await input.press('Enter');
}

test.describe('explaining what cannot play', () => {
  test('a video the browser cannot decode says which codec and what to do', async ({ page }) => {
    await refuse(page, 'VideoDecoder', '^avc');
    await createProject(page);
    await page.getByTestId('file-input').setInputFiles([join(process.cwd(), 'e2e/fixtures/video.mp4')]);
    await expect(status(page)).toContainText("can't decode the video, which is H.264");
    await expect(status(page)).toContainText('H.264 video and AAC sound');
    await expect(page.getByTestId('asset')).toHaveCount(0);
  });

  test('a video whose sound cannot be decoded imports, with a warning', async ({ page }) => {
    await refuse(page, 'AudioDecoder', '^mp4a');
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await expect(status(page)).toContainText('imported without its sound');
    await expect(status(page)).toContainText('AAC');
  });

  test('sound that stops being decodable after import is explained when played', async ({ page }) => {
    await refuse(page, 'AudioDecoder', '^mp4a', true);
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.evaluate(() => ((window as unknown as { refuseNow: boolean }).refuseNow = true));
    await page.keyboard.press('Home');
    await page.getByTestId('play').click();
    await expect(status(page)).toContainText("can't play");
    await page.getByTestId('play').click();
    await showControl(page, 'audio-problem');
    await expect(page.getByTestId('audio-problem')).toContainText('AAC');
  });

  test('a clip the preview cannot decode shows why, over the picture', async ({ page }) => {
    await refuse(page, 'VideoDecoder', '^avc', true);
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.evaluate(() => sessionStorage.setItem('refuseNow', '1'));
    await page.reload();
    await expect(page.getByTestId('media-problem')).toContainText('Can\'t show "video.mp4"');
    await expect(page.getByTestId('media-problem')).toContainText('H.264');
  });
});

test.describe('import', () => {
  test('the first video sets the project frame rate', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('project-fps').selectOption('25');
    await importFiles(page, ['video.mp4']);
    await expect(status(page)).toContainText('frame rate set to 30 fps');
    await expect(page.getByTestId('project-fps')).toHaveValue('30');
  });

  test('timeline thumbnails still arrive (from keyframes)', async ({ page }) => {
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await expect(page.locator('.clip .tile').first()).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('export', () => {
  test('an untouched video copies without re-encoding, quickly, with its sound and title', async ({ page }) => {
    test.setTimeout(120_000);
    await createProject(page, 'Fast one');
    await setNumber(page, 'project-width', '640');
    await setNumber(page, 'project-height', '360');
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    let copied = '';
    const path = await exportFile(page, '.mp4', async () => {
      await expect(page.getByTestId('fast-export')).toBeVisible();
      copied = 'yes';
    });
    expect(copied).toBe('yes');
    const info = await inspect(path);
    expect(info.duration).toBeCloseTo(3, 0);
    expect(info.types).toContain('audio');
    expect(info.tags.title).toBe('Fast one');
  });

  test('an edited video renders normally, with a cover picture in the file', async ({ page }) => {
    test.setTimeout(120_000);
    await createProject(page, 'Edited');
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    const path = await exportFile(page, '.mp4', async () => {
      await expect(page.getByTestId('fast-export')).toHaveCount(0);
    });
    const info = await inspect(path);
    expect(info.tags.title).toBe('Edited');
    expect(info.tags.images?.[0]?.mimeType).toBe('image/jpeg');
  });

  test('captions go in as a subtitle track, and download as SRT and VTT', async ({ page }) => {
    test.setTimeout(120_000);
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    const srt = join(tmpdir(), `c-${Date.now()}.srt`);
    writeFileSync(srt, '1\n00:00:00,500 --> 00:00:01,500\nHello there\n\n2\n00:00:01,500 --> 00:00:02,500\nSecond\n');
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByTestId('caption-input').setInputFiles([srt]);
    await expect(clips(page)).toHaveCount(3);

    const download = page.waitForEvent('download');
    await page.getByTestId('download-srt').click();
    const text = readFileSync((await (await download).path())!, 'utf8');
    expect(text).toContain('00:00:00,500 --> 00:00:01,500\nHello there');

    const vtt = page.waitForEvent('download');
    await page.getByTestId('download-vtt').click();
    expect(readFileSync((await (await vtt).path())!, 'utf8')).toMatch(/^WEBVTT\n\n00:00:00\.500 --> 00:00:01\.500\nHello there/);

    const path = await exportFile(page, '.mp4', async () => {
      await expect(page.getByTestId('export-subtitles')).toBeChecked();
    });
    // Mediabunny writes subtitle tracks but does not read them back yet, so look for the WebVTT track itself.
    const bytes = readFileSync(path);
    expect(bytes.includes('wvtt')).toBe(true);
    expect(bytes.includes('Hello there')).toBe(true);
  });

  test('a transparent export keeps see-through areas', async ({ page }) => {
    test.setTimeout(120_000);
    await createProject(page);
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.getByTestId('shape-circle').click();
    const path = await exportFile(page, '.webm', async () => {
      await page.getByTestId('export-transparent').check();
    });
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.locator('button[title="#f05252"]').click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.getByRole('tab', { name: 'Media' }).click();
    await page.getByTestId('file-input').setInputFiles([path]);
    const tile = page.getByTestId('asset').first();
    await tile.hover();
    await tile.getByTestId('add-asset').click();
    const pixel = (x: number, y: number) =>
      page.evaluate(
        ([fx, fy]) => {
          const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
          const d = c.getContext('2d')!.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data;
          return [d[0], d[1], d[2]];
        },
        [x, y],
      );
    // Red shows around the circle; the circle itself is blue.
    await expect.poll(async () => (await pixel(0.05, 0.05))[0]).toBeGreaterThan(200);
    await expect.poll(async () => (await pixel(0.5, 0.5))[2]).toBeGreaterThan(200);
  });

  for (const [format, ext] of [['mp3', '.mp3'], ['flac', '.flac']] as const) {
    test(`sound exports as ${format}`, async ({ page }) => {
      test.setTimeout(120_000);
      await createProject(page);
      await importFiles(page, ['tone.wav']);
      await addAsset(page, 'tone.wav');
      const path = await exportFile(page, ext, async () => {
        await page.getByTestId('export-format').selectOption('audio');
        await page.getByTestId('audio-format').selectOption(format);
      });
      const sound = await decodeAudio(page, path);
      expect(sound.rms).toBeGreaterThan(0.05);
      expect(sound.duration).toBeGreaterThan(0.8);
    });
  }

  test('a browser without an AAC encoder still exports MP4 with sound, using the extension', async ({ page }) => {
    test.setTimeout(120_000);
    await refuse(page, 'AudioEncoder', '^mp4a');
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await addAsset(page, 'video.mp4');
    const path = await exportFile(page, '.mp4');
    const info = await inspect(path);
    expect(info.audioCodec).toBe('aac');
    expect((await decodeAudio(page, path)).rms).toBeGreaterThan(0.001);
  });
});

test.describe('recording', () => {
  test('the camera records into an MP4 on the timeline', async ({ page }) => {
    test.setTimeout(90_000);
    await createProject(page);
    await page.getByTestId('record-camera').click();
    await expect(page.getByTestId('record-status')).toContainText('Recording camera');
    await page.waitForTimeout(1500);
    await page.getByTestId('record-camera').click();
    await expect(clips(page).filter({ hasText: 'Camera' })).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByTestId('asset').filter({ hasText: '.mp4' })).toHaveCount(1);
    await expect(page.locator('.clip.video')).toHaveCount(1);
  });

  test('a voiceover records into an M4A', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('record').click();
    await expect(page.getByTestId('record-status')).toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(800);
    await page.getByTestId('record').click();
    await expect(page.getByTestId('asset').filter({ hasText: /Voiceover .*\.m4a/ })).toHaveCount(1, { timeout: 15_000 });
  });
});
