import { expect, test, type Page } from '@playwright/test';
import { addAsset, canvasLuma, createProject, importFiles } from './helpers';

const clips = (page: Page) => page.getByTestId('clip');
const lanes = (page: Page) => page.locator('[data-track-id]');
const undoTitle = (page: Page) => page.locator('button[title^="Undo"]').getAttribute('title');

test.beforeEach(async ({ page }) => {
  await createProject(page);
  await importFiles(page, ['video.mp4', 'image.jpg', 'tone.wav']);
});

test.describe('timeline drags', () => {
  test('a clip keeps following the pointer after changing tracks, and the move is one undo step', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    const b = (await clips(page).first().boundingBox())!;
    const top = (await lanes(page).first().boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 90, top.y + 30, { steps: 6 });
    const crossed = (await clips(page).first().boundingBox())!;
    expect(crossed.y).toBeLessThan(b.y);
    await page.mouse.move(b.x + 290, top.y + 30, { steps: 6 });
    await page.mouse.up();
    const end = (await clips(page).first().boundingBox())!;
    expect(end.x).toBeGreaterThan(crossed.x + 150);
    expect(await undoTitle(page)).toContain('Move clip');
    await page.mouse.move(b.x + 500, top.y + 30);
    expect((await clips(page).first().boundingBox())!.x).toBe(end.x);
  });

  test('dragging below the last lane creates a track; coming back removes it', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const b = (await clips(page).first().boundingBox())!;
    const s = (await page.locator('.scroller').boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 40, s.y + s.height - 40, { steps: 6 });
    await expect(lanes(page)).toHaveCount(2);
    await page.mouse.move(b.x + 40, b.y + 20, { steps: 6 });
    await expect(lanes(page)).toHaveCount(1);
    await page.mouse.up();
  });

  test('a video clip dragged over an audio lane stays put vertically but still moves in time', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.getByRole('button', { name: 'Audio', exact: true }).click();
    const b = (await clips(page).first().boundingBox())!;
    const audio = (await lanes(page).nth(1).boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 140, audio.y + 20, { steps: 6 });
    await page.mouse.up();
    const end = (await clips(page).first().boundingBox())!;
    expect(end.y).toBe(b.y);
    expect(end.x).toBeGreaterThan(b.x + 50);
  });

  test('Escape cancels a drag', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const b = (await clips(page).first().boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 200, b.y + 20, { steps: 5 });
    await page.keyboard.press('Escape');
    await page.mouse.move(b.x + 260, b.y + 20);
    await page.mouse.up();
    expect((await clips(page).first().boundingBox())!.x).toBe(b.x);
  });

  test('grabbing a trim handle does not make the edge jump', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.locator('button[title="Snapping on (N, hold Alt to invert)"]').click();
    const b = (await clips(page).first().boundingBox())!;
    const x = b.x + b.width - 7;
    await page.mouse.move(x, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(x + 30, b.y + 20, { steps: 3 });
    await page.mouse.up();
    const w = (await clips(page).first().boundingBox())!.width;
    expect(Math.abs(w - b.width - 30)).toBeLessThan(3);
  });

  test('holding a clip at the right edge scrolls the timeline', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const b = (await clips(page).first().boundingBox())!;
    const s = (await page.locator('.scroller').boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width - 4, b.y + 20, { steps: 5 });
    await expect.poll(() => page.locator('.scroller').evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
    await page.mouse.up();
  });

  test('the middle of a tiny clip moves it instead of trimming', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    for (let i = 0; i < 18; i++) await page.locator('button[title="Zoom out (-)"]').click();
    const b = (await clips(page).first().boundingBox())!;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)!.className, [b.x + b.width / 2, b.y + 20]);
    expect(hit).not.toContain('trim');
  });

  test('a cancelled media drag leaves no drop indicators behind', async ({ page }) => {
    const tile = (await page.getByTestId('asset').filter({ hasText: 'image.jpg' }).boundingBox())!;
    const s = (await page.locator('.scroller').boundingBox())!;
    const ins = (await page.getByTestId('inspector').boundingBox())!;
    await page.mouse.move(tile.x + 30, tile.y + 20);
    await page.mouse.down();
    await page.mouse.move(tile.x + 45, tile.y + 35, { steps: 5 });
    await page.waitForTimeout(100);
    await page.mouse.move(s.x + 500, s.y + 60, { steps: 8 });
    await page.mouse.move(s.x + 505, s.y + 62);
    await expect(page.getByTestId('drop-ghost')).toBeVisible();
    await page.mouse.move(ins.x + 100, ins.y + 100, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.drop-line')).toHaveCount(0);
    await expect(page.locator('.stage.drop')).toHaveCount(0);
    await expect(clips(page)).toHaveCount(0);
  });
});

