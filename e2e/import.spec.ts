// Importing makes a screen proxy and a thumbnail for every photo: in a worker where the browser
// allows (OffscreenCanvas), otherwise on the page. Both must honour EXIF orientation.
import {expect, test, type Page} from '@playwright/test';
import {makePhotos, newProject, skipTours, watchErrors} from './fixtures.ts';

interface Stored {name: string; width: number; height: number; proxy: number[]; thumb: number[]}
/** Each photo's recorded size and the decoded size of its proxy and thumbnail. */
const stored = (page: Page) => page.evaluate(() => new Promise<Stored[]>((resolve, reject) => {
 const r = indexedDB.open('lumitake-album');
 r.onerror = () => reject(r.error);
 r.onsuccess = () => {
  const db = r.result, g = db.transaction('projects').objectStore('projects').getAll();
  g.onsuccess = async () => {
   const project = g.result[0] as {id: string; photos: {id: string; name: string; width: number; height: number}[]};
   const blob = (kind: string, id: string) => new Promise<Blob>((ok, fail) => {
    const q = db.transaction('blobs').objectStore('blobs').get(`${project.id}/${kind}/${id}`);
    q.onsuccess = () => q.result ? ok(q.result) : fail(new Error(`no ${kind} for ${id}`)); q.onerror = () => fail(q.error);
   });
   const size = async (b: Blob) => {const bm = await createImageBitmap(b); const s = [bm.width, bm.height]; bm.close(); return s;};
   resolve(await Promise.all(project.photos.map(async p => ({name: p.name, width: p.width, height: p.height, proxy: await size(await blob('proxy', p.id)), thumb: await size(await blob('thumb', p.id))}))));
  };
 };
}));

for (const where of ['worker', 'page'] as const) {
 test(`imported photos get previews in the right orientation (${where})`, async ({page}) => {
  test.setTimeout(90_000);
  await skipTours(page);
  if (where === 'page') await page.addInitScript(() => {delete (window as {OffscreenCanvas?: unknown}).OffscreenCanvas;});
  const errors = watchErrors(page);
  const workers: string[] = [];
  page.on('worker', w => workers.push(w.url()));
  await newProject(page);
  // 1: landscape. 2: stored landscape, tagged to turn 90°. 3: portrait pixels.
  const files = await makePhotos(page, 3, [1]);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
  await chooser.setFiles(files);
  await expect(page.locator('.toast', {hasText: '已匯入 3 張'})).toBeVisible({timeout: 60_000});
  await expect.poll(async () => (await stored(page)).length).toBe(3);
  const byName = Object.fromEntries((await stored(page)).map(p => [p.name, p]));
  expect(byName['TEST_0001.jpg']).toMatchObject({width: 1500, height: 1000, proxy: [1500, 1000], thumb: [360, 240]});
  expect(byName['TEST_0002.jpg']).toMatchObject({width: 1000, height: 1500, proxy: [1000, 1500], thumb: [240, 360]});
  expect(byName['TEST_0003.jpg']).toMatchObject({width: 1000, height: 1500, proxy: [1000, 1500], thumb: [240, 360]});
  expect(workers.some(u => u.includes('preview.worker')), workers.join('\n')).toBe(where === 'worker');
  expect(errors, errors.join('\n')).toEqual([]);
 });
}
