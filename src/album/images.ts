// Photo import: reads rating, keywords and capture time, writes a screen proxy and a
// thumbnail to storage, and keeps originals linked (or copied) for print export.
// The metadata reader (exifr, with the app's HEIF fix in ../metadata.ts) loads on the first import.
import {decodePhoto, canvasBlob, type PhotoImage} from '../photo.ts';
import type {Photo, Project, Role} from './model.ts';
import {uid} from './model.ts';
import {blobKey, getBlob, putBlob} from './db.ts';
import {desktop, diskUrl, inApp} from './desktop.ts';

export const PROXY_EDGE = 1600, THUMB_EDGE = 360;
const SUPPORTED = /\.(jpe?g|png|webp|hei[cf]|avif)$/i;
export const isPhotoFile = (f: File) => /^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(f.type) || SUPPORTED.test(f.name);

/** Originals available in this session, by photo id. */
const originals = new Map<string, Blob>();
/** Mac app: photos whose original is still where it was imported from. */
const onDisk = new Set<string>();
export function hasOriginal(p: Photo) { return p.stored || originals.has(p.id) || onDisk.has(p.id); }
export function sessionOriginals() { return originals; }
export function forgetOriginals() { originals.clear(); onDisk.clear(); }
/** Mac app: finds the originals still at their path (same size), so they need no relinking. */
export async function findOnDisk(project: Project): Promise<number> {
 const list = project.photos.filter(p => p.path && !p.stored);
 if (!desktop || !list.length) return 0;
 const found = await desktop.stat(list.map(p => p.path!));
 let n = 0;
 list.forEach((p, i) => {if (found[i]?.size === p.size) {onDisk.add(p.id); n++;}});
 return n;
}
/** The file's path on disk, when the Mac app knows it. */
const pathOf = (f: File) => desktop?.pathFor(f) || undefined;

export interface Meta { taken?: number; rating: number; keywords: string[]; profile?: string; label?: string }
export async function readMeta(file: Blob): Promise<Meta> {
 try {
  const {default: exifr} = await import('exifr'); await import('../metadata.ts');
  const raw = await exifr.parse(file, {tiff: true, exif: true, xmp: true, iptc: true, icc: true, gps: false, interop: false, ifd1: false, mergeOutput: true}) as Record<string, unknown> | undefined;
  return metaFrom(raw);
 } catch {return {rating: 0, keywords: []};}
}
export function metaFrom(raw: Record<string, unknown> | undefined): Meta {
 if (!raw) return {rating: 0, keywords: []};
 const list = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(list) : typeof v === 'string' ? v.split(/[;,]/).map(s => s.trim()).filter(Boolean) : [];
 const keywords = [...new Set([...list(raw.subject), ...list(raw.Keywords), ...list(raw.HierarchicalSubject).map(k => k.split('|').pop()!)])];
 const date = raw.DateTimeOriginal ?? raw.CreateDate ?? raw.DateCreated;
 const rating = Math.max(0, Math.min(5, Math.round(Number(raw.Rating) || 0)));
 const desc = typeof raw.ProfileDescription === 'string' ? raw.ProfileDescription.trim() : undefined;
 return {taken: date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : undefined, rating, keywords,
  profile: desc && !/^s?RGB(\s|$)|sRGB/i.test(desc) ? desc : undefined, label: typeof raw.Label === 'string' ? raw.Label : undefined};
}
/** Keywords written while culling set layout roles. */
export function roleFromKeywords(keywords: string[]): Role | undefined {
 const k = keywords.map(s => s.toLowerCase());
 if (k.some(s => s === 'panorama' || s === 'pano')) return 'panorama';
 if (k.some(s => s === 'main image' || s === 'main')) return 'main';
 if (k.some(s => s === 'cover photo' || s === 'cover')) return 'cover';
 return undefined;
}

/** Downscales with repeated halving so large reductions stay sharp in every browser. */
export function scaleTo(src: CanvasImageSource & {width: number; height: number}, w: number, h: number, crop?: {x: number; y: number; w: number; h: number}, flip = false): HTMLCanvasElement {
 const c = crop ?? {x: 0, y: 0, w: src.width, h: src.height};
 let source: CanvasImageSource = src, sx = c.x, sy = c.y, sw = c.w, sh = c.h;
 let temp: HTMLCanvasElement | undefined;
 while (sw / 2 > w * 1.05 && sh / 2 > h * 1.05) {
  const next = document.createElement('canvas');
  next.width = Math.max(1, Math.round(sw / 2)); next.height = Math.max(1, Math.round(sh / 2));
  const ctx = next.getContext('2d')!;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, next.width, next.height);
  if (temp) {temp.width = temp.height = 0;}
  temp = next; source = next; sx = 0; sy = 0; sw = next.width; sh = next.height;
 }
 const out = document.createElement('canvas');
 out.width = Math.max(1, Math.round(w)); out.height = Math.max(1, Math.round(h));
 const ctx = out.getContext('2d')!;
 ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
 if (flip) {ctx.translate(out.width, 0); ctx.scale(-1, 1);}
 ctx.drawImage(source, sx, sy, sw, sh, 0, 0, out.width, out.height);
 if (temp) {temp.width = temp.height = 0;}
 return out;
}
function close(img: PhotoImage) { if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) img.close(); }
const fit = (w: number, h: number, edge: number) => {const k = Math.min(1, edge / Math.max(w, h)); return {w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k))};};