test.describe('dragging past other clips', () => {
  async function threeClips(page: Page) {
    for (let i = 0; i < 3; i++) {
      await addAsset(page, 'image.jpg');
      await page.keyboard.press('Escape');
      await page.keyboard.press('End');
    }
    await expect(clips(page)).toHaveCount(3);
  }

  test('a clip never freezes against its neighbours', async ({ page }) => {
    await threeClips(page);
    const first = clips(page).first();
    const id = await first.getAttribute('data-clip-id');
    const clip = page.locator(`[data-clip-id="${id}"]`);
    const b = (await clip.boundingBox())!;
    await page.mouse.move(b.x + 20, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 20 + b.width * 1.6, b.y + 20, { steps: 10 });
    await expect.poll(async () => (await clip.boundingBox())!.x).toBeGreaterThan(b.x + b.width * 2);
    await page.mouse.up();
  });

  test('a group hops over a clip that is in the way', async ({ page }) => {
    await threeClips(page);
    const [a, , c] = await clips(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-clip-id')!));
    const clip = page.locator(`[data-clip-id="${c}"]`);
    await page.locator(`[data-clip-id="${a}"]`).click();
    await clip.click({ modifiers: ['Shift'] });
    const b = (await clip.boundingBox())!;
    await page.mouse.move(b.x + 20, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 20 + b.width * 1.25, b.y + 20, { steps: 8 });
    await page.mouse.up();
    expect((await clip.boundingBox())!.x).toBeGreaterThan(b.x + b.width * 1.5);
  });
});

test.describe('gaps', () => {
  test('clicking empty space between clips and pressing Delete closes the gap, in one undo step', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await addAsset(page, 'image.jpg');
    const second = clips(page).nth(1);
    const b = (await second.boundingBox())!;
    await page.mouse.move(b.x + 20, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 120, b.y + 20, { steps: 5 });
    await page.mouse.up();
    const moved = (await second.boundingBox())!;

    await page.mouse.click(moved.x - 50, moved.y + 20);
    await expect(page.getByTestId('gap')).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(clips(page)).toHaveCount(2);
    await expect(page.getByTestId('gap')).toHaveCount(0);
    expect(Math.abs((await second.boundingBox())!.x - b.x)).toBeLessThan(2);

    await page.keyboard.press('ControlOrMeta+z');
    expect(Math.abs((await second.boundingBox())!.x - moved.x)).toBeLessThan(2);
  });

  test('the gap button deletes it; Escape and clips clear the gap; past the last clip is no gap', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const first = clips(page).first();
    const b = (await first.boundingBox())!;
    await page.mouse.click(b.x + b.width + 60, b.y + 20);
    await expect(page.getByTestId('gap')).toHaveCount(0);

    await page.mouse.move(b.x + 20, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 120, b.y + 20, { steps: 5 });
    await page.mouse.up();
    await page.mouse.click(b.x + 30, b.y + 20);
    await expect(page.getByTestId('gap')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('gap')).toHaveCount(0);

    await page.mouse.click(b.x + 30, b.y + 20);
    await page.getByTestId('delete-gap').click();
    expect(Math.abs((await first.boundingBox())!.x - b.x)).toBeLessThan(2);
  });
});

