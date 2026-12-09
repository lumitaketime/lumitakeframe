// Photo wall slideshows: framed prints hung on a clean painted wall under gallery lights. The wall
// slides past slowly, or stays still while the prints are swapped one at a time with a fade.
// Shared by the slideshow preview, full-screen playback, the preview window and the video export.
import type {PhotoWall, Show} from './model.ts';
import {photoWall} from './model.ts';
import {frameById, frameParts, framesOf, hashOf, luminance, matOf, pickFrame, plasterTile, renderPrint, type FramedPrint} from './frames.ts';
import type {Timeline} from './beats.ts';
import type {Source} from './render.ts';
import type {Sources} from './slideimages.ts';

/** What the layout needs to know about a slide. */
export interface WallSlide { id: string; text: boolean; aspect: number }
/** A print or a line of lettering on the wall: the picture's rectangle, and the frame's extent e
 *  round it on every side. */
export interface Hung { slide: number; text: boolean; x: number; y: number; w: number; h: number; frame: string; k: number; e: number }
export interface Hanging { items: Hung[]; width: number; unit: number }

/** The long side of a full-size picture on a W × H screen. */
export const unitOf = (W: number, H: number) => Math.min(H * .52, W * .55);
const jitter = (id: string, salt: string) => (hashOf(id + salt) % 1000) / 1000 - .5;

function extent(frame: string, pw: PhotoWall, unit: number, k: number) {
 const def = frameById(frame);
 return frameParts(def, matOf(def, pw.mat), unit, k).e;
}
/** Picture size for an aspect ratio with the given long side; panoramas get a little more width. */
function sizeFor(aspect: number, long: number): {w: number; h: number} {
 if (aspect >= 1) {const w = long * Math.min(1.6, Math.max(1, aspect / 1.5)); return {w, h: w / aspect};}
 return {w: long * aspect, h: long};
}

/** Hangs the slides in a row along the wall, centred on eye level: mostly single prints, with
 *  now and then two landscape prints one above the other, as on a gallery wall. */
export function hangStrip(slides: WallSlide[], W: number, H: number, pw: PhotoWall): Hanging {
 const unit = unitOf(W, H), gap = unit * .24, eye = H * .48, list = framesOf(pw.frames);
 const items: Hung[] = [];
 let x = 0, prev = '', stacked = false;
 for (let i = 0; i < slides.length; i++) {
  const s = slides[i], n = slides[i + 1];
  if (s.text) {
   const w = unit * 1.05, h = unit * .5;
   items.push({slide: i, text: true, x, y: eye - h / 2, w, h, frame: '', k: 1, e: 0});
   x += w + gap; stacked = false;
   continue;
  }
  const pair = !!n && !n.text && !stacked && s.aspect >= 1.15 && s.aspect <= 1.9 && n.aspect >= 1.15 && n.aspect <= 1.9 && hashOf(s.id) % 3 === 0;
  if (pair) {
   const k = .6, f1 = pickFrame(list, s.id, prev), f2 = pickFrame(list, n.id, f1);
   const a = sizeFor(s.aspect, unit * k), b = sizeFor(n.aspect, unit * k);
   const e1 = extent(f1, pw, unit, k), e2 = extent(f2, pw, unit, k);
   const colW = Math.max(a.w + e1 * 2, b.w + e2 * 2), between = unit * .13;
   const total = a.h + e1 * 2 + between + b.h + e2 * 2;
   const top = eye - total / 2;
   items.push({slide: i, text: false, x: x + (colW - a.w) / 2, y: top + e1, w: a.w, h: a.h, frame: f1, k, e: e1});
   items.push({slide: i + 1, text: false, x: x + (colW - b.w) / 2, y: top + e1 * 2 + a.h + between + e2, w: b.w, h: b.h, frame: f2, k, e: e2});
   x += colW + gap; prev = f2; stacked = true; i++;
   continue;
  }
  const k = 1 - (hashOf(s.id + 'k') % 3) * .06, frame = pickFrame(list, s.id, prev);
  const {w, h} = sizeFor(s.aspect, unit * k), e = extent(frame, pw, unit, k);
  items.push({slide: i, text: false, x: x + e, y: eye - h / 2 + jitter(s.id, 'y') * unit * .06, w, h, frame, k, e});
  x += w + e * 2 + gap; prev = frame; stacked = false;
 }
 return {items, width: Math.max(0, x - gap), unit};
}

/** Where the wall has slid to at time t: from a little before the first print to a little after
 *  the last one, at an even pace over the whole show. */
export function wallOffset(width: number, W: number, t: number, total: number): number {
 const x0 = -W * .3, x1 = Math.max(x0 + W * .3, width - W * .7);
 const u = total > 0 ? Math.min(1, Math.max(0, t / total)) : 0;
 return x0 + (x1 - x0) * u;
}

