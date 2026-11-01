import { expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** Create a project from the home screen and wait for the editor. */
export async function createProject(page: Page, name = 'E2E project') {
  await page.goto('/');
  await page.getByTestId('new-project').click();
  await page.getByTestId('new-project-name').fill(name);
  await page.getByTestId('create-project').click();
  await expect(page.getByTestId('viewer-canvas')).toBeVisible();
}

export async function importFiles(page: Page, files: string[]) {
  const before = await page.getByTestId('asset').count();
  await page.getByTestId('file-input').setInputFiles(files.map(fixture));
  await expect(page.getByTestId('asset')).toHaveCount(before + files.filter((f) => !f.endsWith('.txt')).length);
}

/** Click the "+" on an asset tile (adds it at the playhead). */
export async function addAsset(page: Page, name: string) {
  const tile = page.getByTestId('asset').filter({ hasText: name });
  await tile.hover();
  await tile.getByTestId('add-asset').click();
}

export async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-status')).toContainText('Saved');
}

/** Sum of RGB over a sparse sample of the preview canvas (0 = black). */
export async function canvasLuma(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector('[data-testid=viewer-canvas]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 400) s += d[i] + d[i + 1] + d[i + 2];
    return s;
  });
}
