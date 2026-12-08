// Shared steps for the end-to-end tests. Photos are synthetic: gradients with a number, drawn in
// the browser and given an EXIF capture time and an XMP star rating, so the tests never need
// real photos.
import {expect, type Page} from '@playwright/test';

export interface FakeFile { name: string; mimeType: string; buffer: Buffer }

/** EXIF APP1 segment with DateTimeOriginal and, if given, an Orientation tag (6 = turn 90° clockwise). */
function exif(date: Date, orientation?: number): Buffer {
 const p = (n: number) => String(n).padStart(2, '0');
 const text = `${date.getFullYear()}:${p(date.getMonth() + 1)}:${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}\0`;
 const ifd0 = orientation ? 2 : 1, exifIfd = 8 + 2 + ifd0 * 12 + 4, dateAt = exifIfd + 18;
 const tiff = Buffer.alloc(dateAt + 20);
 tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
 // IFD0: Orientation (a SHORT held in the entry), then the pointer to the Exif IFD.
 tiff.writeUInt16LE(ifd0, 8);
 let at = 10;
 if (orientation) {tiff.writeUInt16LE(0x0112, at); tiff.writeUInt16LE(3, at + 2); tiff.writeUInt32LE(1, at + 4); tiff.writeUInt16LE(orientation, at + 8); at += 12;}
 tiff.writeUInt16LE(0x8769, at); tiff.writeUInt16LE(4, at + 2); tiff.writeUInt32LE(1, at + 4); tiff.writeUInt32LE(exifIfd, at + 8); tiff.writeUInt32LE(0, at + 12);
 // Exif IFD: DateTimeOriginal, 20 ASCII bytes.
 tiff.writeUInt16LE(1, exifIfd); tiff.writeUInt16LE(0x9003, exifIfd + 2); tiff.writeUInt16LE(2, exifIfd + 4); tiff.writeUInt32LE(20, exifIfd + 6); tiff.writeUInt32LE(dateAt, exifIfd + 10); tiff.writeUInt32LE(0, exifIfd + 14);
 tiff.write(text, dateAt, 'latin1');
 const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
 const head = Buffer.alloc(4); head.writeUInt16BE(0xffe1, 0); head.writeUInt16BE(body.length + 2, 2);
 return Buffer.concat([head, body]);
}
/** XMP APP1 segment with a star rating. */
function xmp(rating: number): Buffer {
 const packet = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="${rating}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
 const body = Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from(packet, 'utf8')]);
 const head = Buffer.alloc(4); head.writeUInt16BE(0xffe1, 0); head.writeUInt16BE(body.length + 2, 2);
 return Buffer.concat([head, body]);
}

/** Makes `n` synthetic JPEGs: mostly landscape, every third portrait, shot over an afternoon.
 *  Photos listed in `rotated` are stored landscape with EXIF Orientation 6, as cameras save
 *  portrait shots, so they show as portrait. `plain` leaves out the number, so the pixels do not
 *  depend on the machine's fonts (for screenshot comparisons). */
export async function makePhotos(page: Page, n: number, rotated: number[] = [], plain = false): Promise<FakeFile[]> {
 const jpegs: string[] = await page.evaluate(async ([count, plain]) => {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
   const port = i % 3 === 2, c = document.createElement('canvas');
   c.width = port ? 1000 : 1500; c.height = port ? 1500 : 1000;
   const ctx = c.getContext('2d')!, g = ctx.createLinearGradient(0, 0, 0, c.height), hue = (i * 37) % 360;
   g.addColorStop(0, `hsl(${hue} 45% 45%)`); g.addColorStop(1, `hsl(${hue} 45% 80%)`);
   ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
   ctx.strokeStyle = '#fff'; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(c.width / 2, c.height / 2, Math.min(c.width, c.height) / 4, 0, Math.PI * 2); ctx.stroke();
   if (plain) {ctx.fillStyle = `hsl(${(hue + 180) % 360} 50% 40%)`; ctx.fillRect(c.width * (.1 + (i % 4) * .2), c.height * .7, c.width * .15, c.height * .15);}
   else {ctx.fillStyle = '#fff'; ctx.font = 'bold 220px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), c.width / 2, c.height / 2);}
   out.push(c.toDataURL('image/jpeg', .85).split(',')[1]);
  }
  return out;
 }, [n, plain] as const);
 const start = new Date(2026, 9, 10, 13, 0, 0);
 return jpegs.map((b64, i) => {
  const jpeg = Buffer.from(b64, 'base64');
  // Three scenes, an hour apart; a minute or two between shots within a scene.
  const at = new Date(start.getTime() + Math.floor(i / Math.ceil(n / 3)) * 3_600_000 + i * 90_000);
  const buffer = Buffer.concat([jpeg.subarray(0, 2), exif(at, rotated.includes(i) ? 6 : undefined), xmp([5, 3, 4, 2, 0, 4][i % 6]), jpeg.subarray(2)]);
  return {name: `TEST_${String(i + 1).padStart(4, '0')}.jpg`, mimeType: 'image/jpeg', buffer};
 });
}

/** Fails the test on any uncaught error or console error from the app. */
export function watchErrors(page: Page): string[] {
 const errors: string[] = [];
 page.on('pageerror', e => errors.push(e.message));
 page.on('console', m => {if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());});
 return errors;
}

/** Skips the first-run tours so they do not cover the controls. */
export async function skipTours(page: Page) {
 await page.addInitScript(() => {try {localStorage.setItem('album-coach', JSON.stringify({start: 1, strip: 1, pool: 1, album: 1}));} catch {/* private mode */}});
}

export async function newProject(page: Page, name = 'E2E') {
 await page.goto('./album.html');
 await page.getByRole('button', {name: '＋ 新增專案'}).first().click();
 await page.locator('.new-project input').first().fill(name);
 await page.getByRole('button', {name: '建立並開啟'}).click();
 await expect(page.locator('.workspace')).toBeVisible();
}

export async function importPhotos(page: Page, n: number) {
 const files = await makePhotos(page, n);
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
 await chooser.setFiles(files);
 await expect(page.locator('.toast', {hasText: `已匯入 ${n} 張`})).toBeVisible({timeout: 60_000});
 await page.locator('.toast .icon-btn').click();
}

/** Reads the open project straight from IndexedDB (what a reload would see). */
export async function storedProjects(page: Page): Promise<{name: string; photos: unknown[]; designs: {kind: string; spreads: unknown[]}[]}[]> {
 return page.evaluate(() => new Promise((resolve, reject) => {
  const r = indexedDB.open('lumitake-album');
  r.onerror = () => reject(r.error);
  r.onsuccess = () => {const g = r.result.transaction('projects').objectStore('projects').getAll(); g.onsuccess = () => resolve(g.result); g.onerror = () => reject(g.error);};
 }));
}