/** Places on the wall where prints are swapped, for the fade motion. */
export interface Slot { cx: number; cy: number; bw: number; bh: number }
export function slotsFor(W: number, H: number): Slot[] {
 const r = W / H;
 if (r >= 1.5) return [{cx: W * .2, cy: H * .49, bw: W * .25, bh: H * .58}, {cx: W * .5, cy: H * .47, bw: W * .28, bh: H * .68}, {cx: W * .8, cy: H * .49, bw: W * .25, bh: H * .58}];
 if (r >= 1.2) return [{cx: W * .19, cy: H * .49, bw: W * .29, bh: H * .52}, {cx: W * .5, cy: H * .47, bw: W * .3, bh: H * .62}, {cx: W * .81, cy: H * .49, bw: W * .29, bh: H * .52}];
 if (r > .8) return [{cx: W * .29, cy: H * .3, bw: W * .4, bh: H * .38}, {cx: W * .71, cy: H * .3, bw: W * .4, bh: H * .38}, {cx: W * .29, cy: H * .71, bw: W * .4, bh: H * .38}, {cx: W * .71, cy: H * .71, bw: W * .4, bh: H * .38}];
 return [{cx: W * .5, cy: H * .29, bw: W * .8, bh: H * .36}, {cx: W * .5, cy: H * .71, bw: W * .8, bh: H * .36}];
}
/** For each slot: the slide showing now, the one it replaced, and how far the swap has gone (0–1).
 *  Slide i hangs in slot i mod K from its start time. */
export function fadeState(n: number, K: number, starts: number[], t: number, fade: number): {cur: number; prev: number; a: number}[] {
 const out = [];
 for (let j = 0; j < K; j++) {
  let cur = -1;
  for (let i = j; i < n; i += K) {if ((starts[i] ?? Infinity) <= t + 1e-9) cur = i; else break;}
  const a = cur < 0 ? 0 : fade > 0 ? Math.min(1, Math.max(0, (t - starts[cur]) / fade)) : 1;
  out.push({cur, prev: cur >= K ? cur - K : -1, a});
 }
 return out;
}
/** The old print fades out, then the new one fades in, with a moment of bare wall between. */
export const swapAlpha = (a: number) => ({old: Math.max(0, Math.min(1, 1 - a * 1.6)), new: Math.max(0, Math.min(1, (a - .375) * 1.6))});
/** The largest picture of an aspect ratio whose frame fits in a slot. */
export function fitSlot(slot: Slot, aspect: number, e: number): {w: number; h: number} {
 const w = Math.max(10, Math.min(slot.bw - e * 2, (slot.bh - e * 2) * aspect));
 return {w, h: w / aspect};
}

// Drawing.
type Ctx = CanvasRenderingContext2D;
/** Canvas pixels per wall unit, in quarter steps so cached prints are reused. */
function densityOf(ctx: Ctx): number {
 const m = ctx.getTransform(), d = Math.hypot(m.a, m.b) || 1;
 return Math.min(2.5, Math.max(.25, Math.ceil(d * 4 - 1e-6) / 4));
}
const prints = new Map<string, FramedPrint>();
const ids = new WeakMap<object, number>();
let nextId = 1;
type PrintSpec = {w: number; h: number; frame: string; k: number};
function printKey(src: Source | undefined, it: PrintSpec, pw: PhotoWall, unit: number, px: number): string {
 const sid = src ? (ids.get(src) ?? (ids.set(src, nextId++), ids.get(src)!)) : 0;
 return `${sid}|${it.frame}|${pw.mat}|${it.w.toFixed(1)}x${it.h.toFixed(1)}|${it.k}|${unit.toFixed(1)}|${px}`;
}
function printFor(src: Source | undefined, it: PrintSpec, pw: PhotoWall, unit: number, px: number): FramedPrint {
 const key = printKey(src, it, pw, unit, px);
 const hit = prints.get(key);
 if (hit) {prints.delete(key); prints.set(key, hit); return hit;}
 const def = frameById(it.frame);
 const made = renderPrint(src, it.w, it.h, def, matOf(def, pw.mat), unit, it.k, px);
 prints.set(key, made);
 while (prints.size > 18) {
  const [old, p] = prints.entries().next().value!;
  prints.delete(old); p.canvas.width = p.canvas.height = 0;
 }
 return made;
}
function placePrint(ctx: Ctx, p: FramedPrint, x: number, y: number, e: number, alpha: number) {
 if (alpha <= 0) return;
 ctx.globalAlpha = alpha;
 ctx.drawImage(p.canvas, x - e - p.pad, y - e - p.pad, p.ow + p.pad * 2, p.oh + p.pad * 2);
 ctx.globalAlpha = 1;
}
/** The painted wall, lit a little more at the top and falling off to the corners; for the fade
 *  motion the spotlights, which stay put, are part of it. Made once per size and kept. */
