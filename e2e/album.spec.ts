// Album layouts: white space from tight to airy, and full bleed across the fold that leans to one side.
import {expect, test, type Page} from '@playwright/test';
import {importPhotos, makePhotos, newProject, skipTours, storedProjects, watchErrors} from './fixtures.ts';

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

test('a photo held a moment is picked up and swaps places; Shift keeps the proportions while resizing', async ({page}) => {
 const errors = watchErrors(page);
 await page.setViewportSize({width: 1440, height: 900});
 await newProject(page);
 await importPhotos(page, 12);
 await page.locator('.choice', {hasText: '相簿'}).first().click();
 await page.getByRole('button', {name: '建立'}).click();
 await page.getByTestId('wiz-run').click();
 await expect(page.locator('.planner canvas').first()).toBeVisible();
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});
 // A spread with at least two photos.
 await expect.poll(async () => (await album(page))?.spreads.length ?? 0).toBeGreaterThan(2);
 const before = await album(page);
 const n = before.spreads.findIndex(s => s.kind === 'spread' && s.items.filter(i => i.t === 'block').length >= 2);
 expect(n).toBeGreaterThanOrEqual(0);
 await page.locator('.planner canvas').nth(n).dblclick();
 await expect(page.locator('.spread-stage')).toBeVisible();
 const spread = before.spreads[n], blocks = spread.items.filter(i => i.t === 'block');
 const canvas = page.locator('.spread-stage canvas').first();
 const box = (await canvas.boundingBox())!;
 // Millimetres on the spread to pixels: the canvas is the spread with its bleed, top to bottom.
 const k = box.height / (before.spec.pageH + before.spec.bleed * 2);
 const centre = (r: Rect) => ({x: box.x + (r.x + r.w / 2) * k, y: box.y + (r.y + r.h / 2) * k});
 const a = centre(blocks[0]), b = centre(blocks[1]);
 // Held still, the photo lifts: its place is marked and its picture follows the pointer.
 await page.mouse.move(a.x, a.y);
 await page.mouse.down();
 await expect(page.getByTestId('lifted-from')).toBeVisible();
 await expect(page.locator('.drag-ghost img')).toBeVisible();
 await page.mouse.move(b.x, b.y, {steps: 8});
 const label = page.locator('.spread-stage .drop-label');
 await expect(label).toHaveText('交換位置');
 // The label is a small tag on the photo, not a block over the page.
 expect((await label.boundingBox())!.width).toBeLessThan(160);
 const json = (r: Album) => JSON.stringify(r.spreads[n].items);
 await page.mouse.up();
 await expect(page.getByTestId('lifted-from')).toHaveCount(0);
 await expect.poll(async () => json(await album(page))).not.toBe(json(before));
 // Free placement: a group's corner with Shift keeps its proportions; without, it does not.
 await page.getByRole('button', {name: '自由擺放'}).click();
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});
 await page.mouse.click(a.x, a.y);
 const handle = page.locator('.handles .handle.br').first();
 await expect(handle).toBeVisible();
 const sizes = async () => (await album(page)).spreads[n].items.filter(i => i.t === 'block').map(i => [i.w, i.h]);
 const s0 = await sizes();
 const hb = (await handle.boundingBox())!;
 await page.keyboard.down('Shift');
 await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
 await page.mouse.down();
 await page.mouse.move(hb.x - 40, hb.y + 10, {steps: 6});
 await page.mouse.up();
 await page.keyboard.up('Shift');
 await expect.poll(async () => JSON.stringify(await sizes())).not.toBe(JSON.stringify(s0));
 // The group that was resized kept its shape: its size changed, its proportions did not.
 const s1 = await sizes();
 const resized = s1.flatMap(([w, h], i) => w !== s0[i][0] || h !== s0[i][1] ? [i] : []);
 expect(resized.length).toBe(1);
 for (const i of resized) expect(s1[i][0] / s1[i][1]).toBeCloseTo(s0[i][0] / s0[i][1], 2);
 expect(errors, errors.join('\n')).toEqual([]);
});
