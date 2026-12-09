// Shared steps for the end-to-end tests. Photos are synthetic: gradients with a number, drawn in
// the browser and given an EXIF capture time and an XMP star rating, so the tests never need
// real photos.
import {expect, type Page} from '@playwright/test';

export interface FakeFile { name: string; mimeType: string; buffer: Buffer }

/** Made-up camera settings for the synthetic photos, so labels have something to show. */
const CAMERAS = [
 {make: 'FUJIFILM', model: 'X-T5', lens: 'XF33mmF1.4 R LM WR', focal: 33, f: [14, 10], t: [1, 250], iso: 160},
 {make: 'SONY', model: 'ILCE-7M4', lens: 'FE 24-70mm F2.8 GM II', focal: 50, f: [40, 10], t: [1, 125], iso: 400},
 {make: 'Canon', model: 'Canon EOS R6', lens: 'RF85mm F1.2 L USM', focal: 85, f: [18, 10], t: [1, 500], iso: 100},
] as const;
type Tag = [number, 'ascii', string] | [number, 'short' | 'long', number] | [number, 'rational', readonly [number, number]];
/** EXIF APP1 segment: camera, lens and exposure, DateTimeOriginal and, if given, an Orientation
 *  tag (6 = turn 90° clockwise). */
export function exifSegment(date: Date, orientation?: number, camera = 0): Buffer {
 const p = (n: number) => String(n).padStart(2, '0');
 const c = CAMERAS[camera % CAMERAS.length];
 const ifd0: Tag[] = [[0x010f, 'ascii', c.make], [0x0110, 'ascii', c.model], ...(orientation ? [[0x0112, 'short', orientation] as Tag] : [])];
 const exifTags: Tag[] = [[0x829a, 'rational', c.t], [0x829d, 'rational', c.f], [0x8827, 'short', c.iso],
  [0x9003, 'ascii', `${date.getFullYear()}:${p(date.getMonth() + 1)}:${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`],
  [0x920a, 'rational', [c.focal, 1]], [0xa434, 'ascii', c.lens]];
 const n0 = ifd0.length + 1, ifd0At = 8, exifAt = ifd0At + 2 + n0 * 12 + 4, dataAt = exifAt + 2 + exifTags.length * 12 + 4;
 const data: Buffer[] = [];
 let dataLen = 0;
 const tiff = Buffer.alloc(dataAt);
 tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(ifd0At, 4);
 const entry = (at: number, tag: Tag) => {
  const id = tag[0];
  let bytes: Buffer, code: number, count = 1;
  if (tag[1] === 'ascii') {bytes = Buffer.from(tag[2] + '\0', 'latin1'); code = 2; count = bytes.length;}
  else if (tag[1] === 'rational') {bytes = Buffer.alloc(8); bytes.writeUInt32LE(tag[2][0]); bytes.writeUInt32LE(tag[2][1], 4); code = 5;}
  else if (tag[1] === 'short') {bytes = Buffer.alloc(4); bytes.writeUInt16LE(tag[2]); code = 3;}
  else {bytes = Buffer.alloc(4); bytes.writeUInt32LE(tag[2]); code = 4;}
  tiff.writeUInt16LE(id, at); tiff.writeUInt16LE(code, at + 2); tiff.writeUInt32LE(count, at + 4);
  if (bytes.length <= 4) bytes.copy(tiff, at + 8);
  else {tiff.writeUInt32LE(dataAt + dataLen, at + 8); const padded = bytes.length % 2 ? Buffer.concat([bytes, Buffer.alloc(1)]) : bytes; data.push(padded); dataLen += padded.length;}
 };
 tiff.writeUInt16LE(n0, ifd0At);
 ifd0.forEach((tag, i) => entry(ifd0At + 2 + i * 12, tag));
 entry(ifd0At + 2 + ifd0.length * 12, [0x8769, 'long', exifAt]);
 tiff.writeUInt32LE(0, ifd0At + 2 + n0 * 12);
 tiff.writeUInt16LE(exifTags.length, exifAt);
 exifTags.forEach((tag, i) => entry(exifAt + 2 + i * 12, tag));
 tiff.writeUInt32LE(0, exifAt + 2 + exifTags.length * 12);
 const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, ...data]);
 const head = Buffer.alloc(4); head.writeUInt16BE(0xffe1, 0); head.writeUInt16BE(body.length + 2, 2);
 return Buffer.concat([head, body]);
}
/** XMP APP1 segment with a star rating. */
export function xmp(rating: number): Buffer {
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
  const buffer = Buffer.concat([jpeg.subarray(0, 2), exifSegment(at, rotated.includes(i) ? 6 : undefined, i), xmp([5, 3, 4, 2, 0, 4][i % 6]), jpeg.subarray(2)]);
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
