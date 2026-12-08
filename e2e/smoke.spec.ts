// The main paths a photographer takes, on the built app, each in a fresh browser profile.
import {expect, test} from '@playwright/test';
import {importPhotos, newProject, skipTours, storedProjects, watchErrors} from './fixtures.ts';

test.beforeEach(async ({page}) => {await skipTours(page);});

test('the home screen loads alone, without the editor code, and shows the build', async ({page}) => {
 const errors = watchErrors(page);
 // Hold back the editor bundle: the home screen must not need it.
 let held = 0;
 await page.route(/\/assets\/Workspace-[^/]+\.js$/, route => {held++; void route.abort();});
 await page.goto('./album.html');
 await expect(page.getByRole('button', {name: '＋ 新增專案'}).first()).toBeVisible();
 await expect(page.getByTestId('build')).toHaveText(/^v\d+\.\d+\.\d+/);
 await page.waitForTimeout(500);
 await expect(page.getByRole('button', {name: '＋ 新增專案'}).first()).toBeEnabled();
 expect(held).toBeLessThanOrEqual(1);
 expect(errors.filter(e => !/Workspace|dynamically imported/.test(e)), errors.join('\n')).toEqual([]);
});

test('import photos, auto design an album, edit and keep it across a reload', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 18);
 await page.locator('.choice', {hasText: '相簿'}).first().click();
 await page.getByRole('button', {name: '建立'}).click();
 await expect(page.locator('.wiz-num').first()).toBeVisible();
 await page.getByTestId('wiz-run').click();
 await expect(page.locator('.planner canvas').first()).toBeVisible();
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});

 // Open a spread and turn the page.
 await page.locator('.planner canvas').nth(1).dblclick();
 await expect(page.locator('.spread-stage')).toBeVisible();
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('.spread-stage')).toBeVisible();

 // Undo and redo a layout change (mirror).
 const before = JSON.stringify((await storedProjects(page))[0].designs);
 await page.keyboard.press('m');
 await expect.poll(async () => JSON.stringify((await storedProjects(page))[0].designs)).not.toBe(before);
 await page.keyboard.press('Control+z');
 await expect.poll(async () => JSON.stringify((await storedProjects(page))[0].designs)).toBe(before);

 // Export dialog (loads on first use).
 await page.locator('.steps button', {hasText: '輸出'}).click();
 await expect(page.locator('#export-title')).toBeVisible();
 await page.getByRole('dialog').getByRole('button', {name: '關閉'}).first().click();
 await expect(page.locator('#export-title')).toBeHidden();

 // Preview window: opens and shows the album with its page turn.
 await page.locator('button[aria-label="更多"]').last().click();
 await page.getByRole('menuitem', {name: '預覽視窗'}).click();
 const [preview] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', {name: /開啟預覽視窗/}).click()]);
 const previewErrors = watchErrors(preview);
 await expect(preview.locator('.turn')).toBeVisible();
 await preview.close();
 expect(previewErrors, previewErrors.join('\n')).toEqual([]);
 await page.keyboard.press('Escape');

 const [stored] = await storedProjects(page);
 expect(stored.photos).toHaveLength(18);
 const album = stored.designs.find(d => d.kind === 'album')!;
 expect(album.spreads.length).toBeGreaterThan(2);

 await page.reload();
 await expect(page.locator('.workspace, .home').first()).toBeVisible();
 expect((await storedProjects(page))[0].designs.find(d => d.kind === 'album')!.spreads).toHaveLength(album.spreads.length);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('features that load on first use open: slideshow, wall art, help', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 6);
 await page.locator('.choice', {hasText: '幻燈片'}).first().click();
 await expect(page.locator('.show-editor')).toBeVisible();
 await page.locator('.title-btn').click();
 await page.getByRole('button', {name: /新增/}).first().click();
 await page.locator('.choice', {hasText: '掛畫'}).first().click();
 await expect(page.locator('.wall-editor')).toBeVisible();
 await page.getByRole('button', {name: '說明與快捷鍵'}).click();
 await expect(page.getByTestId('help-diagnostics')).toContainText('沒有錯誤記錄');

 await page.getByRole('button', {name: '關閉'}).first().click();
 expect(errors, errors.join('\n')).toEqual([]);
});

test('an Instagram post is made from the photos and opens in the strip editor', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 8);
 await page.locator('.choice', {hasText: 'IG 貼文'}).first().click();
 await page.getByRole('button', {name: '建立並自動選圖'}).click();
 await expect(page.locator('.designer canvas').first()).toBeVisible();
 await expect.poll(async () => (await storedProjects(page))[0].designs.find(d => d.kind === 'social')?.spreads.length ?? 0).toBeGreaterThan(0);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('a failed save stays on screen and is retried until it works', async ({page}) => {
 await newProject(page);
 // Make every project write fail, as a full disk would.
 await page.evaluate(() => {
  const put = IDBObjectStore.prototype.put;
  (window as unknown as {restorePut: () => void}).restorePut = () => {IDBObjectStore.prototype.put = put;};
  IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
   if (this.name === 'projects') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
   return put.apply(this, args);
  };
 });
 await page.locator('.choice', {hasText: '幻燈片'}).first().click();
 await expect(page.getByTestId('save-error')).toBeVisible();
 await expect(page.getByTestId('save-error')).toContainText('空間不足');
 // Closing the tab now would ask first.
 await page.evaluate(() => (window as unknown as {restorePut: () => void}).restorePut());
 await page.getByTestId('save-error').click();
 await expect(page.getByTestId('save-error')).toBeHidden();
 await expect(page.locator('.saved')).toHaveText('已儲存');
 expect((await storedProjects(page))[0]).toBeTruthy();
});

test('unexpected errors are noted in Help › Diagnostics', async ({page}) => {
 await newProject(page);
 await page.evaluate(() => {setTimeout(() => {throw new Error('e2e: deliberate failure');});});
 await expect(page.locator('.toast', {hasText: '診斷資訊'})).toBeVisible();
 await page.getByRole('button', {name: '說明與快捷鍵'}).click();
 await expect(page.getByTestId('help-diagnostics')).toContainText('1 個錯誤');
});

test('works offline after the first visit', async ({page, context}) => {
 await page.goto('./album.html');
 await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)).toBe('activated');
 await context.setOffline(true);
 await page.reload();
 await expect(page.getByRole('button', {name: '＋ 新增專案'}).first()).toBeVisible();
 await context.setOffline(false);
});
