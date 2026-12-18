import { expect, test, type Page } from '@playwright/test';
import { copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, importFiles, waitSaved } from './helpers';

const RED = '#f05252';
const clips = (page: Page) => page.getByTestId('clip');
const now = (page: Page) => page.getByTestId('timecode').locator('.now');
const undoTitle = (page: Page) => page.locator('button[title^="Undo"]').getAttribute('title');

/** A colour clip at the playhead, from the Elements tab. */
async function solid(page: Page) {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.locator(`button[title="${RED}"]`).click();
}

/** Make writes to one IndexedDB store fail as if storage were full, until `restoreStore` is called. */
async function failStore(page: Page, store: string) {
  await page.evaluate((name) => {
    const w = window as unknown as { __failing?: Set<string>; __putPatched?: boolean };
    w.__failing ??= new Set();
    w.__failing.add(name);
    if (w.__putPatched) return;
    w.__putPatched = true;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (w.__failing!.has(this.name)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.apply(this, args);
    };
  }, store);
}
const restoreStore = (page: Page, store: string) => page.evaluate((name) => (window as unknown as { __failing: Set<string> }).__failing.delete(name), store);

test.describe('saved projects', () => {
  test('markers survive a reload and a duplicate', async ({ page }) => {
    await createProject(page);
    await solid(page);
    await page.keyboard.press('Escape');
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('m');
    await waitSaved(page);

    await page.reload();
    await expect(clips(page)).toHaveCount(1);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(now(page)).toHaveText('00:01:00');

    await page.getByRole('button', { name: 'Back to projects' }).click();
    await page.getByTestId('project-card').first().getByRole('button', { name: 'Project actions' }).click();
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(2);
    await page.getByTestId('project-card').first().click();
    await expect(clips(page)).toHaveCount(1);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(now(page)).toHaveText('00:01:00');
  });

  test('each project card says how much space the project takes, and the total agrees', async ({ page }) => {
    // Like Safari, whose estimate leaves the media files out.
    await page.addInitScript(() => {
      navigator.storage.estimate = async () => ({ usage: 4_000, quota: 1e9 });
    });
    await createProject(page);
    await importFiles(page, ['video.mp4']);
    await waitSaved(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    // video.mp4 is 155 KB, plus its thumbnails and the project itself.
    const size = page.getByTestId('project-card').first().getByTestId('project-size');
    await expect(size).toHaveText(/^\d+ KB$/);
    const kb = parseInt(await size.innerText());
    expect(kb).toBeGreaterThanOrEqual(155);
    expect(kb).toBeLessThan(1000);
    await expect(page.getByTestId('storage-total')).toHaveText(`Stored in this browser · ${kb} KB`);
  });

  test('everything stored can be deleted from the projects page, in every open tab', async ({ page, context }) => {
    await createProject(page);
    await importFiles(page, ['image.jpg']);
    await waitSaved(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    await page.evaluate(async () => {
      localStorage.setItem('ve.timelineHeight', '250');
      await (await caches.open('transformers-cache')).put('/model.onnx', new Response('weights'));
    });
    const other = await context.newPage();
    await other.goto('/');
    await expect(other.getByTestId('project-card')).toHaveCount(1);
    await other.evaluate(() => ((window as unknown as { marked: boolean }).marked = true));

    await page.getByTestId('wipe-all').click();
    const go = page.getByTestId('wipe-go');
    await expect(go).toBeDisabled();
    await page.getByTestId('wipe-confirm').fill('delet');
    await expect(go).toBeDisabled();
    await page.getByTestId('wipe-confirm').fill('Delete');
    await go.click();

    await expect(page.getByTestId('project-card')).toHaveCount(0);
    expect(await page.evaluate(async () => [localStorage.length, (await caches.keys()).length])).toEqual([0, 0]);
    // The other tab let go of the database and started afresh, rather than holding the deletion up.
    await expect.poll(() => other.evaluate(() => (window as unknown as { marked?: boolean }).marked ?? false)).toBe(false);
    await expect(other.getByTestId('project-card')).toHaveCount(0);
  });

  test('a tab that will not let go of the data holds the deletion up, and the page says so', async ({ page, context }) => {
    await createProject(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    // Like a tab running an older version of the app: it keeps the database open when asked to let go.
    const old = await context.newPage();
    await old.goto('/favicon.svg');
    await old.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const req = indexedDB.open('video-editor');
          req.onsuccess = () => {
            (window as unknown as { held: IDBDatabase }).held = req.result;
            resolve();
          };
        }),
    );

    await page.getByTestId('wipe-all').click();
    await page.getByTestId('wipe-confirm').fill('delete');
    await page.getByTestId('wipe-go').click();
    await expect(page.getByTestId('wipe-blocked')).toBeVisible();
    await expect(page.getByTestId('wipe-go')).toBeDisabled();

    await old.evaluate(() => (window as unknown as { held: IDBDatabase }).held.close());
    await expect(page.getByTestId('project-card')).toHaveCount(0);
    await expect(page.getByTestId('wipe-blocked')).toHaveCount(0);
  });

  test('a project edited for only a moment and left at once still gets its picture in the list', async ({ page }) => {
    await createProject(page);
    await solid(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    const img = page.getByTestId('project-card').first().locator('.thumb img');
    await expect(img).toBeVisible();
    const [r, g] = await img.evaluate(async (el) => {
      const image = el as HTMLImageElement;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = c.height = 4;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0, 4, 4);
      return [...ctx.getImageData(2, 2, 1, 1).data];
    });
    expect(r).toBeGreaterThan(180);
    expect(g).toBeLessThan(120);
  });

  test('a failed save is reported once and retried until it works', async ({ page }) => {
    await createProject(page);
    await solid(page);
    await waitSaved(page);
    await failStore(page, 'projects');
    await page.keyboard.press('End');
    await solid(page);
    await expect(page.getByTestId('save-status')).toContainText('Save failed');
    await expect(page.getByRole('alert')).toContainText('not enough space');
    await restoreStore(page, 'projects');
    await expect(page.getByTestId('save-status')).toContainText('Saved', { timeout: 15_000 });
    await page.reload();
    await expect(clips(page)).toHaveCount(2);
  });

  test('an import goes ahead when its thumbnail cannot be cached', async ({ page }) => {
    await createProject(page);
    await failStore(page, 'derived');
    await importFiles(page, ['image.jpg']);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a backup that cannot be restored in full leaves nothing behind', async ({ page }) => {
    test.setTimeout(90_000);
    await createProject(page);
    await importFiles(page, ['image.jpg']);
    await waitSaved(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    await page.getByTestId('project-card').first().getByRole('button', { name: 'Project actions' }).click();
    const download = page.waitForEvent('download');
    await page.getByTestId('backup-project').click();
    const path = join(tmpdir(), `quality-${Date.now()}.vproj`);
    copyFileSync((await (await download).path())!, path);

    await failStore(page, 'media');
    await page.getByTestId('restore-input').setInputFiles([path]);
    await expect(page.getByRole('alert')).toContainText('Could not restore the backup. Browser storage is full');
    await page.reload();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
  });

  test('a project open in a second tab says so there', async ({ page, context }) => {
    await createProject(page);
    const second = await context.newPage();
    await second.goto(page.url());
    await expect(second.getByTestId('viewer-canvas')).toBeVisible();
    await expect(second.getByTestId('toast').filter({ hasText: 'also open in another tab' })).toBeVisible();
    await expect(page.getByText('also open in another tab')).toHaveCount(0);
    await second.close();
  });
});

test.describe('keyboard editing', () => {
  test('split all tracks, select from the playhead on, and move clips by frames', async ({ page }) => {
    await createProject(page);
    await solid(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await expect(clips(page)).toHaveCount(2);

    // One clip selected: S cuts only it, Shift+S cuts every track.
    await clips(page).first().click();
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+S');
    await expect(clips(page)).toHaveCount(4);
    expect(await undoTitle(page)).toContain('Split all tracks');

    await page.keyboard.press('Shift+A');
    await expect(page.locator('.clip.selected')).toHaveCount(2);

    const left = async () => (await page.locator('.clip.selected').first().boundingBox())!.x;
    const before = await left();
    for (let i = 0; i < 3; i++) await page.keyboard.press('.');
    await expect.poll(left).toBeGreaterThan(before + 1);
    expect(await undoTitle(page)).toContain('Move clips');
    for (let i = 0; i < 3; i++) await page.keyboard.press(',');
    await expect.poll(left).toBeCloseTo(before, 0);
    // Back against the clips before them: no further.
    await page.keyboard.press(',');
    await expect.poll(left).toBeCloseTo(before, 0);
  });

  test('a slider reached by keyboard keeps the arrow keys; Home and End still move the playhead', async ({ page }) => {
    await createProject(page);
    await solid(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    const slider = page.getByRole('slider', { name: 'Timeline zoom' });
    await slider.focus();
    const value = await slider.inputValue();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(await slider.inputValue()).not.toBe(value);
    await expect(now(page)).toHaveText('00:00:00');
    await page.keyboard.press('End');
    await expect(now(page)).not.toHaveText('00:00:00');

    // Left focused by the mouse, it gives the arrows back to frame stepping.
    await page.keyboard.press('Home');
    await slider.click();
    await page.keyboard.press('ArrowRight');
    await expect(now(page)).toHaveText('00:00:01');
  });
});

test.describe('accessibility', () => {
  test('projects open from the keyboard; dialogs keep focus and give it back', async ({ page }) => {
    await createProject(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    await page.getByTestId('project-card').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('viewer-canvas')).toBeVisible();

    await page.getByTestId('export').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('export')).toBeFocused();
  });

  test('the projects page invites feedback by email', async ({ page }) => {
    await page.goto('/');
    const link = page.getByTestId('feedback').getByRole('link', { name: 'palmtop_shire2b@icloud.com' });
    await expect(link).toBeVisible();
    expect(await link.getAttribute('href')).toBe('mailto:palmtop_shire2b@icloud.com?subject=Video%20editor%20feedback');
    await createProject(page);
    await page.getByRole('button', { name: 'Back to projects' }).click();
    await expect(page.getByTestId('feedback')).toBeVisible();
  });

  test('the file buttons on the home screen can be reached by keyboard, and look clickable', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start from files', 'Open backup']) {
      const button = page.locator('label.btn', { hasText: name }).first();
      await expect(button).toBeVisible();
      expect(await button.evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer');
    }
    const names: string[] = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      names.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.closest('label')?.textContent?.trim() || document.activeElement?.textContent?.trim() || ''));
    }
    expect(names.join('|')).toContain('Start a project from files');
    expect(names.join('|')).toContain('Open backup');
  });
});