test.describe('transport', () => {
  test('skip buttons go to the selected clip edges, or the project edges without a selection', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    const timecode = async () => (await page.getByTestId('timecode').locator('.now').innerText());
    await page.getByTestId('go-end').click();
    const projectEnd = await timecode();

    await clips(page).first().click();
    await page.getByTestId('go-end').click();
    const clipEnd = await timecode();
    expect(clipEnd).not.toBe(projectEnd);
    expect(clipEnd).not.toBe('00:00:00');

    await clips(page).nth(1).click();
    await page.getByTestId('go-start').click();
    expect(await timecode()).toBe(clipEnd);
    await page.getByTestId('go-end').click();
    expect(await timecode()).toBe(projectEnd);
  });
});

test.describe('playhead', () => {
  test('stays visible when moved by keyboard', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    for (let i = 0; i < 9; i++) await page.locator('button[title="Zoom in (+)"]').click();
    await page.keyboard.press('End');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const s = document.querySelector('.scroller')!.getBoundingClientRect();
          const x = document.querySelector('[data-testid=playhead]')!.getBoundingClientRect().x;
          return x >= s.left + 184 && x <= s.right;
        }),
      )
      .toBe(true);
  });

  test('can be parked past the end, where new clips land', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const b = (await clips(page).first().boundingBox())!;
    const r = (await page.getByTestId('ruler').boundingBox())!;
    await page.mouse.click(b.x + b.width + 300, r.y + 10);
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    await expect(clips(page)).toHaveCount(2);
    const added = (await clips(page).filter({ hasText: 'Your text' }).boundingBox())!;
    expect(added.x).toBeGreaterThan(b.x + b.width + 200);
  });

  test('the viewer holds the last frame at the end', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await expect.poll(() => canvasLuma(page)).toBeGreaterThan(1000);
  });

  test('keyboard zoom keeps the playhead in place', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    const r = (await page.getByTestId('ruler').boundingBox())!;
    await page.mouse.click(r.x + 300, r.y + 10);
    const before = (await page.getByTestId('playhead').boundingBox())!.x;
    for (let i = 0; i < 4; i++) await page.keyboard.press('=');
    await expect.poll(async () => Math.abs((await page.getByTestId('playhead').boundingBox())!.x - before)).toBeLessThan(3);
  });
});

test.describe('keyboard', () => {
  test('shortcuts do nothing behind a dialog', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.getByTestId('export').click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Delete');
    await expect(clips(page)).toHaveCount(1);
    await page.keyboard.press('t');
    await expect(clips(page)).toHaveCount(1);
  });

  test('holding a key performs its action once', async ({ page }) => {
    for (let i = 0; i < 5; i++) await page.keyboard.down('t');
    await page.keyboard.up('t');
    await expect(clips(page)).toHaveCount(1);
  });

  test('Space works right after using a dropdown', async ({ page }) => {
    await addAsset(page, 'video.mp4');
    await page.keyboard.press('Escape');
    const select = page.getByTestId('resolution');
    await select.focus();
    await select.selectOption({ index: 1 });
    await page.keyboard.press('Space');
    await expect(page.getByTestId('play')).toHaveAttribute('title', /Pause/);
  });
});

test.describe('locking', () => {
  test('a locked clip cannot be deleted, resized or edited', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.locator('button[title="Lock"]').first().click();
    await expect(page.locator('[data-handle]')).toHaveCount(0);
    await expect(page.getByTestId('locked-note')).toBeVisible();
    await expect(page.getByTestId('prop-x').locator('input')).toBeDisabled();
    await page.keyboard.press('Delete');
    await expect(clips(page)).toHaveCount(1);
  });
});

