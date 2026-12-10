// Pictures for slideshow frames. Photos come from the screen proxy, or from the original when a
// frame needs more pixels than the proxy has (4K video, full-screen playback); album spreads and
// wall art are rendered at the size asked for. A show holds only the slides near the playhead and
// owns what it holds, so a long show never keeps more than a few full-size pictures and nothing it
// draws can be closed by another view's cache.
import type {Photo, Project, Slide, Wall} from './model.ts';
import type {Source} from './render.ts';
import {image, ready} from './cache.svelte.ts';
import {blobKey, getBlob} from './db.ts';
import {closeImage, decodePhoto} from '../photo.ts';
import {hasOriginal, originalBlob, scaleTo} from './images.ts';
import {PROXY_EDGE} from './previews.ts';
import {fit} from './scale.ts';
import {geometry} from './units.ts';
import {renderPreview} from './export/exporter.ts';
import {builtinRoomImage, drawWall, roomInfo} from './wall.ts';

/** What drawing a frame needs to know about each slide. */
export interface Sources {
 /** The slide's picture now, if it is loaded. Drawn at once, never kept. */
 get(s: Slide): Source | undefined;
 /** Width over height, known before the picture loads, so layouts do not move. */
 aspect(s: Slide): number;
 /** The photo behind a photo slide, for wall labels. */
 photo(s: Slide): Photo | undefined;
}

interface Held { key: string; src: Source; edge: number }
const keyOf = (s: Slide) => s.t === 'photo' ? s.photo : s.t === 'spread' ? `${s.design}/${s.spread}` : s.t === 'wall' ? s.wall : '';
function release(src: Source) {
 if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) src.close();
 else if (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement) src.width = src.height = 0;
}

/** Decodes a photo file at no more than the given long edge. */
async function decodeAt(blob: Blob, p: Photo, edge: number): Promise<Source> {
 const {w, h} = fit(p.width, p.height, edge);
 if (typeof createImageBitmap === 'function' && w < p.width) {
  try {
   const bmp = await createImageBitmap(blob, {resizeWidth: w, resizeHeight: h, resizeQuality: 'high'});
   // A browser that resizes before turning the picture upright would swap the sides: decode in full.
   if (w === h || (bmp.width > bmp.height) === (w > h)) return bmp;
   bmp.close();
  } catch {/* not a format the browser decodes this way */}
 }
 const img = await decodePhoto(blob instanceof File ? blob : new File([blob], p.name, {type: blob.type || p.type}));
 if (Math.max(img.width, img.height) <= edge * 1.05) return img;
 const out = scaleTo(img, w, h);
 closeImage(img);
 return out;
}

/** Wall art rendered as one picture, room included. */
async function renderWallArt(project: Project, w: Wall, longEdge: number): Promise<HTMLCanvasElement> {
 const info = roomInfo(project, w);
 await ready('proxy', w.prints.flatMap(p => p.content ? [p.content.photo] : []));
 let room: Source | undefined;
 if (info.builtin) {
  room = builtinRoomImage(info.builtin, w.wallColor, () => undefined);
  for (let i = 0; i < 20 && !room; i++) {await new Promise(r => setTimeout(r, 50)); room = builtinRoomImage(info.builtin, w.wallColor, () => undefined);}
 } else {await ready('asset', [w.room]); room = image('asset', w.room) as Source | undefined;}
 const s = longEdge / Math.max(info.width, info.height);
 const c = document.createElement('canvas');
 c.width = Math.round(info.width * s); c.height = Math.round(info.height * s);
 const ctx = c.getContext('2d')!;
 ctx.imageSmoothingQuality = 'high';
 drawWall(ctx, {room, info, wall: w, image: id => image('proxy', id) as Source | undefined, sizeOf: id => {const p = project.photos.find(x => x.id === id); return p ? {w: p.width, h: p.height} : undefined;}}, s);
 return c;
}

export interface SlideImageOptions {
 /** Long edge each slide's picture is wanted at, in pixels. */
 edgeOf: (s: Slide) => number;
 /** Playback in the app: photos may come from the shared screen cache while their own copy loads. */
 live: boolean;
 /** Called when a picture finishes loading, so a paused view can redraw. */
 onLoad?: () => void;
}

/** The pictures a show is drawing with, loaded on demand and let go when no longer near. */
export class SlideImages implements Sources {
 private held = new Map<string, Held>();
 private loading = new Map<string, Promise<void>>();
 private failed = new Set<string>();
 private photos?: Photo[];
 private count = -1;
 private byId = new Map<string, Photo>();
 private active = 0;
 private waiting: (() => void)[] = [];
 private closed = false;
 private project: () => Project | null | undefined;
 private opts: SlideImageOptions;
 constructor(project: () => Project | null | undefined, opts: SlideImageOptions) {this.project = project; this.opts = opts;}

 /** Changes the size pictures are wanted at (full screen, a resized window). */
 set edgeOf(f: (s: Slide) => number) { this.opts.edgeOf = f; }

