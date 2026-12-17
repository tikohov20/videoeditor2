import { expect, test } from '@playwright/test';
import { statSync } from 'node:fs';
import { addAsset, canvasLuma, createProject, fixture, importFiles, waitSaved } from './helpers';

test.describe('projects', () => {
  test('create, rename, duplicate and delete', async ({ page }) => {
    await createProject(page, 'Alpha');
    await page.getByTestId('project-name').click();
    await expect(page.locator('input:focus')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Beta');
    await page.keyboard.press('Enter');
    await waitSaved(page);
    await page.getByRole('button', { name: 'Projects' }).click();

    const card = page.getByTestId('project-card').filter({ hasText: 'Beta' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Project actions' }).click();
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(2);

    const copy = page.getByTestId('project-card').filter({ hasText: 'Beta (copy)' });
    await copy.getByRole('button', { name: 'Project actions' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
  });
});

test.describe('editing', () => {
  test.beforeEach(async ({ page }) => {
    await createProject(page);
    await importFiles(page, ['video.mp4', 'image.jpg', 'anim.gif', 'tone.wav']);
  });

  test('import shows a friendly error for unsupported files', async ({ page }) => {
    await page.getByTestId('file-input').setInputFiles([fixture('notes.txt')]);
    await expect(page.getByTestId('toast')).toContainText('is not a supported image, video or audio file');
  });

  test('add media, preview renders, playback advances', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await expect(page.getByTestId('clip')).toHaveCount(1);
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);

    const before = await page.getByTestId('timecode').innerText();
    await page.getByTestId('play').click();
    await page.waitForTimeout(1200);
    await page.getByTestId('play').click();
    expect(await page.getByTestId('timecode').innerText()).not.toBe(before);
  });

  test('audio goes to an audio track; text via shortcut', async ({ page }) => {
    await addAsset(page, 'tone.wav');
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    await expect(page.getByTestId('clip')).toHaveCount(2);
    await page.getByTestId('text-input').fill('Hello');
    await expect(page.getByTestId('clip').filter({ hasText: 'Hello' })).toBeVisible();
  });

  test('split, undo, redo, delete', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
    await expect(page.getByTestId('clip')).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('clip')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(page.getByTestId('clip')).toHaveCount(2);
    await page.getByTestId('clip').first().click();
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('clip')).toHaveCount(1);
  });

  test('drag on canvas moves the clip; keyframes animate', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const x = page.getByTestId('prop-x').locator('input');
    const x0 = Number(await x.inputValue());
    const box = (await page.getByTestId('viewer-canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 40, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Number(await x.inputValue())).not.toBe(x0);

    // Keyframe opacity at 0 and 1s, then check the value interpolates at 0.5s.
    await page.keyboard.press('Home');
    await page.getByTestId('kf-opacity').click();
    await page.getByTestId('ruler').click({ position: { x: 1, y: 5 } });
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    const op = page.getByTestId('prop-opacity').locator('input');
    await op.fill('0');
    await op.press('Enter');
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => Number(await op.inputValue())).toBeGreaterThan(30);
    await expect.poll(async () => Number(await op.inputValue())).toBeLessThan(70);
  });

  test('timeline drag moves a clip', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const clip = page.getByTestId('clip').first();
    const b = (await clip.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 100, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await clip.boundingBox())!.x).toBeGreaterThan(b.x + 50);
  });

  test('changes persist after reload', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('t');
    await expect(page.getByTestId('clip')).toHaveCount(2);
    await waitSaved(page);
    await page.reload();
    await expect(page.getByTestId('clip')).toHaveCount(2);
    await expect(page.getByTestId('asset')).toHaveCount(4);
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);
  });

  test('exports a video file', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByTestId('start-export').click();
    const d = await download;
    expect(d.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
    const path = await d.path();
    const size = statSync(path!).size;
    expect(size).toBeGreaterThan(10_000);
  });
});
