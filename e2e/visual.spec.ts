// Screenshot comparisons of what the app draws: album spreads, a page turn caught at fixed moments
// and an Instagram strip. The project is the same on every run: synthetic photos without text
// (fonts differ between machines), Math.random seeded and the clock set, so the wizard picks and
// lays out the same album. Text on screen is masked or outside the shots.
//
// Baselines are in e2e/visual.spec.ts-snapshots, made on Linux like CI. After an intended change to
// what is drawn, look at the new pictures, then:
//   pnpm build && pnpm exec playwright test e2e/visual.spec.ts --update-snapshots
import {expect, test, type Page} from '@playwright/test';
import {makePhotos, newProject, skipTours, watchErrors} from './fixtures.ts';

test.skip(process.platform !== 'linux', 'Baselines are made on Linux (CI); other systems draw slightly differently.');

const shot = {maxDiffPixelRatio: .005, animations: 'disabled'} as const;

async function fixedProject(page: Page) {
 await page.addInitScript(() => {
  // mulberry32: the same "random" choices on every run.
  let a = 0x2f6b1c3d;
  Math.random = () => {a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296;};
 });
 await page.clock.install({time: new Date('2026-10-10T12:00:00')});
 await skipTours(page);
 await newProject(page, 'Visual');
 const files = await makePhotos(page, 16, [4], true);
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
 await chooser.setFiles(files);
 await expect(page.locator('.toast', {hasText: '已匯入 16 張'})).toBeVisible();
 await page.locator('.toast .icon-btn').click();
}

test('album spreads and the page turn draw as before', async ({page}) => {
 const errors = watchErrors(page);
 await fixedProject(page);
 await page.locator('.choice', {hasText: '相簿'}).first().click();
 await page.getByRole('button', {name: '建立'}).click();
 await expect(page.locator('.wiz-num').first()).toBeVisible();
 await page.getByTestId('wiz-run').click();
 await expect(page.locator('.planner canvas')).toHaveCount(8);
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});
 await page.locator('.planner canvas').nth(1).dblclick();
 await expect(page.locator('.spread-stage')).toBeVisible();
 // Resolution badges are text; the guides stay.
 await page.getByRole('button', {name: '解析度'}).click();
 await page.mouse.move(0, 0);
 const masks = [page.locator('.single-note'), page.locator('.stage-hint')];
 await expect(page.locator('.spread-stage')).toHaveScreenshot('album-spread-2.png', {...shot, mask: masks});

 // The turn to the next spread, stopped at 200 and 400 ms.
 await page.clock.pauseAt(new Date('2026-10-11T12:00:00'));
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('.turn-layer:visible')).toHaveCount(1);
 await page.clock.runFor(200);
 await expect(page.locator('.stage-host')).toHaveScreenshot('album-turn-200ms.png', {...shot, mask: masks});
 await page.clock.runFor(200);
 await expect(page.locator('.stage-host')).toHaveScreenshot('album-turn-400ms.png', {...shot, mask: masks});
 await page.clock.runFor(3000);
 await expect(page.locator('.turn-layer:visible')).toHaveCount(0);
 await expect(page.locator('.spread-stage')).toHaveScreenshot('album-spread-3.png', {...shot, mask: masks});
 expect(errors, errors.join('\n')).toEqual([]);
});

test('an Instagram strip draws as before', async ({page}) => {
 const errors = watchErrors(page);
 await fixedProject(page);
 await page.locator('.choice', {hasText: 'IG 貼文'}).first().click();
 await page.getByRole('button', {name: '建立並自動選圖'}).click();
 await expect(page.getByTestId('strip')).toBeVisible();
 await page.locator('.toast .icon-btn').click({timeout: 3000}).catch(() => {});
 // The slides' own pixels, side by side: the strip is wider than the window and partly under
 // the side panel, so a screenshot of it would show whatever covers it.
 const strip = () => page.evaluate(() => {
  const slides = [...document.querySelectorAll<HTMLCanvasElement>('.strip-slide')];
  const out = document.createElement('canvas');
  out.width = slides.reduce((w, c) => w + c.width, 0); out.height = Math.max(...slides.map(c => c.height));
  const ctx = out.getContext('2d')!;
  let x = 0;
  for (const c of slides) {ctx.drawImage(c, x, 0); x += c.width;}
  return out.toDataURL('image/png');
 });
 let png = '';
 await expect.poll(async () => {const prev = png; png = await strip(); return png === prev && png.length > 1000;}, {intervals: [300]}).toBe(true);
 expect(Buffer.from(png.split(',')[1], 'base64')).toMatchSnapshot('ig-strip.png', {maxDiffPixelRatio: shot.maxDiffPixelRatio});
 expect(errors, errors.join('\n')).toEqual([]);
});
