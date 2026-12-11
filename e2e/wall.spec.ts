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

test('a photo wall puts the best photos into the frames of a rendered room', async ({page}) => {
 const errors = watchErrors(page);
 const rooms = page.waitForResponse(r => r.url().endsWith('/walls/rooms.json'));
 await newProject(page);
 await importPhotos(page, 9);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.show-editor')).toBeVisible();
 // It opens with the top-rated photos already hung, on the plain wall in daylight.
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 expect((await rooms).ok()).toBe(true);
 await expect(page.locator('.pw-scene.on')).toContainText('簡潔牆面');
 await expect.poll(async () => (await look(page, '.show-stage canvas')).spread, {timeout: 10_000}).toBeGreaterThan(80);
 const light = await look(page, '.show-stage canvas');
 expect(light.r).toBeGreaterThan(150);
 // Frames, mats, light and wall colour belong to the room now: only the room, motion and labels are chosen.
 await expect(page.getByRole('button', {name: '錯落成組'})).toHaveCount(0);
 await expect(page.getByRole('button', {name: '展覽聚光'})).toHaveCount(0);
 await page.getByRole('button', {name: '淡入淡出'}).click();
 await expect(page.getByText('換框速度')).toBeVisible();
 await expect.poll(async () => {
  const p = (await storedProjects(page))[0] as unknown as {shows: {style?: string; wall?: {motion: string}}[]};
  return p.shows[0];
 }).toMatchObject({style: 'wall', wall: {motion: 'fade'}});
 await expect.poll(async () => (await look(page, '.show-stage canvas')).spread).toBeGreaterThan(80);
 // Back to plain slides keeps the slides.
 const count = await page.locator('.slide-card').count();
 await page.getByRole('button', {name: '幻燈片', exact: true}).click();
 await expect(page.locator('.pw-scenes')).toHaveCount(0);
 await expect(page.locator('.slide-card')).toHaveCount(count);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('photo wall rooms: a home with sideboards, a gallery with labels, a museum', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 9);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 await expect.poll(async () => (await look(page, '.show-stage canvas')).spread, {timeout: 10_000}).toBeGreaterThan(80);
 type Stored = {photos: {shot?: {camera?: string; iso?: number}}[]; shows: {wall?: Record<string, unknown> & {label?: Record<string, boolean>}; slides: {caption?: string}[]}[]};
 const stored = async () => (await storedProjects(page))[0] as unknown as Stored;
 // The camera and exposure come in with the photos.
 await expect.poll(async () => (await stored()).photos.some(p => p.shot?.camera === 'Fujifilm X-T5' && p.shot.iso === 160)).toBe(true);
 // A home: no labels there.
 await page.locator('.pw-scene', {hasText: '居家畫廊'}).click();
 await expect(page.getByText('展覽說明牌')).toHaveCount(0);
 await expect.poll(async () => (await stored()).shows[0].wall).toMatchObject({scene: 'home'});
 // A gallery: labels on, and their lines can be chosen.
 await page.locator('.pw-scene', {hasText: '美術館'}).click();
 await expect(page.getByRole('checkbox', {name: '展覽說明牌'})).toBeChecked();
 await page.getByRole('button', {name: '拍攝參數'}).click();
 await expect(page.getByRole('button', {name: '拍攝參數'})).toHaveAttribute('aria-pressed', 'false');
 await expect.poll(async () => (await stored()).shows[0].wall).toMatchObject({scene: 'gallery', label: {on: true, exposure: false, camera: true}});
 // A slide's own label text.
 await page.locator('.slide-card:has(img)').first().click();
 await page.getByLabel('說明牌文字').fill('海邊的早晨');
 await page.getByLabel('說明牌文字').press('Enter');
 await expect.poll(async () => (await stored()).shows[0].slides.some(s => s.caption === '海邊的早晨')).toBe(true);
 // A museum: a dark red wall.
 const gallery = await look(page, '.show-stage canvas');
 await page.locator('.pw-scene', {hasText: '博物館'}).click();
 // Until its pictures load the stage shows a dark neutral wall, so wait for the red one.
 const red = async () => {const m = await look(page, '.show-stage canvas'); return m.g < gallery.g - 40 && m.r > m.g + 8;};
 await expect.poll(red, {timeout: 10_000}).toBe(true);
 const museum = await look(page, '.show-stage canvas');
 await expect.poll(async () => (await stored()).shows[0].wall).toMatchObject({scene: 'museum'});
 // Close up: the camera walks up to the frames, and back.
 await page.getByTestId('wall-close').click();
 await expect.poll(async () => (await stored()).shows[0].wall).toMatchObject({distance: 'close'});
 await expect.poll(async () => JSON.stringify(await look(page, '.show-stage canvas'))).not.toBe(JSON.stringify(museum));
 await page.getByRole('button', {name: '展覽距離'}).click();
 await expect.poll(async () => (await stored()).shows[0].wall).toMatchObject({distance: 'gallery'});
 expect(errors, errors.join('\n')).toEqual([]);
});

test('photo walls hang in a row or staggered, in each room\'s looks, and reshuffle', async ({page}) => {
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 9);
 await page.locator('.choice', {hasText: '相片牆'}).first().click();
 await expect(page.locator('.slide-card')).not.toHaveCount(0);
 type Wall = {scene?: string; look?: string; arrange?: string; seed?: number};
 const wall = async () => ((await storedProjects(page))[0] as unknown as {shows?: {wall?: Wall}[]} | undefined)?.shows?.[0]?.wall ?? {};
 // In a row, or staggered.
 await page.getByTestId('wall-arrange-line').click();
 await expect(page.getByTestId('wall-arrange-line')).toHaveClass(/on/);
 await expect.poll(wall).toMatchObject({arrange: 'line'});
 await page.getByTestId('wall-arrange-salon').click();
 await expect.poll(wall).toMatchObject({arrange: 'salon'});
 // Another set of walls and frames each time.
 await page.getByTestId('wall-shuffle').click();
 await expect.poll(async () => typeof (await wall()).seed).toBe('number');
 const first = (await wall()).seed;
 await page.getByTestId('wall-shuffle').click();
 await expect.poll(async () => (await wall()).seed).not.toBe(first);
 // The home's Japanese look, the gallery's warm white.
 await page.locator('.pw-scene', {hasText: '居家畫廊'}).click();
 await page.getByTestId('wall-look-japan').click();
 await expect.poll(wall).toMatchObject({scene: 'home', look: 'japan'});
 await expect.poll(async () => (await look(page, '.show-stage canvas')).spread, {timeout: 10_000}).toBeGreaterThan(60);
 await page.locator('.pw-scene', {hasText: '美術館'}).click();
 await expect.poll(async () => (await wall()).look).toBeUndefined();
 await page.getByTestId('wall-look-warm').click();
 await expect.poll(wall).toMatchObject({scene: 'gallery', look: 'warm'});
 // Museum walls in navy and green, as in the old European galleries.
 await page.locator('.pw-scene', {hasText: '博物館'}).click();
 await page.getByTestId('wall-look-blue').click();
 await expect.poll(wall).toMatchObject({scene: 'museum', look: 'blue'});
 await expect.poll(async () => {const m = await look(page, '.show-stage canvas'); return m.b > m.r + 6;}, {timeout: 10_000}).toBe(true);
 await page.getByTestId('wall-look-green').click();
 await expect.poll(async () => {const m = await look(page, '.show-stage canvas'); return m.g > m.r + 4 && m.g > m.b;}, {timeout: 10_000}).toBe(true);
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
