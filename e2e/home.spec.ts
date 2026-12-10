// The home screen: start a project with its photos, drop photos on the window or on a project,
// and find, rename, duplicate and delete projects. Synthetic photos only.
import {expect, test, type Page} from '@playwright/test';
import {makePhotos, newProject, skipTours, storedProjects, watchErrors} from './fixtures.ts';

test.beforeEach(async ({page}) => {await skipTours(page);});

/** Drops two small JPEGs on an element, as the system does when files are dragged in. */
async function dropPhotos(page: Page, selector: string) {
 await page.evaluate(async sel => {
  const c = new OffscreenCanvas(60, 40);
  const g = c.getContext('2d')!;
  g.fillStyle = '#c63'; g.fillRect(0, 0, 60, 40);
  const blob = await c.convertToBlob({type: 'image/jpeg'});
  const dt = new DataTransfer();
  for (const name of ['DROP_1.jpg', 'DROP_2.jpg']) dt.items.add(new File([blob], name, {type: 'image/jpeg', lastModified: 1}));
  const el = document.querySelector(sel)!;
  el.dispatchEvent(new DragEvent('dragover', {dataTransfer: dt, bubbles: true, cancelable: true}));
  el.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
 }, selector);
}

test('a new project imports the photos chosen with it, then leads the home screen', async ({page}) => {
 const errors = watchErrors(page);
 await page.goto('./album.html');
 await expect(page.getByTestId('first-run')).toBeVisible();
 await page.getByRole('button', {name: '＋ 新增專案'}).first().click();
 const dialog = page.getByRole('dialog', {name: '新增專案'});
 await dialog.locator('input').first().fill('Beach 2026');
 const files = await makePhotos(page, 5, [], true);
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', {name: '選擇照片…'}).click()]);
 await chooser.setFiles(files);
 await expect(dialog).toContainText('5 張照片');
 await dialog.getByRole('button', {name: '建立並開啟'}).click();
 await expect(page.locator('.workspace')).toBeVisible();
 await expect(page.locator('.toast', {hasText: '已匯入 5 張'})).toBeVisible({timeout: 30_000});

 await page.getByRole('button', {name: '回到專案清單'}).click();
 const resume = page.locator('.resume');
 await expect(resume).toContainText('Beach 2026');
 await expect(resume).toContainText('5 張照片');
 await expect(resume.locator('.resume-cover img')).toHaveCount(4);
 await expect(page.getByTestId('first-run')).toHaveCount(0);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('photos dropped on the window start a project; dropped on a project, they join it', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page, 'Studio');
 await page.getByRole('button', {name: '回到專案清單'}).click();
 await expect(page.locator('.resume')).toContainText('還沒有照片');

 await dropPhotos(page, '.home-main');
 const dialog = page.getByRole('dialog', {name: '新增專案'});
 await expect(dialog).toContainText('2 張照片');
 await dialog.getByRole('button', {name: '取消'}).click();
 await expect(dialog).toHaveCount(0);

 await dropPhotos(page, '.resume');
 await expect(page.locator('.workspace')).toBeVisible();
 await expect(page.locator('.toast', {hasText: '已匯入 2 張'})).toBeVisible({timeout: 30_000});
 await expect.poll(async () => (await storedProjects(page))[0]?.photos.length).toBe(2);
 expect((await storedProjects(page))[0].name).toBe('Studio');
 expect(errors, errors.join('\n')).toEqual([]);
});

test('projects are found, renamed, duplicated and deleted from the home screen', async ({page}) => {
 const errors = watchErrors(page);
 for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']) {
  await newProject(page, name);
  await page.getByRole('button', {name: '回到專案清單'}).click();
 }
 // The latest leads; the rest are below it, and a search box appears once there are several.
 await expect(page.locator('.resume')).toContainText('Foxtrot');
 await expect(page.locator('.project-card')).toHaveCount(5);
 await page.getByRole('searchbox', {name: '搜尋專案'}).fill('ech');
 await expect(page.locator('.resume')).toHaveCount(0);
 await expect(page.locator('.project-card')).toHaveCount(1);

 const options = () => page.locator('.project-card').getByRole('button', {name: /專案選項/});
 await options().click();
 await page.getByRole('menuitem', {name: '重新命名'}).click();
 await page.locator('.project-card input.rename').fill('Echo 2026');
 await page.locator('.project-card input.rename').press('Enter');
 await expect(page.locator('.project-card')).toContainText('Echo 2026');

 await options().click();
 await page.getByRole('menuitem', {name: '複製一份'}).click();
 await expect(page.locator('.project-card')).toHaveCount(2);
 await expect(page.locator('.project-card', {hasText: 'Echo 2026 - 副本'})).toBeVisible();

 page.once('dialog', d => void d.accept());
 await page.locator('.project-card', {hasText: '副本'}).getByRole('button', {name: /專案選項/}).click();
 await page.getByRole('menuitem', {name: '刪除…'}).click();
 await expect(page.locator('.project-card')).toHaveCount(1);
 expect((await storedProjects(page)).map(p => p.name).sort()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo 2026', 'Foxtrot']);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('the appearance changes at once, on the whole screen and its title bar', async ({page}) => {
 await page.goto('./album.html');
 await page.getByRole('button', {name: '設定'}).first().click();
 const theme = () => page.evaluate(() => ({
  theme: document.documentElement.dataset.theme,
  bar: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
  // What the screen shows in the very frame after the click, before any fade could run.
  bg: getComputedStyle(document.documentElement).backgroundColor,
 }));
 await page.locator('.home-settings .seg button', {hasText: '深色'}).click();
 const dark = await theme();
 expect(dark.theme).toBe('dark');
 expect(dark.bar).toBe('#121316');
 await page.locator('.home-settings .seg button', {hasText: '淺色'}).click();
 const light = await theme();
 expect(light.theme).toBe('light');
 expect(light.bar).toBe('#f6f5f2');
 expect(light.bg).not.toBe(dark.bg);
 // Kept for the next visit.
 await page.reload();
 expect((await theme()).theme).toBe('light');
});
