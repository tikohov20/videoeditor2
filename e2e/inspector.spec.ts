import { expect, test, type Page } from '@playwright/test';
import { addAsset, createProject, importFiles } from './helpers';

const value = (page: Page, prop: string) => page.getByTestId(`prop-${prop}`).locator('input');
const num = async (page: Page, prop: string) => Number(await value(page, prop).inputValue());
async function set(page: Page, prop: string, v: number) {
  await value(page, prop).fill(String(v));
  await value(page, prop).press('Enter');
}
/** Step frames from the keyboard, with the focus off the inspector. */
async function step(page: Page, frames: number) {
  await page.getByTestId('ruler').click({ position: { x: 1, y: 5 } });
  await page.keyboard.press('Home');
  for (let i = 0; i < frames; i++) await page.keyboard.press('ArrowRight');
}

test.beforeEach(async ({ page }) => {
  await createProject(page);
  await importFiles(page, ['video.mp4', 'image.jpg']);
});

test.describe('inspector', () => {
  test("a clip's settings are split into tabs, and the chosen tab stays while moving between clips", async ({ page }) => {
    await addAsset(page, 'video.mp4');
    const tabs = page.getByRole('tablist', { name: 'Clip settings' }).getByRole('tab');
    await expect(tabs).toHaveText(['Video', 'Animate', 'Effects', 'Audio', 'Speed']);
    await expect(page.getByTestId('prop-x')).toBeVisible();
    await expect(page.getByTestId('filter-brightness')).toHaveCount(0);

    await page.getByTestId('insp-tab-effects').click();
    await expect(page.getByTestId('filter-brightness')).toBeVisible();
    await expect(page.getByTestId('prop-x')).toHaveCount(0);
    // A click on a tab leaves the arrow keys to the playhead.
    const now = page.getByTestId('timecode').locator('.now');
    const before = await now.textContent();
    await page.keyboard.press('ArrowRight');
    await expect(now).not.toHaveText(before!);
    await expect(page.getByTestId('insp-tab-effects')).toHaveAttribute('aria-selected', 'true');

    // A picture has no sound or speed, but still has effects: that tab stays open.
    await page.getByTestId('clip').first().click();
    await page.keyboard.press('Delete');
    await addAsset(page, 'image.jpg');
    await expect(tabs).toHaveText(['Image', 'Animate', 'Effects']);
    await expect(page.getByTestId('insp-tab-effects')).toHaveAttribute('aria-selected', 'true');
  });

  test('the Transform diamond keys every value at once, and changes after that animate', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const x0 = await num(page, 'x');
    const w0 = await num(page, 'width');
    await page.keyboard.press('Home');
    await page.getByTestId('kf-transform').click();
    for (const prop of ['x', 'y', 'width', 'height', 'scale', 'rotation', 'opacity']) {
      await expect(page.getByTestId(`kf-${prop}`)).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(page.getByTestId('kf-transform')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('easing')).toBeVisible();

    // One second in, move and shrink it: both become keyframes there.
    await step(page, 30);
    await expect(page.getByTestId('kf-transform')).toHaveAttribute('aria-pressed', 'false');
    await set(page, 'x', x0 + 300);
    await set(page, 'width', Math.round(w0 / 2));
    await expect(page.getByTestId('kf-x')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('kf-width')).toHaveAttribute('aria-pressed', 'true');

    // Half way, both are half way.
    await step(page, 15);
    await expect.poll(() => num(page, 'x')).toBeCloseTo(x0 + 150, -1);
    await expect.poll(() => num(page, 'width')).toBeCloseTo(w0 * 0.75, -1);

    // The arrows beside the diamond jump between keyframes.
    await page.getByTestId('kf-transform-prev').click();
    await expect(page.getByTestId('kf-transform')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => num(page, 'x')).toBe(x0);
    await page.getByTestId('kf-transform-next').click();
    await expect.poll(() => num(page, 'x')).toBe(x0 + 300);

    // Pressing it on a keyframe removes that keyframe from every value.
    await page.getByTestId('kf-transform-prev').click();
    await page.getByTestId('kf-transform').click();
    await expect(page.getByTestId('kf-transform')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => num(page, 'x')).toBe(x0 + 300);
    await expect.poll(() => num(page, 'width')).toBe(Math.round(w0 / 2));
  });

  test('once one value is animated, changing another one animates it from the playhead on', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const y0 = await num(page, 'y');
    await page.keyboard.press('Home');
    await page.getByTestId('kf-opacity').click();
    await step(page, 30);
    await set(page, 'y', y0 - 200);
    await expect(page.getByTestId('kf-y')).toHaveAttribute('aria-pressed', 'true');
    await step(page, 0);
    await expect.poll(() => num(page, 'y')).toBe(y0);
  });

  test('Shift+K keyframes the selected clip at the playhead', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await step(page, 10);
    await page.getByTestId('clip').first().click();
    await page.keyboard.press('Shift+K');
    await expect(page.getByTestId('kf-transform')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('clip').first().locator('.kf')).toHaveCount(1);
    await page.keyboard.press('Shift+K');
    await expect(page.getByTestId('kf-transform')).toHaveAttribute('aria-pressed', 'false');
  });

  test('a folded section stays folded for other clips and after a reload', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await expect(page.getByTestId('crop-left')).toBeVisible();
    await page.getByTestId('panel-toggle-crop').click();
    await expect(page.getByTestId('panel-toggle-crop')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('crop-left')).toHaveCount(0);
    await page.reload();
    await page.getByTestId('clip').first().click();
    await expect(page.getByTestId('prop-x')).toBeVisible();
    await expect(page.getByTestId('crop-left')).toHaveCount(0);
    await page.getByTestId('panel-toggle-crop').press('Enter');
    await expect(page.getByTestId('crop-left')).toBeVisible();
  });
});
