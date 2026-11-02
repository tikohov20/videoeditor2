import { expect, test, type Page } from '@playwright/test';
import { addAsset, createProject, importFiles, waitSaved } from './helpers';

const clips = (page: Page) => page.getByTestId('clip');
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

async function solids(page: Page, ...hex: string[]) {
  await tab(page, 'Elements');
  for (const h of hex) {
    await page.locator(`button[title="${h}"]`).click();
    await page.keyboard.press('End');
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
}
const RED = '#f05252';
const BLUE = '#4f8cff';
const GREEN = '#3ccf91';
/** Clip names by position on the timeline. */
const order = (page: Page) =>
  clips(page).evaluateAll((els) =>
    els
      .map((e) => ({ x: e.getBoundingClientRect().x, id: e.getAttribute('data-clip-id')! }))
      .sort((a, b) => a.x - b.x)
      .map((c) => c.id),
  );

test.describe('background export', () => {
  /** Long enough to still be running after a few clicks. */
  async function longProject(page: Page) {
    await tab(page, 'Elements');
    for (let i = 0; i < 6; i++) {
      await page.locator(`button[title="${RED}"]`).click();
      await page.keyboard.press('End');
    }
    await expect(clips(page)).toHaveCount(6);
    await waitSaved(page);
  }

  test('carries on from the dialog to the project list, then downloads', async ({ page }) => {
    test.setTimeout(150_000);
    await createProject(page);
    await longProject(page);
    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 140_000 });
    await page.getByTestId('start-export').click();
    await page.getByTestId('export-background').click();
    await expect(page.getByTestId('export-banner')).toContainText('Exporting');
    await page.getByRole('button', { name: 'Projects' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
    await expect(page.getByTestId('export-banner')).toBeVisible();
    expect((await download).suggestedFilename()).toMatch(/\.(mp4|webm)$/);
    await expect(page.getByTestId('export-banner')).toContainText('exported');
    await page.getByTestId('export-banner-dismiss').click();
    await expect(page.getByTestId('export-banner')).toHaveCount(0);
  });

  test('you can keep editing, and the export uses the project as it was', async ({ page }) => {
    test.setTimeout(150_000);
    await createProject(page);
    await longProject(page);
    await page.getByTestId('export').click();
    const download = page.waitForEvent('download', { timeout: 140_000 });
    await page.getByTestId('start-export').click();
    await page.getByTestId('export-background').click();
    await page.keyboard.press('t');
    await expect(clips(page)).toHaveCount(7);
    await download;
  });

  test('can be cancelled from the banner, and a new one started', async ({ page }) => {
    test.setTimeout(150_000);
    await createProject(page);
    await longProject(page);
    await page.getByTestId('export').click();
    await page.getByTestId('start-export').click();
    await page.getByTestId('export-background').click();
    await page.getByTestId('export-banner-cancel').click();
    await expect(page.getByTestId('export-banner')).toHaveCount(0);
    await page.getByTestId('export').click();
    await expect(page.getByTestId('start-export')).toBeEnabled();
  });
});

test.describe('ripple mode', () => {
  test.beforeEach(async ({ page }) => {
    await createProject(page);
    await solids(page, RED, BLUE, GREEN);
    await page.getByTestId('ripple-mode').click();
  });

  test('a clip dragged past another swaps places with no gap left', async ({ page }) => {
    const [a, b, c] = await order(page);
    const box = (await clips(page).first().boundingBox())!;
    const first = page.locator(`[data-clip-id="${a}"]`);
    const f = (await first.boundingBox())!;
    await page.mouse.move(f.x + 40, f.y + 20);
    await page.mouse.down();
    await page.mouse.move(f.x + 40 + f.width * 0.8, f.y + 20, { steps: 6 });
    await page.mouse.up();
    expect(await order(page)).toEqual([b, a, c]);
    const rects = await clips(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, right: r.right })).sort((p, q) => p.x - q.x));
    expect(Math.abs(rects[0].x - box.x)).toBeLessThan(2);
    for (let i = 1; i < 3; i++) expect(Math.abs(rects[i].x - rects[i - 1].right)).toBeLessThan(2);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await order(page)).toEqual([a, b, c]);
  });

  test('deleting closes the gap', async ({ page }) => {
    const [a, b, c] = await order(page);
    const start = (await page.locator(`[data-clip-id="${b}"]`).boundingBox())!.x;
    await page.locator(`[data-clip-id="${b}"]`).click();
    await page.keyboard.press('Delete');
    await expect(clips(page)).toHaveCount(2);
    expect(await order(page)).toEqual([a, c]);
    expect(Math.abs((await page.locator(`[data-clip-id="${c}"]`).boundingBox())!.x - start)).toBeLessThan(2);
  });
});

