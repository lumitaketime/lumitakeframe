// Decoded image cache shared by every canvas, with reactive signals so views redraw
// when an image finishes loading.
import {blobKey, blobsWithPrefix, getBlob} from './db.ts';
import {decodePhoto} from '../photo.ts';

export const images = $state({tick: 0});
export const thumbUrls: Record<string, string> = $state({});
export const assetUrls: Record<string, string> = $state({});

let project = '';
const bitmaps = new Map<string, ImageBitmap | HTMLImageElement>();
/** Stored thumbnail files by photo id; Blobs from IndexedDB stay on disk until read. */
const thumbBlobs = new Map<string, Blob>();
const pending = new Map<string, Promise<unknown>>();
const LIMITS: Record<string, number> = {thumb: 700, proxy: 40, asset: 80};
let bump = 0;
function signal() {
 if (bump) return;
 bump = requestAnimationFrame(() => {bump = 0; images.tick++;});
}

export async function openCache(projectId: string) {
 // Still held for this project's exports since it was left: keep it as it is.
 if (project === projectId) return;
 closeCache();
 project = projectId;
 const thumbs = await blobsWithPrefix(projectId + '/thumb/');
 if (project !== projectId) return;
 for (const [key, blob] of thumbs) {const id = key.slice(key.lastIndexOf('/') + 1); thumbUrls[id] = URL.createObjectURL(blob); thumbBlobs.set(id, blob);}
 const assets = await blobsWithPrefix(projectId + '/asset/');
 if (project !== projectId) return;
 for (const [key, blob] of assets) assetUrls[key.slice(key.lastIndexOf('/') + 1)] = URL.createObjectURL(blob);
}
export function closeCache() {
 for (const v of bitmaps.values()) if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) v.close();
 bitmaps.clear(); pending.clear(); thumbBlobs.clear();
 for (const m of minis.values()) m.close();
 minis.clear(); miniQueue.length = 0; miniWanted.clear();
 for (const record of [thumbUrls, assetUrls]) for (const k of Object.keys(record)) {URL.revokeObjectURL(record[k]); delete record[k];}
 project = '';
}
/** The stored thumbnail file of a photo (about 360 px on the long edge). */
export function thumbBlob(id: string): Blob | undefined { return thumbBlobs.get(id); }
export function addThumb(id: string, blob: Blob) { thumbUrls[id] = URL.createObjectURL(blob); thumbBlobs.set(id, blob); }
export function addAsset(id: string, blob: Blob) { assetUrls[id] = URL.createObjectURL(blob); forget('asset', id); }
export function dropAsset(id: string) { if (assetUrls[id]) URL.revokeObjectURL(assetUrls[id]); delete assetUrls[id]; forget('asset', id); }
export function forget(kind: 'thumb' | 'proxy' | 'asset', id: string) {
 const key = kind + ':' + id, b = bitmaps.get(key);
 if (b && typeof ImageBitmap !== 'undefined' && b instanceof ImageBitmap) b.close();
 bitmaps.delete(key);
}

async function decode(blob: Blob, kind: string): Promise<ImageBitmap | HTMLImageElement> {
 if (kind === 'asset' && blob.type === 'image/svg+xml') {
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {img.src = url; await img.decode(); return img;} finally {setTimeout(() => URL.revokeObjectURL(url), 1000);}
 }
 if (typeof createImageBitmap === 'function') {
  try {return await createImageBitmap(blob);} catch {/* fall back to an image element */}
 }
 const img = await decodePhoto(new File([blob], 'image', {type: blob.type}));
 return img;
}
function evict(kind: string) {
 const limit = LIMITS[kind] ?? 50;
 const keys = [...bitmaps.keys()].filter(k => k.startsWith(kind + ':'));
 for (const k of keys.slice(0, Math.max(0, keys.length - limit))) {
  const b = bitmaps.get(k);
  if (b && typeof ImageBitmap !== 'undefined' && b instanceof ImageBitmap) b.close();
  bitmaps.delete(k);
 }
}
/** Returns a decoded image now if cached, and starts loading it otherwise. Proxies fall back to thumbnails. */
export function image(kind: 'thumb' | 'proxy' | 'asset', id: string): ImageBitmap | HTMLImageElement | undefined {
 const key = kind + ':' + id, hit = bitmaps.get(key);
 if (hit) {bitmaps.delete(key); bitmaps.set(key, hit); return hit;}
 if (!pending.has(key) && project) {
  const owner = project;
  const load = (async () => {
   const blob = await getBlob(blobKey(owner, kind, id));
   if (!blob || project !== owner) return;
   const img = await decode(blob, kind);
   if (project !== owner) return;
   bitmaps.set(key, img); evict(kind); signal();
  })().catch(() => undefined).finally(() => pending.delete(key));
  pending.set(key, load);
 }
 if (kind === 'proxy') return image('thumb', id);
 return undefined;
}
/** Whether a decoded image is in the cache now, so a view can tell a finished drawing from one
 *  that still waits for pictures (a proxy standing in with its thumbnail counts as waiting). */
export function cached(kind: 'thumb' | 'proxy' | 'asset', id: string): boolean { return bitmaps.has(kind + ':' + id); }
/** Waits until the listed images are decoded (used before exports and video frames). */
export async function ready(kind: 'thumb' | 'proxy' | 'asset', ids: string[]) {
 for (const id of ids) {
  image(kind, id);
  await pending.get(kind + ':' + id);
 }
}
export function currentProject() { return project; }

// Small bitmaps for the photo pool, so thousands of photos draw quickly when zoomed out.
export const MINI_EDGE = 120;
const minis = new Map<string, ImageBitmap>();
const miniQueue: [string, number][] = [];
const miniWanted = new Set<string>();
let miniActive = 0;
const miniLimit = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 1800 : 5000;
/** Returns the small bitmap of a photo now if decoded, and queues it otherwise; the latest requests decode first. */
export function mini(id: string, aspect: number): ImageBitmap | undefined {
 const hit = minis.get(id);
 if (hit) return hit;
 if (!miniWanted.has(id) && thumbBlobs.has(id)) {miniWanted.add(id); miniQueue.push([id, aspect]); pumpMinis();}
 return undefined;
}
function pumpMinis() {
 while (miniActive < 4 && miniQueue.length) {
  const [id, aspect] = miniQueue.pop()!;
  const blob = thumbBlobs.get(id), owner = project;
  if (!blob || typeof createImageBitmap !== 'function') {miniWanted.delete(id); continue;}
  miniActive++;
  const size = aspect >= 1 ? {resizeWidth: MINI_EDGE} : {resizeHeight: MINI_EDGE};
  createImageBitmap(blob, {...size, resizeQuality: 'medium'}).then(bmp => {
   if (project !== owner) {bmp.close(); return;}
   minis.set(id, bmp);
   if (minis.size > miniLimit()) for (const [k, b] of minis) {if (minis.size <= miniLimit() * .9) break; b.close(); minis.delete(k); miniWanted.delete(k);}
   signal();
  }).catch(() => {miniWanted.delete(id);}).finally(() => {miniActive--; pumpMinis();});
 }
}
/** Drops queued small bitmaps that are no longer wanted, such as photos scrolled out of view. */
export function trimMiniQueue(keep: (id: string) => boolean) {
 for (let i = miniQueue.length - 1; i >= 0; i--) if (!keep(miniQueue[i][0])) {miniWanted.delete(miniQueue[i][0]); miniQueue.splice(i, 1);}
}
