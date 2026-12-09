// Photo wall slideshows and full-screen playback, with synthetic photos.
import {expect, test, type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {ALL_FORMATS, BufferSource, Input} from 'mediabunny';
import {importPhotos, newProject, skipTours, storedProjects, watchErrors} from './fixtures.ts';

test.beforeEach(async ({page}) => {await skipTours(page);});

/** Average colour and spread of brightness over the canvas, read in the page. */
const look = (page: Page, sel: string) => page.locator(sel).evaluate((c: HTMLCanvasElement) => {
 const g = c.getContext('2d')!, d = g.getImageData(0, 0, c.width, c.height).data;
 let r = 0, gr = 0, b = 0, n = 0, lo = 255, hi = 0;
 for (let i = 0; i < d.length; i += 4 * 97) {r += d[i]; gr += d[i + 1]; b += d[i + 2]; n++; const l = (d[i] + d[i + 1] + d[i + 2]) / 3; lo = Math.min(lo, l); hi = Math.max(hi, l);}
 return {r: r / n, g: gr / n, b: b / n, spread: hi - lo};
});
const seconds = (s: string) => {const [m, sec] = s.split('/')[0].trim().split(':').map(Number); return m * 60 + sec;};

test('a photo wall hangs the best photos in frames, with frame and wall choices', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 9);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.show-editor')).toBeVisible();
 // It opens with the top-rated photos already hung.
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 const swatches = page.locator('.pw-frame img');
 await expect(swatches).toHaveCount(15);
 expect(await swatches.evaluateAll((imgs: HTMLImageElement[]) => imgs.every(i => i.complete && i.naturalWidth > 0))).toBe(true);
 // A light wall with framed prints on it.
 await expect.poll(async () => (await look(page, '.show-stage canvas')).spread, {timeout: 10_000}).toBeGreaterThan(80);
 const light = await look(page, '.show-stage canvas');
 expect(light.r).toBeGreaterThan(150);
 // One frame for every print, then a dark wall, then the fade motion.
 await page.locator('.pw-frame', {hasText: '古典金框'}).click();
 await expect(page.locator('.pw-frame.on')).toHaveText('古典金框');
 await page.getByRole('button', {name: '炭灰'}).click();
 await expect.poll(async () => (await look(page, '.show-stage canvas')).r).toBeLessThan(light.r - 40);
 await page.getByRole('button', {name: '淡入淡出'}).click();
 await expect(page.getByText('換框速度')).toBeVisible();
 await expect.poll(async () => {
  const p = (await storedProjects(page))[0] as unknown as {shows: {style?: string; wall?: {motion: string; frames: string; color: string}}[]};
  return p.shows[0];
 }).toMatchObject({style: 'wall', wall: {motion: 'fade', frames: 'gold-classic', color: '#3b3c3e'}});
 // Back to plain slides keeps the slides.
 const count = await page.locator('.slide-card').count();
 await page.getByRole('button', {name: '幻燈片', exact: true}).click();
 await expect(page.locator('.pw-frames')).toHaveCount(0);
 await expect(page.locator('.slide-card')).toHaveCount(count);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('slideshows play full screen: Tab or the button, Space pauses, arrows step, Esc leaves', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 6);
 await page.locator('.choice', {hasText: '幻燈片'}).first().click();
 await page.getByRole('button', {name: /精選照片/}).click();
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 // Classic slides, from the button by the time.
 await page.getByRole('button', {name: '全螢幕播放'}).click();
 const player = page.getByTestId('show-full');
 await expect(player).toBeVisible();
 const time = player.locator('.time');
 await expect.poll(async () => seconds(await time.innerText()), {timeout: 8000}).toBeGreaterThan(0);
 expect((await look(page, '.show-full canvas')).spread).toBeGreaterThan(40);
 await page.keyboard.press('Space');
 const paused = await time.innerText();
 await page.waitForTimeout(1200);
 expect(await time.innerText()).toBe(paused);
 await page.keyboard.press('ArrowRight');
 await expect.poll(async () => seconds(await time.innerText())).toBeGreaterThanOrEqual(4);
 await page.keyboard.press('Escape');
 await expect(player).toHaveCount(0);
 // Tab opens it too, from the ⋯ menu's shortcut, and on a photo wall.
 await page.getByRole('button', {name: '相片牆'}).click();
 await page.locator('.show-stage').click();
 await page.keyboard.press('Tab');
 await expect(player).toBeVisible();
 await expect.poll(async () => (await look(page, '.show-full canvas')).r, {timeout: 8000}).toBeGreaterThan(120);
 await page.keyboard.press('Tab');
 await expect(player).toHaveCount(0);
 await page.getByRole('button', {name: '更多'}).click();
 await page.getByRole('menuitem', {name: /全螢幕播放/}).click();
 await expect(player).toBeVisible();
 await page.getByRole('button', {name: '離開 (Esc)'}).click();
 await expect(player).toHaveCount(0);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('a photo wall exports as an MP4', async ({page}) => {
 test.setTimeout(240_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 3);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 const [download] = await Promise.all([page.waitForEvent('download', {timeout: 200_000}), page.getByRole('button', {name: /輸出 MP4/}).click()]);
 const input = new Input({source: new BufferSource(readFileSync(await download.path())), formats: ALL_FORMATS});
 const video = await input.getPrimaryVideoTrack();
 expect([video?.displayWidth, video?.displayHeight]).toEqual([1920, 1080]);
 expect(await input.computeDuration()).toBeGreaterThan(2);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('a photo wall with more photos than the screen cache holds plays and exports', async ({page}) => {
 test.setTimeout(300_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 45);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 // Every photo once more, so the show uses more photos than the 40 screen proxies kept in memory.
 const thumbs = page.locator('.well-grid .thumb');
 await thumbs.first().click();
 await thumbs.last().scrollIntoViewIfNeeded();
 await thumbs.last().click({modifiers: ['Shift']});
 await page.getByRole('button', {name: '＋ 選取的 45 張'}).click();
 await expect(page.locator('.toast', {hasText: '已加入選取的 45 張照片'})).toBeVisible();
 await page.locator('.toast .icon-btn').click();
 const duration = page.getByRole('slider', {name: /每張秒數/});
 await duration.fill('1');
 await duration.dispatchEvent('change');
 // Scrub through the whole wall, then play a little.
 const scrub = page.locator('.transport input[type=range]');
 for (const at of [.1, .35, .6, .85, .99]) {
  await scrub.evaluate((el: HTMLInputElement, v) => {el.value = String(Number(el.max) * v); el.dispatchEvent(new Event('input', {bubbles: true}));}, at);
  await page.waitForTimeout(250);
 }
 await scrub.evaluate((el: HTMLInputElement) => {el.value = '0'; el.dispatchEvent(new Event('input', {bubbles: true}));});
 await page.getByRole('button', {name: '全螢幕播放'}).click();
 await page.waitForTimeout(1500);
 for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
 await page.waitForTimeout(800);
 await page.keyboard.press('Escape');
 await expect(page.getByTestId('show-full')).toHaveCount(0);
 expect(errors, errors.join('\n')).toEqual([]);
 await page.locator('select', {has: page.locator('option[value="1:1"]')}).first().selectOption('1:1');
 const [download] = await Promise.all([page.waitForEvent('download', {timeout: 280_000}), page.getByRole('button', {name: /輸出 MP4/}).click()]);
 const input = new Input({source: new BufferSource(readFileSync(await download.path())), formats: ALL_FORMATS});
 expect(await input.computeDuration()).toBeGreaterThan(60);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('slideshows export in 4K', async ({page}) => {
 test.setTimeout(240_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 3);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 const duration = page.getByRole('slider', {name: /每張秒數/});
 await duration.fill('1');
 await duration.dispatchEvent('change');
 await page.getByRole('button', {name: '4K', exact: true}).click();
 await expect(page.getByText('3840 × 2160')).toBeVisible();
 const [download] = await Promise.all([page.waitForEvent('download', {timeout: 200_000}), page.getByRole('button', {name: /輸出 MP4/}).click()]);
 const input = new Input({source: new BufferSource(readFileSync(await download.path())), formats: ALL_FORMATS});
 const video = await input.getPrimaryVideoTrack();
 expect([video?.displayWidth, video?.displayHeight]).toEqual([3840, 2160]);
 expect(errors, errors.join('\n')).toEqual([]);
});