test.describe('viewer', () => {
  test('dragging a multi-selection moves every selected clip', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    const [a, b] = [clips(page).nth(0), clips(page).nth(1)];
    await a.click();
    await b.click({ modifiers: ['Shift'] });
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2 + 60, c.y + c.height / 2, { steps: 5 });
    await page.mouse.up();
    await a.click();
    const ax = Number(await page.getByTestId('prop-x').locator('input').inputValue());
    await b.click();
    const bx = Number(await page.getByTestId('prop-x').locator('input').inputValue());
    expect(ax).toBeGreaterThan(960);
    expect(bx).toBe(ax);
  });

  test('a resized edge catches on the frame edge, unless Ctrl is held', async ({ page }) => {
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    const x = () => page.getByTestId('prop-x').locator('input').inputValue().then(Number);
    const pull = async (modifier?: 'Control') => {
      const h = (await page.locator('[data-handle=e]').boundingBox())!;
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      if (modifier) await page.keyboard.down(modifier);
      await page.mouse.down();
      // Three screen pixels short of the frame's right edge.
      await page.mouse.move(c.x + c.width - 3, h.y + h.height / 2, { steps: 6 });
      await expect(page.locator('line.guide')).toHaveCount(modifier ? 0 : 1);
      await page.mouse.up();
      if (modifier) await page.keyboard.up(modifier);
    };
    // The text box spans 192..1728 of a 1920-wide frame; its right edge lands on 1920.
    await pull();
    expect(await x()).toBeCloseTo((192 + 1920) / 2, 0);
    await expect(page.locator('line.guide')).toHaveCount(0);

    await page.keyboard.press('ControlOrMeta+z');
    await pull('Control');
    expect(await x()).toBeLessThan(1055);
  });

  test('clicking outside the frame deselects', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await expect(page.locator('[data-handle]')).toHaveCount(8);
    const s = (await page.locator('.stage').boundingBox())!;
    await page.mouse.click(s.x + 4, s.y + s.height / 2);
    await expect(page.locator('[data-handle]')).toHaveCount(0);
  });

  test('double-click edits text in place; Escape reverts', async ({ page }) => {
    await page.keyboard.press('t');
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    await page.mouse.dblclick(c.x + c.width / 2, c.y + c.height / 2);
    const input = page.getByTestId('inline-text');
    await expect(input).toBeFocused();
    await page.keyboard.type('Hello');
    await expect(clips(page).filter({ hasText: 'Hello' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(input).toHaveCount(0);
    await expect(clips(page).filter({ hasText: 'Your text' })).toBeVisible();
  });

  test('double-click on a selected clip selects the one below, then wraps', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    const name = page.getByTestId('text-input');
    await expect(name).toBeVisible();
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    const dbl = () => page.mouse.dblclick(c.x + c.width / 2, c.y + c.height / 2);

    await dbl();
    await expect(name).toHaveCount(0);
    await expect(page.getByTestId('inline-text')).toHaveCount(0);
    await dbl();
    await expect(name).toBeVisible();
    await expect(page.getByTestId('inline-text')).toHaveCount(0);
  });

  test('double-click on an unselected text clip still edits it', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    await page.getByRole('button', { name: 'Track', exact: true }).click();
    await page.keyboard.press('t');
    await page.getByTestId('text-input').blur();
    await page.keyboard.press('Escape');
    const c = (await page.getByTestId('viewer-canvas').boundingBox())!;
    await page.mouse.dblclick(c.x + c.width / 2, c.y + c.height / 2);
    await expect(page.getByTestId('inline-text')).toBeFocused();
  });

  test('preview zoom out reveals more around the frame', async ({ page }) => {
    const w0 = (await page.getByTestId('viewer-canvas').boundingBox())!.width;
    await page.getByTitle('Zoom preview out').click();
    expect((await page.getByTestId('viewer-canvas').boundingBox())!.width).toBeLessThan(w0);
    await page.getByTestId('view-fit').click();
    expect((await page.getByTestId('viewer-canvas').boundingBox())!.width).toBe(w0);
  });
});

test.describe('media panel', () => {
  test('removing used media asks first', async ({ page }) => {
    await addAsset(page, 'image.jpg');
    const tile = page.getByTestId('asset').filter({ hasText: 'image.jpg' });
    await tile.hover();
    await tile.getByTestId('remove-asset').click();
    await expect(clips(page)).toHaveCount(1);
    await page.getByTestId('confirm-remove').click();
    await expect(clips(page)).toHaveCount(0);
  });
});
