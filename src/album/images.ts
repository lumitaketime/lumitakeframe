// Photo import: reads rating, keywords and capture time, writes a screen proxy and a
// thumbnail to storage, and keeps originals linked (or copied) for print export.
// The metadata reader (exifr, with the app's HEIF fix in ../metadata.ts) loads on the first import.
import {closeImage, decodePhoto, type PhotoImage} from '../photo.ts';
import type {Photo, Project, Role, Shot} from './model.ts';
import {uid} from './model.ts';
import {blobKey, getBlob, putBlob} from './db.ts';
import {desktop, diskUrl, inApp} from './desktop.ts';
import {previewMaker, type PreviewMaker} from './previews.ts';
import {downscale, type Crop, type Source} from './scale.ts';
import {isPhotoFile} from './dropped.ts';

export {isPhotoFile};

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

export interface Meta { taken?: number; rating: number; keywords: string[]; profile?: string; label?: string; shot?: Shot }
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
  profile: desc && !/^s?RGB(\s|$)|sRGB/i.test(desc) ? desc : undefined, label: typeof raw.Label === 'string' ? raw.Label : undefined, shot: shotFrom(raw)};
}
/** A maker's name as people write it: "NIKON CORPORATION" becomes "Nikon". */
export function makerName(make: string): string {
 const m = make.replace(/\b(corporation|corp\.?|co\.?,?\s*ltd\.?|ltd\.?|imaging|camera|company|inc\.?|ag|gmbh)\b/gi, '').replace(/[,.\s]+$/, '').replace(/\s+/g, ' ').trim();
 return m.length > 3 && m === m.toUpperCase() ? m[0] + m.slice(1).toLowerCase() : m;
}
/** Camera, lens and exposure from a file's metadata. */
export function shotFrom(raw: Record<string, unknown>): Shot {
 const str = (v: unknown) => typeof v === 'string' ? v.replace(/\0/g, '').trim() : '';
 const num = (v: unknown) => {const n = Number(Array.isArray(v) ? v[0] : v); return Number.isFinite(n) && n > 0 ? n : undefined;};
 const make = makerName(str(raw.Make)), model = str(raw.Model);
 let camera = model || make;
 if (make && model) {
  if (model.toLowerCase().startsWith(make.toLowerCase())) camera = make + model.slice(make.length);
  else if (!model.toLowerCase().includes(make.toLowerCase().split(' ')[0])) camera = `${make} ${model}`;
 }
 const lens = str(raw.LensModel) || str(raw.Lens);
 const out: Shot = {};
 if (camera) out.camera = camera;
 if (lens && lens !== '----') out.lens = lens;
 const focal = num(raw.FocalLength), f = num(raw.FNumber), exposure = num(raw.ExposureTime), iso = num(raw.ISO ?? raw.ISOSpeedRatings ?? raw.PhotographicSensitivity);
 if (focal) out.focal = focal;
 if (f) out.f = f;
 if (exposure) out.exposure = exposure;
 if (iso) out.iso = iso;
 return out;
}
/** Reads camera, lens and exposure for photos imported before these were kept, from their linked
 *  originals; photos whose original is not reachable now are left for later. */
export async function readShots(project: Project, photos: Photo[], each: (p: Photo, shot: Shot) => void) {
 const {default: exifr} = await import('exifr');
 for (const p of photos) {
  if (p.shot || !hasOriginal(p)) continue;
  try {
   const blob = await originalBlob(project, p);
   if (!blob) continue;
   const raw = await exifr.parse(blob, {tiff: true, exif: true, xmp: false, iptc: false, icc: false, gps: false, interop: false, ifd1: false, mergeOutput: true}) as Record<string, unknown> | undefined;
   each(p, raw ? shotFrom(raw) : {});
  } catch {each(p, {});}
 }
}
/** Keywords written while culling set layout roles. */
export function roleFromKeywords(keywords: string[]): Role | undefined {
 const k = keywords.map(s => s.toLowerCase());
 if (k.some(s => s === 'panorama' || s === 'pano')) return 'panorama';
 if (k.some(s => s === 'main image' || s === 'main')) return 'main';
 if (k.some(s => s === 'cover photo' || s === 'cover')) return 'cover';
 return undefined;
}

const pageCanvas = (w: number, h: number) => Object.assign(document.createElement('canvas'), {width: w, height: h});
/** Downscales with repeated halving so large reductions stay sharp in every browser. */
export function scaleTo(src: Source, w: number, h: number, crop?: Crop, flip = false): HTMLCanvasElement {
 return downscale(pageCanvas, src, w, h, crop, flip);
}

export interface ImportProgress { done: number; total: number; skipped: string[]; failed: string[] }
/** Imports photos into a project; returns the new photos, in file-name order. Previews are made in
 *  workers where the browser allows, two photos at a time. */
export async function importPhotos(project: Project, files: File[], progress: (p: ImportProgress) => void, signal?: {cancel: boolean}): Promise<Photo[]> {
 const state: ImportProgress = {done: 0, total: files.length, skipped: [], failed: []};
 const known = new Set(project.photos.map(p => `${p.name}|${p.size}|${p.modified}`));
 const sorted = files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
 const results: (Photo | undefined)[] = [];
 const previews = previewMaker();
 let next = 0;
 const lane = async () => {
  while (next < sorted.length && !signal?.cancel) {
   const i = next++, file = sorted[i];
   if (!isPhotoFile(file) || known.has(`${file.name}|${file.size}|${file.lastModified}`)) state.skipped.push(file.name);
   else try {results[i] = await importOne(project, file, previews);} catch {state.failed.push(file.name);}
   state.done++; progress(state);
  }
 };
 try {await Promise.all(Array.from({length: previews.lanes}, lane));} finally {previews.close();}
 let order = project.photos.reduce((m, p) => Math.max(m, p.order), -1) + 1;
 const added = results.filter((p): p is Photo => !!p);
 for (const p of added) p.order = order++;
 return added;
}
async function importOne(project: Project, file: File, previews: PreviewMaker): Promise<Photo> {
 const [made, meta] = await Promise.all([previews.make(file), readMeta(file)]);
 const id = uid();
 await putBlob(blobKey(project.id, 'proxy', id), made.proxy);
 await putBlob(blobKey(project.id, 'thumb', id), made.thumb);
 if (project.storeOriginals) await putBlob(blobKey(project.id, 'orig', id), file);
 originals.set(id, file);
 const path = pathOf(file);
 return {id, name: file.name, ...(path ? {path} : {}), size: file.size, modified: file.lastModified, type: file.type || 'image/jpeg', width: made.width, height: made.height,
  taken: meta.taken, rating: meta.rating, favorite: false, role: roleFromKeywords(meta.keywords), tags: [], keywords: meta.keywords,
  stored: project.storeOriginals, order: 0, ...(meta.profile ? {profile: meta.profile} : {}), shot: meta.shot ?? {}};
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
export {closeImage};
