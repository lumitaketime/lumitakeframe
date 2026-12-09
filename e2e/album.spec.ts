// Album layouts: white space from tight to airy, and full bleed across the fold that leans to one side.
import {expect, test, type Page} from '@playwright/test';
import {makePhotos, newProject, skipTours, storedProjects, watchErrors} from './fixtures.ts';

test.beforeEach(async ({page}) => {await skipTours(page);});

type Rect = {x: number; y: number; w: number; h: number};
type Album = {spec: {pageW: number; pageH: number; bleed: number}; spreads: {id: string; kind: string; items: (Rect & {t: string})[]}[]};
const album = async (page: Page) => (await storedProjects(page))[0].designs.find(d => d.kind === 'album') as unknown as Album;

test('album white space goes from tight to airy, and full bleed across the fold leans left or right', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 // Landscape photos only, so a spread of one photo can take any of the wide layouts.
 const files = (await makePhotos(page, 15)).filter((_, i) => i % 3 !== 2);
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
 await chooser.setFiles(files);
 await expect(page.locator('.toast', {hasText: `已匯入 ${files.length} 張`})).toBeVisible({timeout: 60_000});
 await page.locator('.toast .icon-btn').click();

 // The wizard offers white space; airy is kept for next time.
 await page.locator('.choice', {hasText: '相簿'}).first().click();
 await page.getByRole('button', {name: '建立'}).click();
 await expect(page.locator('.wiz-num').first()).toBeVisible();
 const airy = page.locator('.wizard .space-ctl button', {hasText: '寬鬆'});
 await airy.click();
 await expect(airy).toHaveAttribute('aria-pressed', 'true');
 await page.getByTestId('wiz-run').click();
 await expect(page.locator('.planner canvas').first()).toBeVisible();
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});
 expect(await page.evaluate(() => JSON.parse(localStorage.getItem('album-wizard') ?? '{}').space)).toBe(.7);

 // A spread holding one photo, in the designer, with the airy layouts beside it.
 const one = page.locator('.spread-card:not(.single)', {has: page.locator('.card-head small', {hasText: /^1 張/})}).first();
 const id = await one.getAttribute('data-spread');
 await one.locator('.card-canvas').dblclick();
 await expect(page.locator('.spread-stage')).toBeVisible();
 await page.locator('.suggest .chip', {hasText: '極簡'}).click();
 const cards = page.getByTestId('suggestion');
 await expect(cards.filter({hasText: '滿版跨頁靠左'})).toHaveCount(1);
 await expect(cards.filter({hasText: '滿版跨頁靠右'})).toHaveCount(1);
 await expect.poll(async () => !!(await album(page))?.spreads.some(s => s.id === id)).toBe(true);
 const block = async () => {const a = await album(page); return {a, b: a.spreads.find(s => s.id === id)!.items.find(i => i.t === 'block')!};};

 // Leaning left: the photo starts in the bleed at the left and stops well past the fold, so the fold misses its middle.
 await cards.filter({hasText: '滿版跨頁靠左'}).click();
 await expect.poll(async () => (await block()).b.x).toBeLessThan(.01);
 {
  const {a, b} = await block(), fold = a.spec.bleed + a.spec.pageW;
  expect(b.x + b.w).toBeGreaterThan(fold + a.spec.pageW * .25);
  expect(b.x + b.w).toBeLessThan(fold + a.spec.pageW * .75);
  expect((fold - b.x) / b.w).toBeGreaterThan(.6);
 }
 await cards.filter({hasText: '滿版跨頁靠右'}).click();
 await expect.poll(async () => {const {a, b} = await block(); return b.x + b.w - (2 * a.spec.pageW + 2 * a.spec.bleed);}).toBeGreaterThan(-.01);

 // White space: the band across the fold shrinks when airy and grows when tight, on the spread itself.
 const band = cards.filter({hasText: /\d+\. 大橫幅跨頁$/});
 await page.locator('.suggest .space-ctl button', {hasText: '標準'}).click();
 await band.click();
 // The band floats in white space: it has a margin above, where the full bleed had none.
 await expect.poll(async () => (await block()).b.y).toBeGreaterThan(5);
 const w0 = (await block()).b.w;
 await page.locator('.suggest .space-ctl button', {hasText: '寬鬆'}).click();
 await expect.poll(async () => (await block()).b.w).toBeLessThan(w0 * .9);
 await page.locator('.suggest .space-ctl button', {hasText: '緊密'}).click();
 await expect.poll(async () => (await block()).b.w).toBeGreaterThan(w0 * 1.05);
 expect(errors, errors.join('\n')).toEqual([]);
});
