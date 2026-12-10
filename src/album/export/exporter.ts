// Print, split-page, web and PDF exports. Print files are rendered from originals at the
// spec's resolution; spreads too large for one canvas are encoded in strips by a worker.
import type {Design, Photo, Project, Rect, Spread, TextItem} from '../model.ts';
import {blockLayout, placePhoto} from '../layout.ts';
import {drawSpread, type DrawContext, type Source} from '../render.ts';
import {composed} from '../strip.ts';
import {geometry, pageMap} from '../units.ts';
import {closeImage, decodeOriginal, scaleTo} from '../images.ts';
import {image, ready} from '../cache.svelte.ts';
import {canvasBlob} from '../../photo.ts';
import {srgbProfile} from './icc.ts';
import {tagJpeg} from './jpeg.ts';
import {ZipWriter} from './zip.ts';
import {PdfWriter} from './pdf.ts';

export type ExportMode = 'print' | 'splits' | 'web' | 'pdf' | 'social';
export interface ExportOptions {
 mode: ExportMode; pages: number[]; quality: number; prefix: boolean; fileNames: boolean;
 webEdge: number; watermark: string; pdfPages: 'spread' | 'page'; pdfDpi: number; cover: boolean;
}
export interface Progress { done: number; total: number; label: string; fallbacks: string[] }
export interface Output { name: string; data: Uint8Array }

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '_').slice(0, 80) || 'album';
const pad = (n: number) => String(n).padStart(2, '0');

let nativeLimit: number | undefined;
/** Largest canvas area this browser can encode in one piece (checked once by drawing to a far corner). */
export function canvasFits(w: number, h: number): boolean {
 if (w * h <= 16_000_000) return true;
 if (nativeLimit !== undefined) return w * h <= nativeLimit;
 try {
  const c = document.createElement('canvas');
  c.width = 8000; c.height = 6000;
  const ctx = c.getContext('2d');
  if (!ctx) {nativeLimit = 16_000_000; return false;}
  ctx.fillStyle = '#ff0000'; ctx.fillRect(7999, 5999, 1, 1);
  const ok = ctx.getImageData(7999, 5999, 1, 1).data[0] === 255;
  c.width = c.height = 0;
  nativeLimit = ok ? 120_000_000 : 16_000_000;
 } catch {nativeLimit = 16_000_000;}
 return w * h <= nativeLimit;
}

async function fontsReady(spread: Spread, px: number) {
 if (!document.fonts?.load) return;
 const texts = spread.items.filter((i): i is TextItem => i.t === 'text');
 await Promise.all(texts.map(t => document.fonts.load(`${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${Math.round(px)}px ${t.font}`, t.text).catch(() => undefined)));
}

interface Prepared { sources: Map<string, Source>; fallbacks: string[]; release(): void }
/** Crops and scales every photo of a spread from its original to the exact output size. */
async function preparePhotos(project: Project, spread: Spread, scale: number, region: Rect | undefined, aspectOf: (id: string) => number, sizeOf: (id: string) => {w: number; h: number}): Promise<Prepared> {
 const sources = new Map<string, Source>(), fallbacks: string[] = [], canvases: HTMLCanvasElement[] = [];
 const byId = new Map(project.photos.map(p => [p.id, p]));
 const cells: {leafId: string; photo: Photo; clip: Rect; dest: Rect; flip: boolean}[] = [];
 for (const item of spread.items) {
  if (item.t !== 'block') continue;
  for (const c of blockLayout(item, aspectOf).cells) {
   const photo = byId.get(c.leaf.photo);
   if (!photo) continue;
   const size = sizeOf(photo.id), p = placePhoto(c, c.leaf, size.w, size.h, item.fill, item.align, item.valign);
   if (region && (p.clip.x > region.x + region.w || p.clip.x + p.clip.w < region.x)) continue;
   cells.push({leafId: c.leaf.id, photo, clip: p.clip, dest: p.dest, flip: c.leaf.flip});
  }
 }
 const groups = new Map<string, typeof cells>();
 for (const c of cells) groups.set(c.photo.id, [...(groups.get(c.photo.id) ?? []), c]);
 for (const [, list] of groups) {
  const photo = list[0].photo;
  const {image: img, original} = await decodeOriginal(project, photo);
  if (!original) fallbacks.push(photo.name);
  for (const c of list) {
   const W = img.width, H = img.height;
   let sx = (c.clip.x - c.dest.x) / c.dest.w * W, sw = c.clip.w / c.dest.w * W;
   const sy = (c.clip.y - c.dest.y) / c.dest.h * H, sh = c.clip.h / c.dest.h * H;
   if (c.flip) sx = W - sx - sw;
   const out = scaleTo(img, Math.max(1, Math.round(c.clip.w * scale)), Math.max(1, Math.round(c.clip.h * scale)), {x: sx, y: sy, w: sw, h: sh}, c.flip);
   canvases.push(out);
   sources.set(c.leafId, out);
  }
  closeImage(img);
 }
 return {sources, fallbacks, release: () => {for (const c of canvases) c.width = c.height = 0;}};
}

