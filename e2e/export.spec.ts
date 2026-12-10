// Album export: it keeps running with its dialog closed, the header shows how far it is, and the
// files still arrive. Synthetic photos only.
import {expect, test} from '@playwright/test';
import {importPhotos, newProject, skipTours, watchErrors} from './fixtures.ts';

test.beforeEach(async ({page}) => {await skipTours(page);});

test('an album export runs on with its dialog closed and delivers its files', async ({page}) => {
 test.setTimeout(180_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 8);
 await page.locator('.choice', {hasText: '相簿'}).first().click();
 await page.getByRole('button', {name: '建立'}).click();
 await page.getByTestId('wiz-run').click();
 await expect(page.locator('.planner canvas').first()).toBeVisible();
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});

 await page.locator('.steps button', {hasText: '輸出'}).click();
 const dialog = page.getByRole('dialog');
 await dialog.locator('.choice', {hasText: '印刷跨頁'}).click();
 const done = page.waitForEvent('download', {timeout: 150_000});
 await dialog.getByRole('button', {name: '開始匯出'}).click();
 await expect(dialog.getByTestId('export-progress')).toBeVisible();
 await dialog.getByRole('button', {name: '在背景繼續'}).click();
 await expect(page.locator('#export-title')).toBeHidden();
 // The header's ring stays while it runs; the editor is usable meanwhile.
 await expect(page.getByTestId('jobs-chip')).toBeVisible();
 await page.getByTestId('jobs-chip').click();
 await expect(page.locator('.jobs-pop').getByTestId('job')).toHaveCount(1);
 await page.keyboard.press('Escape');
 const download = await done;
 expect(download.suggestedFilename()).toMatch(/\.zip$/);
 await expect(page.getByTestId('jobs-chip')).toHaveCount(0);
 await expect(page.locator('.toast')).toContainText(/已匯出 \d+ 個檔案/);
 expect(errors, errors.join('\n')).toEqual([]);
});