const walls = new Map<string, HTMLCanvasElement>();
function wallCanvas(W: number, H: number, color: string, px: number, spots: Slot[], strength: number): HTMLCanvasElement {
 const key = `${color}|${W}x${H}|${px}|${spots.map(s => `${s.cx},${s.cy},${s.bw},${s.bh}`).join(';')}`;
 const hit = walls.get(key);
 if (hit) return hit;
 const c = document.createElement('canvas');
 c.width = Math.round(W * px); c.height = Math.round(H * px);
 const g = c.getContext('2d')!;
 g.scale(px, px);
 g.fillStyle = color; g.fillRect(0, 0, W, H);
 const pat = g.createPattern(plasterTile(color), 'repeat');
 if (pat) {pat.setTransform(new DOMMatrix().scale(1 / px)); g.fillStyle = pat; g.fillRect(0, 0, W, H);}
 const top = g.createLinearGradient(0, 0, 0, H);
 top.addColorStop(0, 'rgba(255,255,255,.07)'); top.addColorStop(.42, 'rgba(255,255,255,0)'); top.addColorStop(1, 'rgba(0,0,0,.13)');
 g.fillStyle = top; g.fillRect(0, 0, W, H);
 const v = g.createRadialGradient(W / 2, H * .45, Math.min(W, H) * .35, W / 2, H * .45, Math.hypot(W, H) * .6);
 v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.16)');
 g.fillStyle = v; g.fillRect(0, 0, W, H);
 for (const s of spots) spotlight(g, s.cx, s.cy - s.bh * .42, s.bw * .9, s.bh * .84, strength);
 walls.set(key, c);
 while (walls.size > 3) {const [k, old] = walls.entries().next().value!; walls.delete(k); old.width = old.height = 0;}
 return c;
}
/** A pool of warm light from a ceiling spot above a print. */
function spotlight(ctx: Ctx, cx: number, top: number, w: number, h: number, strength: number) {
 const R = Math.max(w, h) * .95, cy = top + h * .32;
 ctx.save();
 ctx.translate(cx, cy); ctx.scale(1, 1.18);
 const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
 g.addColorStop(0, `rgba(255,246,228,${strength})`); g.addColorStop(.55, `rgba(255,246,228,${strength * .42})`); g.addColorStop(1, 'rgba(255,246,228,0)');
 ctx.fillStyle = g; ctx.fillRect(-R, -R, R * 2, R * 2);
 ctx.restore();
}
/** Spotlights that travel with the prints are soft, so they are drawn small and scaled up. */
const LIGHT_SCALE = 8;
let lightLayer: HTMLCanvasElement | undefined;
function travellingLights(ctx: Ctx, W: number, H: number, spots: {cx: number; top: number; w: number; h: number}[], strength: number) {
 if (!spots.length) return;
 const lw = Math.ceil(W / LIGHT_SCALE), lh = Math.ceil(H / LIGHT_SCALE);
 lightLayer ??= document.createElement('canvas');
 if (lightLayer.width !== lw || lightLayer.height !== lh) {lightLayer.width = lw; lightLayer.height = lh;}
 const g = lightLayer.getContext('2d')!;
 g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, lw, lh);
 g.scale(1 / LIGHT_SCALE, 1 / LIGHT_SCALE);
 for (const s of spots) spotlight(g, s.cx, s.top, s.w, s.h, strength);
 ctx.save(); ctx.imageSmoothingQuality = 'low';
 ctx.drawImage(lightLayer, 0, 0, lw * LIGHT_SCALE, lh * LIGHT_SCALE);
 ctx.restore();
}
/** Lettering painted on the wall, for title and studio slides. */
function lettering(ctx: Ctx, cx: number, cy: number, w: number, unit: number, ink: string, main: string, sub: string, alpha: number) {
 if (alpha <= 0) return;
 ctx.save();
 ctx.globalAlpha = alpha; ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
 ctx.font = `400 ${Math.round(unit * .11)}px Georgia, "Noto Serif TC", "Songti TC", serif`;
 ctx.fillText(main, cx, cy - (sub ? unit * .05 : 0), w);
 if (sub) {
  ctx.globalAlpha = alpha * .7;
  ctx.font = `400 ${Math.round(unit * .045)}px -apple-system, "Helvetica Neue", "PingFang TC", Arial, sans-serif`;
  ctx.fillText(sub, cx, cy + unit * .08, w);
 }
 ctx.restore();
}

