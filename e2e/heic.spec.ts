// HEIC photos (as iPhones save them): browsers other than Safari cannot decode them, so the app
// falls back to heic-to. The test photos are synthetic (e2e/fixtures/make-heic.py).
import {expect, test} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {newProject, skipTours, storedProjects, watchErrors} from './fixtures.ts';

const fixture = (name: string) => ({name, mimeType: 'image/heic', buffer: readFileSync(new URL(`./fixtures/${name}`, import.meta.url))});
const files = [fixture('synthetic-landscape.heic'), fixture('synthetic-portrait.heic')];

test('HEIC photos import into an album with their size and capture time', async ({page}) => {
 test.setTimeout(120_000);
 await skipTours(page);
 const errors = watchErrors(page);
 await newProject(page);
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
 await chooser.setFiles(files);
 await expect(page.locator('.toast', {hasText: '已匯入 2 張'})).toBeVisible({timeout: 90_000});
 await expect.poll(async () => (await storedProjects(page))[0].photos.length).toBe(2);
 const photos = (await storedProjects(page))[0].photos as {name: string; width: number; height: number; taken?: number}[];
 const byName = Object.fromEntries(photos.map(p => [p.name, p]));
 expect([byName['synthetic-landscape.heic'].width, byName['synthetic-landscape.heic'].height]).toEqual([1200, 800]);
 expect([byName['synthetic-portrait.heic'].width, byName['synthetic-portrait.heic'].height]).toEqual([800, 1200]);
 expect(byName['synthetic-portrait.heic'].taken! - byName['synthetic-landscape.heic'].taken!).toBe(120_000);
 expect(new Date(byName['synthetic-landscape.heic'].taken!).getFullYear()).toBe(2026);
 // The thumbnails were made from the decoded pixels.
 await expect(page.locator('.photos-panel img').first()).toBeVisible();
 expect(errors, errors.join('\n')).toEqual([]);
});

test('the frame page opens a HEIC photo and reads its camera fields', async ({page}) => {
 test.setTimeout(120_000);
 const errors = watchErrors(page);
 await page.goto('./');
 await page.getByLabel('照片檔案').setInputFiles(files[0]);
 await expect(page.getByLabel('相機型號')).toHaveValue('Test Camera', {timeout: 90_000});
 const size = await page.locator('canvas').first().evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
 expect(size[0]).toBeGreaterThan(size[1]);
 expect(errors, errors.join('\n')).toEqual([]);
});