function context(project: Project, design: Design, spread: Spread, scale: number, originX: number, originY: number, prepared: Map<string, Source> | undefined, fileNames: boolean): DrawContext {
 const byId = new Map(project.photos.map(p => [p.id, p]));
 return {
  spec: design.spec, spread, scale, originX, originY,
  aspectOf: id => {const p = byId.get(id); return p ? p.width / p.height : 1.5;},
  sizeOf: id => {const p = byId.get(id); return p ? {w: p.width, h: p.height} : {w: 3, h: 2};},
  image: id => image('proxy', id) as Source | undefined,
  asset: id => image('asset', id) as Source | undefined,
  prepared: prepared ? id => prepared.get(id) : undefined,
  placeholders: false,
  label: fileNames ? id => byId.get(id)?.name : undefined,
 };
}

export async function encodeStrips(w: number, h: number, quality: number, dpi: number, paint: (ctx: CanvasRenderingContext2D, y: number, rows: number) => void): Promise<Uint8Array> {
 const worker = new Worker(new URL('./jpeg.worker.ts', import.meta.url), {type: 'module'});
 const send = (msg: unknown, transfer: Transferable[] = []) => new Promise<{t: string; parts?: Uint8Array[]; message?: string}>((resolve, reject) => {
  worker.onmessage = e => e.data.t === 'error' ? reject(new Error(e.data.message)) : resolve(e.data);
  worker.onerror = e => reject(new Error(e.message));
  worker.postMessage(msg, transfer);
 });
 try {
  await send({t: 'init', w, h, o: {quality: Math.round(quality * 100), dpi, icc: srgbProfile()}});
  const band = 256;
  const strip = document.createElement('canvas');
  strip.width = w; strip.height = band;
  const ctx = strip.getContext('2d', {willReadFrequently: true})!;
  for (let y = 0; y < h; y += band) {
   const rows = Math.min(band, h - y);
   ctx.setTransform(1, 0, 0, 1, 0, 0);
   ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, band);
   paint(ctx, y, rows);
   const data = ctx.getImageData(0, 0, w, rows).data;
   await send({t: 'rows', buf: data.buffer, rows}, [data.buffer]);
  }
  strip.width = strip.height = 0;
  const done = await send({t: 'end'});
  const parts = done.parts!;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0; for (const p of parts) {const b = new Uint8Array(p); out.set(b, o); o += b.length;}
  return out;
 } finally {worker.terminate();}
}