const layouts = new Map<string, Hanging>();
const wallSlides = (show: Show, sources: Sources): WallSlide[] => show.slides.map(s => ({id: s.id, text: s.t === 'title' || s.t === 'logo', aspect: sources.aspect(s)}));
function layoutOf(W: number, H: number, pw: PhotoWall, slides: WallSlide[]): Hanging {
 const key = `${W}x${H}|${pw.frames}|${pw.mat}|${slides.map(s => s.id + (s.text ? 't' : s.aspect.toFixed(2))).join(',')}`;
 let hang = layouts.get(key);
 if (!hang) {hang = hangStrip(slides, W, H, pw); layouts.set(key, hang); if (layouts.size > 6) layouts.delete(layouts.keys().next().value!);}
 return hang;
}
/** The slides on screen at time t, by index, with a margin for prints about to come into view. */
export function wallSlidesAt(W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources): number[] {
 const pw = show.wall ?? photoWall(), slides = wallSlides(show, sources);
 if (pw.motion === 'fade') {
  const K = slotsFor(W, H).length, st = fadeState(slides.length, K, tl.starts, t, Math.max(.3, show.fade * 1.6));
  return st.flatMap(x => [x.prev, x.cur, x.cur < 0 ? (x.prev < 0 ? -1 : x.prev + K) : x.cur + K]).filter(i => i >= 0 && i < slides.length);
 }
 const hang = layoutOf(W, H, pw, slides), x = wallOffset(hang.width, W, t, tl.total), m = hang.unit * .5;
 return hang.items.filter(it => it.x - it.e - m < x + W && it.x + it.w + it.e + m > x).map(it => it.slide);
}
/** Draws the photo wall at time t. */
export function drawPhotoWall(ctx: Ctx, W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources, studio: string, projectName: string) {
 const pw = show.wall ?? photoWall(), px = densityOf(ctx), unit = unitOf(W, H);
 const ink = luminance(pw.color) > .32 ? '#2c2a27' : '#eeebe4';
 const light = luminance(pw.color) > .32 ? .12 : .17;
 const slides = wallSlides(show, sources);
 const words = (i: number): [string, string] => {const s = show.slides[i]; return s.t === 'title' ? [s.title || projectName, s.sub] : [studio || 'Lumitake', ''];};
 if (pw.motion === 'fade') {
  const slots = slotsFor(W, H), state = fadeState(slides.length, slots.length, tl.starts, t, Math.max(.3, show.fade * 1.6));
  ctx.drawImage(wallCanvas(W, H, pw.color, px, slots, light), 0, 0, W, H);
  const list = framesOf(pw.frames);
  const draw = (i: number, slot: Slot, alpha: number) => {
   if (i < 0 || alpha <= 0) return;
   const s = slides[i];
   if (s.text) {const [a, b] = words(i); lettering(ctx, slot.cx, slot.cy, slot.bw, unit, ink, a, b, alpha); return;}
   const frame = pickFrame(list, s.id, i > 0 ? pickFrame(list, slides[i - 1].id) : ''), k = Math.min(1, Math.max(slot.bw, slot.bh) / unit);
   const e = extent(frame, pw, unit, k), {w, h} = fitSlot(slot, s.aspect, e);
   const p = printFor(sources.get(show.slides[i]), {w, h, frame, k}, pw, unit, px);
   placePrint(ctx, p, slot.cx - w / 2, slot.cy - h / 2, e, alpha);
  };
  state.forEach((st, j) => {const a = swapAlpha(st.a); draw(st.prev, slots[j], st.prev >= 0 ? a.old : 0); draw(st.cur, slots[j], st.prev >= 0 ? a.new : Math.min(1, st.a * 1.4));});
 } else {
  const hang = layoutOf(W, H, pw, slides);
  const x = wallOffset(hang.width, W, t, tl.total);
  ctx.drawImage(wallCanvas(W, H, pw.color, px, [], light), 0, 0, W, H);
  const seen = hang.items.filter(it => it.x - it.e - unit * .3 < x + W && it.x + it.w + it.e + unit * .3 > x);
  travellingLights(ctx, W, H, seen.filter(it => !it.text).map(it => ({cx: it.x - x + it.w / 2, top: it.y - it.e, w: it.w + it.e * 2, h: it.h + it.e * 2})), light);
  for (const it of seen) {
   if (it.text) {const [a, b] = words(it.slide); lettering(ctx, it.x - x + it.w / 2, it.y + it.h / 2, it.w, unit, ink, a, b, 1); continue;}
   placePrint(ctx, printFor(sources.get(show.slides[it.slide]), it, pw, unit, px), it.x - x, it.y, it.e, 1);
  }
  // Frame the next print before it comes into view, one per frame, so none arrives with a stall.
  const next = hang.items.find(it => !it.text && it.x - it.e - unit * .3 >= x + W && it.x - it.e < x + W * 1.6
   && !prints.has(printKey(sources.get(show.slides[it.slide]), it, pw, unit, px)));
  if (next) printFor(sources.get(show.slides[next.slide]), next, pw, unit, px);
 }
}