 photo(s: Slide): Photo | undefined {
  if (s.t !== 'photo') return undefined;
  const p = this.project();
  if (!p) return undefined;
  if (p.photos !== this.photos || p.photos.length !== this.count) {this.photos = p.photos; this.count = p.photos.length; this.byId = new Map(p.photos.map(x => [x.id, x]));}
  return this.byId.get(s.photo);
 }
 aspect(s: Slide): number {
  if (s.t === 'photo') {const p = this.photo(s); return p && p.width && p.height ? p.width / p.height : 1.5;}
  const h = this.held.get(s.id)?.src;
  if (h?.width && h.height) return h.width / h.height;
  const project = this.project();
  if (s.t === 'spread' && project) {
   const d = project.designs.find(x => x.id === s.design), sp = d?.spreads.find(x => x.id === s.spread) ?? (d?.cover?.id === s.spread ? d.cover : undefined);
   if (d && sp) {const g = geometry(d.spec, sp.kind); return g.w / g.h;}
  }
  if (s.t === 'wall' && project) {const w = project.walls.find(x => x.id === s.wall); if (w) {const i = roomInfo(project, w); return i.width / i.height;}}
  return 1.5;
 }
 /** Photos the screen proxy already covers are shared with the app's cache while playing live. */
 private shared(s: Slide): boolean {
  if (!this.opts.live || s.t !== 'photo') return false;
  const p = this.photo(s), edge = this.opts.edgeOf(s);
  return !p || edge <= PROXY_EDGE * 1.15 || Math.max(p.width, p.height) <= PROXY_EDGE * 1.15 || !hasOriginal(p);
 }
 get(s: Slide): Source | undefined {
  const h = this.held.get(s.id);
  if (h && h.key === keyOf(s)) return h.src;
  if (this.opts.live && s.t === 'photo') return image('proxy', s.photo) as Source | undefined;
  return undefined;
 }

 /** Loads the slides' pictures; resolves when each has loaded or failed. */
 want(slides: Slide[]): Promise<void> {
  return Promise.all(slides.map(s => this.load(s))).then(() => undefined);
 }
 /** Something else the frames draw with has loaded (a photo wall's room): redraw as for a picture. */
 refresh() { if (!this.closed) this.opts.onLoad?.(); }
 /** Lets go of every held picture but these slides'. */
 keep(slides: Slide[]) {
  const ids = new Set(slides.map(s => s.id));
  for (const [id, h] of this.held) if (!ids.has(id)) {this.held.delete(id); release(h.src);}
 }
 close() {
  this.closed = true;
  for (const h of this.held.values()) release(h.src);
  this.held.clear(); this.waiting.splice(0).forEach(go => go());
 }

 private load(s: Slide): Promise<void> {
  if (this.closed || s.t === 'title' || s.t === 'logo') return Promise.resolve();
  if (this.shared(s)) {image('proxy', (s as Extract<Slide, {t: 'photo'}>).photo); return Promise.resolve();}
  const key = keyOf(s), edge = Math.round(this.opts.edgeOf(s)), h = this.held.get(s.id);
  if (h && h.key === key && h.edge >= edge * .9) return Promise.resolve();
  const tag = `${s.id}|${key}|${edge}`;
  if (this.failed.has(tag)) return Promise.resolve();
  const busy = this.loading.get(tag);
  if (busy) return busy;
  const job = this.turn(() => this.fetch(s, edge)).then(src => {
   if (!src) {this.failed.add(tag); return;}
   if (this.closed) {release(src); return;}
   const old = this.held.get(s.id);
   if (old && old.key === key && old.edge >= edge) {release(src); return;}
   this.held.set(s.id, {key, src, edge});
   if (old) release(old.src);
   this.opts.onLoad?.();
  }).catch(() => {this.failed.add(tag);}).finally(() => this.loading.delete(tag));
  this.loading.set(tag, job);
  return job;
 }
 /** Two pictures decode at a time, so a full-size original never waits behind many others. */
 private async turn<T>(f: () => Promise<T>): Promise<T> {
  while (this.active >= 2 && !this.closed) await new Promise<void>(r => this.waiting.push(r));
  this.active++;
  try {return await f();} finally {this.active--; this.waiting.shift()?.();}
 }
 private async fetch(s: Slide, edge: number): Promise<Source | undefined> {
  const project = this.project();
  if (!project || this.closed) return undefined;
  if (s.t === 'photo') {
   const p = this.photo(s);
   if (!p) return undefined;
   const big = edge > PROXY_EDGE * 1.15 && Math.max(p.width, p.height) > PROXY_EDGE * 1.15;
   const orig = big && hasOriginal(p) ? await originalBlob(project, p).catch(() => undefined) : undefined;
   if (orig) {try {return await decodeAt(orig, p, edge);} catch {/* use the proxy */}}
   const proxy = await getBlob(blobKey(project.id, 'proxy', p.id));
   return proxy ? decodeAt(proxy, p, edge) : undefined;
  }
  if (s.t === 'spread') {
   const d = project.designs.find(x => x.id === s.design), sp = d?.spreads.find(x => x.id === s.spread) ?? (d?.cover?.id === s.spread ? d.cover : undefined);
   return d && sp ? renderPreview(project, d, sp, edge, edge > PROXY_EDGE * 1.15) : undefined;
  }
  if (s.t === 'wall') {
   const w = project.walls.find(x => x.id === s.wall);
   return w ? renderWallArt(project, w, edge) : undefined;
  }
  return undefined;
 }
}