/** Renders one region of a spread to a JPEG file at the given resolution. */
async function renderJpeg(project: Project, design: Design, spread: Spread, region: Rect, dpi: number, quality: number, fromOriginals: boolean, fileNames: boolean, watermark = ''): Promise<{data: Uint8Array; width: number; height: number; fallbacks: string[]}> {
 const scale = dpi / 25.4;
 const width = Math.max(1, Math.round(region.w * scale)), height = Math.max(1, Math.round(region.h * scale));
 const k = width / region.w;
 const byId = new Map(project.photos.map(p => [p.id, p]));
 const aspectOf = (id: string) => {const p = byId.get(id); return p ? p.width / p.height : 1.5;};
 const sizeOf = (id: string) => {const p = byId.get(id); return p ? {w: p.width, h: p.height} : {w: 3, h: 2};};
 const assets = [spread.bg.asset, ...spread.items.map(i => i.t === 'decor' ? i.asset : undefined)].filter((x): x is string => !!x);
 await ready('asset', assets);
 await fontsReady(spread, 12 * k);
 let prepared: Prepared | undefined;
 if (fromOriginals) prepared = await preparePhotos(project, spread, k, region, aspectOf, sizeOf);
 else await ready('proxy', spread.items.flatMap(i => i.t === 'block' ? blockLayout(i, aspectOf).cells.map(c => c.leaf.photo) : []));
 const ctxFor = (originY: number, s = k) => context(project, design, spread, s, region.x, originY, prepared?.sources, fileNames);
 try {
  const stamp = (ctx: CanvasRenderingContext2D, yOffset: number) => {
   if (!watermark) return;
   const fs = Math.max(12, width * .018);
   ctx.save(); ctx.font = `500 ${fs}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
   ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = 'rgba(255,255,255,.72)';
   ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = fs * .3;
   ctx.fillText(watermark, width - fs, height - fs - yOffset); ctx.restore();
  };
  if (canvasFits(width, height)) {
   const c = document.createElement('canvas');
   c.width = width; c.height = height;
   const ctx = c.getContext('2d')!;
   ctx.imageSmoothingQuality = 'high';
   drawSpread(ctx, ctxFor(region.y));
   stamp(ctx, 0);
   const blob = await canvasBlob(c, 'image/jpeg', quality);
   c.width = c.height = 0;
   return {data: tagJpeg(new Uint8Array(await blob.arrayBuffer()), dpi, srgbProfile()), width, height, fallbacks: prepared?.fallbacks ?? []};
  }
  const data = await encodeStrips(width, height, quality, dpi, (ctx, y) => {
   ctx.imageSmoothingQuality = 'high';
   drawSpread(ctx, ctxFor(region.y + y / k));
   stamp(ctx, -y);
  });
  return {data, width, height, fallbacks: prepared?.fallbacks ?? []};
 } finally {prepared?.release();}
}

interface Job { spread: Spread; region: Rect; name: string; pages: number[] }
function jobs(design: Design, o: ExportOptions, base: string): Job[] {
 const map = pageMap(design), wanted = new Set(o.pages), out: Job[] = [];
 if (o.cover && design.cover && design.spec.cover) {
  const g = geometry(design.spec, 'cover');
  out.push({spread: design.cover, region: {x: 0, y: 0, w: g.w, h: g.h}, name: `${base}cover.jpg`, pages: []});
 }
 const split = o.mode === 'splits' || (o.mode === 'pdf' && o.pdfPages === 'page');
 // Instagram slides are numbered 01, 02… in carousel order.
 if (design.kind === 'social') {
  design.spreads.forEach((s, i) => {
   if (!wanted.has(map[i][0])) return;
   const g = geometry(design.spec, s.kind);
   // Photos that cross a seam are cut at the slide edge, so the slides join up when swiped.
   out.push({spread: composed(design, s), region: {x: 0, y: 0, w: g.w, h: g.h}, name: `${base}${pad(i + 1)}.jpg`, pages: map[i]});
  });
  return out;
 }
 design.spreads.forEach((s, i) => {
  const pages = map[i].filter(p => wanted.has(p));
  if (!pages.length) return;
  const g = geometry(design.spec, s.kind);
  if (split && s.kind === 'spread' && g.fold !== undefined) {
   const b = g.bleed;
   if (pages.includes(map[i][0])) out.push({spread: s, region: {x: 0, y: 0, w: g.fold + b, h: g.h}, name: `${base}p${pad(map[i][0])}.jpg`, pages: [map[i][0]]});
   if (pages.includes(map[i][1])) out.push({spread: s, region: {x: g.fold - b, y: 0, w: g.w - g.fold + b, h: g.h}, name: `${base}p${pad(map[i][1])}.jpg`, pages: [map[i][1]]});
  } else {
   out.push({spread: s, region: {x: 0, y: 0, w: g.w, h: g.h}, name: `${base}p${map[i].map(pad).join('-')}.jpg`, pages: map[i]});
  }
 });
 return out;
}

/** Runs an export and returns the files (or one PDF). */
export async function runExport(project: Project, design: Design, o: ExportOptions, progress: (p: Progress) => void, cancel: {cancel: boolean}): Promise<{files: Output[]; pdf?: Blob; fallbacks: string[]}> {
 const base = o.prefix ? safeName(`${project.name}_${design.name}`) + '_' : '';
 const list = jobs(design, o, base);
 const state: Progress = {done: 0, total: list.length, label: '', fallbacks: []};
 const files: Output[] = [];
 const pdf = o.mode === 'pdf' ? new PdfWriter(`${project.name} — ${design.name}`) : undefined;
 for (const job of list) {
  if (cancel.cancel) break;
  state.label = job.name; progress(state);
  if (o.mode === 'web') {
   const longest = Math.max(job.region.w, job.region.h);
   const dpi = o.webEdge / longest * 25.4;
   const r = await renderJpeg(project, design, job.spread, job.region, dpi, .85, false, false, o.watermark);
   files.push({name: job.name, data: r.data});
  } else if (o.mode === 'social') {
   // Exact pixel size (1080 px wide), rendered from the originals.
   const r = await renderJpeg(project, design, job.spread, job.region, design.spec.dpi, Math.min(.95, o.quality), true, false);
   for (const f of r.fallbacks) if (!state.fallbacks.includes(f)) state.fallbacks.push(f);
   files.push({name: job.name, data: r.data});
  } else if (pdf) {
   const r = await renderJpeg(project, design, job.spread, job.region, o.pdfDpi, .86, false, o.fileNames);
   pdf.addPage({jpeg: r.data, width: r.width, height: r.height, mmW: job.region.w, mmH: job.region.h});
  } else {
   const r = await renderJpeg(project, design, job.spread, job.region, design.spec.dpi, o.quality, true, o.fileNames);
   for (const f of r.fallbacks) if (!state.fallbacks.includes(f)) state.fallbacks.push(f);
   files.push({name: job.name, data: r.data});
  }
  state.done++; progress(state);
 }
 return {files, pdf: pdf && !cancel.cancel ? pdf.finish() : undefined, fallbacks: state.fallbacks};
}

/** Packs files into one or more ZIP archives. */
export function zipFiles(files: Output[], base: string): {name: string; blob: Blob}[] {
 const out: {name: string; blob: Blob}[] = [];
 let zip = new ZipWriter();
 for (const f of files) {
  if (zip.count && zip.full(f.data.length)) {out.push({name: '', blob: zip.finish()}); zip = new ZipWriter();}
  zip.add(f.name, f.data);
 }
 if (zip.count) out.push({name: '', blob: zip.finish()});
 return out.map((z, i) => ({name: `${safeName(base)}${out.length > 1 ? `_${i + 1}` : ''}.zip`, blob: z.blob}));
}

export {download, canPickFolder} from './files.ts';
export type DirectoryHandle = {getFileHandle(name: string, o: {create: boolean}): Promise<{createWritable(): Promise<{write(d: BlobPart): Promise<void>; close(): Promise<void>}>}>};
/** Asks for a folder to write into (Chrome and Edge). Call it from the click itself: browsers show
 *  the picker only straight after a user's action, not at the end of a long export. */
export async function pickFolder(): Promise<DirectoryHandle | undefined> {
 const pick = (window as unknown as {showDirectoryPicker: (o: object) => Promise<DirectoryHandle>}).showDirectoryPicker;
 try {return await pick({mode: 'readwrite'});} catch {return undefined;}
}
export async function writeFolder(dir: DirectoryHandle, files: Output[]) {
 for (const f of files) {
  const handle = await dir.getFileHandle(f.name, {create: true});
  const w = await handle.createWritable();
  await w.write(f.data as BlobPart); await w.close();
 }
}
/** Writes files straight into a folder the user picks. */
export async function saveToFolder(files: Output[]): Promise<boolean> {
 const dir = await pickFolder();
 if (!dir) return false;
 await writeFolder(dir, files);
 return true;
}

/** Renders a spread at a size for slides and previews, from proxies. */
/** A spread as one picture; from originals when it is larger than the screen proxies (4K video). */
export async function renderPreview(project: Project, design: Design, shown: Spread, longEdge: number, fromOriginals = false): Promise<HTMLCanvasElement> {
 const spread = composed(design, shown);
 const g = geometry(design.spec, spread.kind);
 const k = longEdge / Math.max(g.w, g.h);
 const byId = new Map(project.photos.map(p => [p.id, p]));
 const aspectOf = (id: string) => {const p = byId.get(id); return p ? p.width / p.height : 1.5;};
 const prepared = fromOriginals ? await preparePhotos(project, spread, k, undefined, aspectOf, id => {const p = byId.get(id); return p ? {w: p.width, h: p.height} : {w: 3, h: 2};}) : undefined;
 if (!prepared) await ready('proxy', spread.items.flatMap(i => i.t === 'block' ? blockLayout(i, aspectOf).cells.map(c => c.leaf.photo) : []));
 await ready('asset', [spread.bg.asset, ...spread.items.map(i => i.t === 'decor' ? i.asset : undefined)].filter((x): x is string => !!x));
 await fontsReady(spread, 12 * k);
 const c = document.createElement('canvas');
 c.width = Math.round(g.w * k); c.height = Math.round(g.h * k);
 const ctx = c.getContext('2d')!;
 ctx.imageSmoothingQuality = 'high';
 try {drawSpread(ctx, context(project, design, spread, k, 0, 0, prepared?.sources, false));} finally {prepared?.release();}
 return c;
}