export interface ImportProgress { done: number; total: number; skipped: string[]; failed: string[] }
/** Imports photos into a project; returns the new photos. */
export async function importPhotos(project: Project, files: File[], progress: (p: ImportProgress) => void, signal?: {cancel: boolean}): Promise<Photo[]> {
 const state: ImportProgress = {done: 0, total: files.length, skipped: [], failed: []};
 const known = new Set(project.photos.map(p => `${p.name}|${p.size}|${p.modified}`));
 const added: Photo[] = [];
 let order = project.photos.reduce((m, p) => Math.max(m, p.order), -1) + 1;
 for (const file of files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}))) {
  if (signal?.cancel) break;
  if (!isPhotoFile(file)) {state.skipped.push(file.name); state.done++; progress(state); continue;}
  if (known.has(`${file.name}|${file.size}|${file.lastModified}`)) {state.skipped.push(file.name); state.done++; progress(state); continue;}
  try {
   const [img, meta] = await Promise.all([decodePhoto(file), readMeta(file)]);
   const id = uid();
   const proxySize = fit(img.width, img.height, PROXY_EDGE), thumbSize = fit(img.width, img.height, THUMB_EDGE);
   const proxyCanvas = scaleTo(img, proxySize.w, proxySize.h);
   const thumbCanvas = scaleTo(proxyCanvas, thumbSize.w, thumbSize.h);
   const [proxy, thumb] = await Promise.all([canvasBlob(proxyCanvas, 'image/jpeg', .86), canvasBlob(thumbCanvas, 'image/jpeg', .8)]);
   proxyCanvas.width = proxyCanvas.height = thumbCanvas.width = thumbCanvas.height = 0;
   await putBlob(blobKey(project.id, 'proxy', id), proxy);
   await putBlob(blobKey(project.id, 'thumb', id), thumb);
   if (project.storeOriginals) await putBlob(blobKey(project.id, 'orig', id), file);
   originals.set(id, file);
   const path = pathOf(file);
   const photo: Photo = {id, name: file.name, ...(path ? {path} : {}), size: file.size, modified: file.lastModified, type: file.type || 'image/jpeg', width: img.width, height: img.height,
    taken: meta.taken, rating: meta.rating, favorite: false, role: roleFromKeywords(meta.keywords), tags: [], keywords: meta.keywords,
    stored: project.storeOriginals, order: order++, ...(meta.profile ? {profile: meta.profile} : {})};
   close(img);
   added.push(photo);
  } catch {state.failed.push(file.name);}
  state.done++; progress(state);
 }
 return added;
}

/** Links originals chosen again (after a reload or a move) by file name and size; returns new paths
 *  to record (Mac app). */
export function relink(project: Project, files: File[]): {matched: number; missing: Photo[]; paths: Map<string, string>} {
 const paths = new Map<string, string>();
 const byName = new Map<string, File[]>();
 for (const f of files) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
 let matched = 0;
 for (const p of project.photos) {
  if (p.stored) continue;
  const options = byName.get(p.name) ?? [];
  const exact = options.find(f => f.size === p.size) ?? (options.length === 1 ? options[0] : undefined);
  if (exact) {
   originals.set(p.id, exact); matched++;
   const path = pathOf(exact);
   if (path && path !== p.path) paths.set(p.id, path);
  }
 }
 return {matched, missing: project.photos.filter(p => !hasOriginal(p)), paths};
}

/** Copies every linked original into storage so the project no longer needs relinking. */
export async function storeAllOriginals(project: Project): Promise<number> {
 let n = 0;
 for (const p of project.photos) {
  if (p.stored) continue;
  const file = originals.get(p.id);
  if (!file) continue;
  await putBlob(blobKey(project.id, 'orig', p.id), file);
  p.stored = true; n++;
 }
 return n;
}

export async function originalBlob(project: Project, p: Photo): Promise<Blob | undefined> {
 const linked = originals.get(p.id) ?? (p.stored ? await getBlob(blobKey(project.id, 'orig', p.id)) : undefined);
 if (linked || !p.path || !inApp()) return linked;
 // The Mac app reads the original from where it was imported.
 try {
  const r = await fetch(diskUrl(p.path));
  return r.ok ? await r.blob() : undefined;
 } catch {return undefined;}
}
/** Decodes the full resolution original, falling back to the screen proxy. */
export async function decodeOriginal(project: Project, p: Photo): Promise<{image: PhotoImage; original: boolean}> {
 const blob = await originalBlob(project, p);
 if (blob) {
  try {return {image: await decodePhoto(blob instanceof File ? blob : new File([blob], p.name, {type: blob.type || p.type})), original: true};} catch {/* fall through to the proxy */}
 }
 const proxy = await getBlob(blobKey(project.id, 'proxy', p.id));
 if (!proxy) throw new Error('missing');
 return {image: await decodePhoto(new File([proxy], p.name + '.jpg', {type: 'image/jpeg'})), original: false};
}
export { close as closeImage };