test.describe('loading', () => {
  test('the project list loads without the editor or the media engine', async ({ page }) => {
    const scripts: { url: string; size: number }[] = [];
    page.on('response', async (r) => {
      if (r.url().endsWith('.js')) scripts.push({ url: r.url(), size: (await r.body().catch(() => Buffer.alloc(0))).length });
    });
    await page.goto('/');
    await expect(page.getByTestId('new-project')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(scripts.map((s) => s.url).filter((u) => /EditorView|exporter|codec|mediabunny|worker/.test(u))).toEqual([]);
    expect(scripts.reduce((sum, s) => sum + s.size, 0)).toBeLessThan(250_000);
  });
});

test.describe('phones', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

  test('a double tap never zooms, and taps do not select the interface text', async ({ page }) => {
    await createProject(page);
    const style = (testId: string) => page.getByTestId(testId).evaluate((el) => [getComputedStyle(el).touchAction, getComputedStyle(el).userSelect]);
    expect(await style('dock-media')).toEqual(['manipulation', 'none']);
    expect(await style('timecode')).toEqual(['manipulation', 'none']);
    await page.getByTestId('dock-inspector').tap();
    const field = page.getByTestId('inspector').locator('input').first();
    expect(await field.evaluate((el) => getComputedStyle(el).userSelect)).toBe('text');
  });

  test('adding something from the Add drawer closes it, to show the result', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('dock-media').tap();
    await page.getByRole('tab', { name: 'Elements' }).tap();
    await page.locator(`button[title="${RED}"]`).tap();
    await expect(page.getByTestId('drawer-close')).toHaveCount(0);
    await expect(clips(page)).toHaveCount(1);
    await expect(page.getByTestId('viewer-canvas')).toBeInViewport();
  });

  test('the project list and the top bar fit', async ({ page }) => {
    await page.goto('/');
    for (const b of await page.getByRole('button').all()) {
      if (!(await b.isVisible())) continue;
      const box = (await b.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await createProject(page, 'A long project name');
    expect((await page.getByTestId('project-name').boundingBox())!.width).toBeGreaterThan(80);
  });

  test('editing keeps the preview in sight, with finger-sized buttons and fields that do not zoom', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('dock-media').tap();
    await page.getByRole('tab', { name: 'Elements' }).tap();
    await page.locator(`button[title="${RED}"]`).tap();
    await clips(page).first().tap();
    await page.getByTestId('dock-inspector').tap();

    const canvas = (await page.getByTestId('viewer-canvas').boundingBox())!;
    const inspector = (await page.getByTestId('inspector').boundingBox())!;
    expect(canvas.height).toBeGreaterThan(120);
    expect(canvas.y + canvas.height).toBeLessThanOrEqual(inspector.y + 1);
    await expect(page.getByTestId('prop-x')).toBeVisible();
    expect(await page.getByTestId('prop-x').locator('input').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);

    for (const id of ['play', 'dock-media', 'dock-inspector', 'export']) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(36);
    await page.getByTestId('dock-inspector').tap();
    for (const id of ['split', 'ripple-mode']) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(36);
  });

  test('on empty space a swipe scrolls and selects nothing; holding still, then dragging, selects', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('dock-media').tap();
    await page.getByRole('tab', { name: 'Elements' }).tap();
    await page.locator(`button[title="${RED}"]`).tap();
    await page.getByRole('button', { name: 'Track', exact: true }).tap();
    await page.keyboard.press('Escape');
    await expect(page.locator('.clip.selected')).toHaveCount(0);

    // The new track's lane, with nothing on it, and the clip's beside it.
    const clip = (await clips(page).first().boundingBox())!;
    const scroller = page.locator('.timeline .scroller');
    const lane = (await page.locator('.lane').filter({ hasNot: page.locator('.clip') }).boundingBox())!;
    const y = lane.y + lane.height / 2;
    const x = clip.x + clip.width / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', { x, y, xDistance: -150, gestureSourceType: 'touch', speed: 600 });
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
    await expect(page.locator('.clip.selected')).toHaveCount(0);
    await expect(page.getByTestId('marquee')).toHaveCount(0);

    // Hold, then drag over the clip: the box selects it, and the timeline stays put.
    await scroller.evaluate((el) => (el.scrollLeft = 0));
    const at = (dx: number, dy: number) => [{ x: x + dx, y: y + dy, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0, 0) });
    await page.waitForTimeout(700);
    // Towards the clip's lane.
    const down = clip.y > lane.y ? 1 : -1;
    for (let d = 10; d <= 60; d += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(-d, down * d) });
    await expect(page.getByTestId('marquee')).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('.clip.selected')).toHaveCount(1);
    await expect(page.getByTestId('marquee')).toHaveCount(0);
    expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(0);
    await expect(page.getByTestId('timeline-menu')).toHaveCount(0);
  });

  test('a swipe over a clip scrolls the timeline, a tap selects it, and two fingers zoom', async ({ page }) => {
    await createProject(page);
    await page.getByTestId('dock-media').tap();
    await page.getByRole('tab', { name: 'Elements' }).tap();
    await page.locator(`button[title="${RED}"]`).tap();
    await page.keyboard.press('Escape');
    await expect(page.locator('.clip.selected')).toHaveCount(0);

    const clip = clips(page).first();
    const box = (await clip.boundingBox())!;
    const scroller = page.locator('.timeline .scroller');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', { x: box.x + box.width / 2, y: box.y + box.height / 2, xDistance: -150, gestureSourceType: 'touch', speed: 600 });
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
    await expect(page.locator('.clip.selected')).toHaveCount(0);
    expect(await undoTitle(page)).not.toContain('Move');

    await scroller.evaluate((el) => (el.scrollLeft = 0));
    await clip.tap();
    await expect(page.locator('.clip.selected')).toHaveCount(1);

    const zoom = page.getByRole('slider', { name: 'Timeline zoom' });
    const before = Number(await zoom.inputValue());
    const s = (await scroller.boundingBox())!;
    // Two fingers spreading apart over the lanes.
    const cx = s.x + s.width * 0.6;
    const cy = s.y + s.height - 24;
    const fingers = (d: number) => [
      { x: cx - d, y: cy, id: 1 },
      { x: cx + d, y: cy, id: 2 },
    ];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(20) });
    for (let d = 30; d <= 120; d += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(d) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(before + 0.02);
  });

  test('on its side, the preview sits beside the timeline instead of above it', async ({ page }) => {
    await page.setViewportSize({ width: 812, height: 375 });
    await createProject(page);
    const canvas = (await page.getByTestId('viewer-canvas').boundingBox())!;
    const timeline = (await page.locator('.timeline .scroller').boundingBox())!;
    expect(canvas.height).toBeGreaterThan(150);
    expect(timeline.x).toBeGreaterThanOrEqual(canvas.x + canvas.width - 1);
  });
});
