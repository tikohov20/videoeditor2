import { expect, test, type Page } from '@playwright/test';
import { addAsset, createProject, importFiles, showControl } from './helpers';

const clips = (page: Page) => page.getByTestId('clip');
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
const hash = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
    return h;
  });
async function setNumber(page: Page, id: string, value: string) {
  await showControl(page, id);
  const input = page.getByTestId(id).locator('input');
  await input.fill(value);
  await input.press('Enter');
}

test.describe('crop on the preview', () => {
  test.beforeEach(async ({ page }) => {
    await createProject(page);
    await importFiles(page, ['image.jpg']);
    await addAsset(page, 'image.jpg');
  });

  test('dragging a handle crops, in one undo step, and finishing brings back the normal handles', async ({ page }) => {
    await page.getByTestId('crop-mode').click();
    const before = (await page.locator('.sel').boundingBox())!;
    await expect(page.locator('[data-crop]')).toHaveCount(8);
    await expect(page.locator('[data-handle]')).toHaveCount(0);
    const west = (await page.locator('[data-crop=w]').boundingBox())!;
    await page.mouse.move(west.x + 6, west.y + 6);
    await page.mouse.down();
    await page.mouse.move(west.x + 6 + 100, west.y + 6, { steps: 5 });
    await page.mouse.up();
    const after = (await page.locator('.sel').boundingBox())!;
    expect(Math.abs(after.width - (before.width - 100))).toBeLessThan(4);
    // The opposite edge has not moved.
    expect(Math.abs(after.x + after.width - (before.x + before.width))).toBeLessThan(4);
    expect(Number(await page.getByTestId('crop-left').locator('input').inputValue())).toBeGreaterThan(5);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => Math.abs((await page.locator('.sel').boundingBox())!.width - before.width)).toBeLessThan(3);

    await page.getByTestId('crop-mode').click();
    await expect(page.locator('[data-crop]')).toHaveCount(0);
    await expect(page.locator('[data-handle]')).toHaveCount(8);
  });

  test('a crop cannot remove the whole picture', async ({ page }) => {
    await page.getByTestId('crop-mode').click();
    const west = (await page.locator('[data-crop=w]').boundingBox())!;
    await page.mouse.move(west.x + 6, west.y + 6);
    await page.mouse.down();
    await page.mouse.move(west.x + 2000, west.y + 6, { steps: 5 });
    await page.mouse.up();
    expect((await page.locator('.sel').boundingBox())!.width).toBeGreaterThan(10);
  });
});

test.describe('mask keyframes', () => {
  test('a mask can grow over time', async ({ page }) => {
    await createProject(page);
    await tab(page, 'Elements');
    await page.locator('button[title="#f05252"]').click();
    await showControl(page, 'mask-shape');
    await page.getByTestId('mask-shape').selectOption('circle');
    await page.keyboard.press('Home');
    await setNumber(page, 'mask-width', '5');
    await setNumber(page, 'mask-height', '5');
    await page.getByTestId('kf-mask.width').click();
    await page.getByTestId('kf-mask.height').click();
    for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowRight');
    await setNumber(page, 'mask-width', '100');
    await setNumber(page, 'mask-height', '100');
    await expect.poll(async () => (await pixel(page, 0.5, 0.2)).r).toBeGreaterThan(200);
    await page.keyboard.press('Home');
    await expect.poll(async () => (await pixel(page, 0.5, 0.2)).r).toBeLessThan(10);
  });
});

test.describe('animated stickers and loops', () => {
  test('a sticker keeps moving during playback', async ({ page }) => {
    await createProject(page);
    await tab(page, 'Elements');
    await page.getByTestId('animated-spin').click();
    await expect(clips(page)).toHaveCount(1);
    await page.keyboard.press('Home');
    await page.getByTestId('play').click();
    const seen = new Set<number>();
    for (let i = 0; i < 8; i++) {
      seen.add(await hash(page));
      await page.waitForTimeout(100);
    }
    expect(seen.size).toBeGreaterThan(3);
    await page.getByTestId('play').click();
    await showControl(page, 'loop-type');
    await expect(page.getByTestId('loop-type')).toHaveValue('spin');
  });

  test('any clip can have a loop, and it can be removed', async ({ page }) => {
    await createProject(page);
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await showControl(page, 'loop-type');
    await page.getByTestId('loop-type').selectOption('pulse');
    for (let i = 0; i < 13; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    await hash(page);
    await page.waitForTimeout(100);
    const moved = await hash(page);
    await page.getByTestId('loop-type').selectOption('');
    await expect.poll(() => hash(page)).not.toBe(moved);
  });
});

test.describe('templates', () => {
  async function fromTemplate(page: Page, id: string) {
    await page.goto('/');
    await page.getByTestId('new-project').click();
    await page.getByTestId(`template-${id}`).click();
    await expect(page.getByTestId('viewer-canvas')).toBeVisible();
    await expect(clips(page).first()).toBeVisible();
  }

  for (const id of ['intro', 'short', 'slideshow', 'quote', 'lower-third']) {
    test(`${id} opens and shows something`, async ({ page }) => {
      await fromTemplate(page, id);
      await page.keyboard.press('End');
      await page.keyboard.press('Home');
      for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
      await expect.poll(async () => {
        const c = await pixel(page, 0.5, 0.5);
        return c.r + c.g + c.b;
      }).toBeGreaterThan(20);
    });
  }

  test('a selected placeholder takes the media added to it, and undo brings it back', async ({ page }) => {
    await fromTemplate(page, 'slideshow');
    await expect(page.getByTestId('placeholder-hint')).toContainText('Photo 1');
    await importFiles(page, ['image.jpg']);
    const count = await clips(page).count();
    await clips(page).filter({ hasText: 'Photo 1' }).click();
    await addAsset(page, 'image.jpg');
    await expect(clips(page)).toHaveCount(count);
    await expect(clips(page).filter({ hasText: 'image.jpg' })).toHaveCount(1);
    await expect(clips(page).filter({ hasText: 'Photo 1' })).toHaveCount(0);
    await showControl(page, 'transition-type');
    await expect(page.getByTestId('transition-type')).toHaveValue('dissolve');
    await expect(page.getByTestId('placeholder-hint')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(clips(page).filter({ hasText: 'Photo 1' })).toHaveCount(1);
  });

  test('dropping media on a placeholder fills it', async ({ page }) => {
    await fromTemplate(page, 'intro');
    await importFiles(page, ['image.jpg']);
    const slot = (await clips(page).filter({ hasText: 'Your footage' }).boundingBox())!;
    const lane = page.locator('[data-track-id]').last();
    const box = (await lane.boundingBox())!;
    await page.getByTestId('asset').first().dragTo(lane, { targetPosition: { x: slot.x - box.x + 80, y: 20 } });
    await expect(clips(page).filter({ hasText: 'Your footage' })).toHaveCount(0);
    await expect(clips(page).filter({ hasText: 'image.jpg' })).toHaveCount(1);
  });
});