test.describe('selected clips across tracks', () => {
  test('move to another track together', async ({ page }) => {
    await createProject(page);
    await solids(page, RED, BLUE);
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    const lanes = page.locator('[data-track-id]');
    await expect(lanes).toHaveCount(2);
    const [a, b] = await order(page);
    await page.locator(`[data-clip-id="${a}"]`).click();
    await page.locator(`[data-clip-id="${b}"]`).click({ modifiers: ['Shift'] });
    const top = (await lanes.first().boundingBox())!;
    const box = (await page.locator(`[data-clip-id="${a}"]`).boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, top.y + 30, { steps: 6 });
    await page.mouse.up();
    const ya = (await page.locator(`[data-clip-id="${a}"]`).boundingBox())!.y;
    const yb = (await page.locator(`[data-clip-id="${b}"]`).boundingBox())!.y;
    expect(Math.abs(ya - yb)).toBeLessThan(2);
    expect(ya).toBeLessThan(box.y - 20);
  });

  test('stay put when the other track has no room', async ({ page }) => {
    await createProject(page);
    await solids(page, RED, BLUE);
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await expect(clips(page)).toHaveCount(3);
    const ids = await clips(page).evaluateAll((els) => els.filter((e) => e.classList.contains('solid')).map((e) => e.getAttribute('data-clip-id')!));
    await page.locator(`[data-clip-id="${ids[0]}"]`).click();
    await page.locator(`[data-clip-id="${ids[1]}"]`).click({ modifiers: ['Shift'] });
    const lanes = page.locator('[data-track-id]');
    const top = (await lanes.first().boundingBox())!;
    const box = (await page.locator(`[data-clip-id="${ids[0]}"]`).boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, top.y + 30, { steps: 6 });
    await page.mouse.up();
    expect(Math.abs((await page.locator(`[data-clip-id="${ids[0]}"]`).boundingBox())!.y - box.y)).toBeLessThan(2);
  });
});

test.describe('small touch screens', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });

  test('everything fits, panels open one at a time, and media can be added', async ({ page }) => {
    await createProject(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByTestId('viewer-canvas')).toBeVisible();
    await expect(page.getByTestId('import')).toBeHidden();
    await expect(page.getByTestId('inspector')).toBeHidden();

    await page.getByTestId('dock-media').tap();
    await expect(page.getByTestId('import')).toBeVisible();
    await importFiles(page, ['image.jpg']);
    await addAsset(page, 'image.jpg');
    await page.getByTestId('drawer-close').tap();
    await expect(page.getByTestId('import')).toBeHidden();
    await expect(clips(page)).toHaveCount(1);

    await page.getByTestId('dock-inspector').tap();
    await expect(page.getByTestId('prop-x')).toBeVisible();
    await page.getByTestId('dock-inspector').tap();
    await expect(page.getByTestId('prop-x')).toBeHidden();

    for (const id of ['play', 'split', 'ripple-mode']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await page.getByTestId('play').tap();
    await page.getByTestId('play').tap();
  });

  test('holding on a clip opens its menu; a short tap does not', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('dock-media').tap();
    await tab(page, 'Elements');
    await page.locator(`button[title="${RED}"]`).tap();
    await page.getByTestId('drawer-close').tap();
    const clip = clips(page).first();
    const b = (await clip.boundingBox())!;
    const touch = (type: string) =>
      clip.dispatchEvent(type, { pointerType: 'touch', pointerId: 7, button: 0, bubbles: true, clientX: b.x + b.width / 2, clientY: b.y + 20 });
    await touch('pointerdown');
    await page.waitForTimeout(100);
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch' })));
    await page.waitForTimeout(600);
    await expect(page.getByTestId('timeline-menu')).toHaveCount(0);
    await touch('pointerdown');
    await page.waitForTimeout(650);
    await expect(page.getByTestId('timeline-menu')).toBeVisible();
    const menu = (await page.getByTestId('timeline-menu').boundingBox())!;
    expect(menu.x + menu.width).toBeLessThanOrEqual(390);
    expect(menu.y + menu.height).toBeLessThanOrEqual(780);
  });
});
