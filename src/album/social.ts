// Instagram carousel posts. Each slide is one page at an exact pixel size (1080 px wide), laid
// out with a small set of editorial templates: a photo floating in white space, a staggered pair,
// a full-height portrait with white sides, full bleed, a pair of portraits, a trio and a grid.
// A planner strings them into a rhythm so neighbouring slides differ, the strongest photo leads
// and a portrait closes. Photos are chosen by a "brain": the local one here (ratings, sharpness,
// exposure, near-duplicate removal and coverage of the whole shoot), or Claude when the user turns
// it on (claude.ts). Both return the same PickResult, so either can be swapped in.
import type {Block, Defaults, Item, Photo, SlideLayout, SlideTemplate, SocialRatio, SocialSettings, SocialStyle, Spec, Spread} from './model.ts';
import {block, leaf, spread as makeSpread, uid} from './model.ts';
import type {AspectOf} from './layout.ts';
import {random, sortPhotos} from './autodesign.ts';

/** Page heights for a 108 mm wide slide; at 254 dpi, 108 mm is exactly 1080 px. */
export const SOCIAL_RATIOS: Record<SocialRatio, {h: number; px: [number, number]; zh: string; en: string}> = {
 '4:5': {h: 135, px: [1080, 1350], zh: '直式 4:5', en: 'Portrait 4:5'},
 '3:4': {h: 144, px: [1080, 1440], zh: '直式 3:4', en: 'Portrait 3:4'},
 '1:1': {h: 108, px: [1080, 1080], zh: '方形 1:1', en: 'Square 1:1'},
};
export const SOCIAL_STYLES: {id: SocialStyle; zh: string; en: string; dzh: string; den: string}[] = [
 {id: 'editorial', zh: '留白雜誌', en: 'Editorial', dzh: '白底留白、錯位排列，穿插直幅與滿版', den: 'White space, staggered pairs, a few full-bleed moments'},
 {id: 'bold', zh: '滿版衝擊', en: 'Bold', dzh: '以滿版大圖為主，第一眼就抓住人', den: 'Mostly full-bleed photos for impact'},
 {id: 'collage', zh: '拼貼故事', en: 'Collage', dzh: '一張放 2–4 張照片，適合細節與花絮', den: 'Two to four photos a slide, for details and stories'},
];
export const SOCIAL_BACKGROUNDS: {color: string; zh: string; en: string}[] = [
 {color: '#ffffff', zh: '白', en: 'White'}, {color: '#f4f0e9', zh: '米白', en: 'Cream'},
 {color: '#e9e9e7', zh: '淺灰', en: 'Light grey'}, {color: '#141414', zh: '黑', en: 'Black'},
];
/** Instagram allows up to 20 photos in one carousel post. */
export const MAX_SLIDES = 20;

export function socialSpec(ratio: SocialRatio): Spec {
 return {id: uid(), name: `Instagram ${ratio}`, pageW: 108, pageH: SOCIAL_RATIOS[ratio].h, bleed: 0, safe: 0, gutter: 0,
  start: 'left', dpi: 254, unit: 'px', spacing: 3, buffer: 7};
}
export const defaultSocial = (): SocialSettings => ({ratio: '4:5', count: 8, style: 'editorial', bg: '#ffffff', source: 'all', minRating: 0,
 brain: 'local', seed: 1, brief: '', caption: '', hashtags: [], reasons: {}});

export type Shape = 'land' | 'port' | 'square';
export const shapeOf = (aspect: number): Shape => aspect > 1.08 ? 'land' : aspect < .93 ? 'port' : 'square';

/** Photos each template holds (the grid holds four when planned, any number when photos are dropped in). */
export const SLOTS: Record<SlideTemplate, number> = {single: 1, tall: 1, bleed: 1, stagger: 2, duo: 2, trio: 3, grid: 4};
const TEMPLATES = Object.keys(SLOTS) as SlideTemplate[];
function fits(t: SlideTemplate, shapes: Shape[]): boolean {
 if (t === 'tall') return shapes[0] === 'port';
 if (t === 'stagger') return shapes.every(s => s !== 'port');
 if (t === 'duo') return shapes.every(s => s !== 'land');
 return true;
}
/** How much each style likes each template (1 = first choice). */
const WEIGHT: Record<SocialStyle, Record<SlideTemplate, number>> = {
 editorial: {single: 1, stagger: .9, tall: .9, duo: .65, bleed: .55, trio: .3, grid: .15},
 bold: {bleed: 1, tall: .6, single: .45, stagger: .35, duo: .35, trio: .2, grid: .1},
 collage: {grid: .9, duo: .85, stagger: .85, trio: .8, single: .45, tall: .4, bleed: .3},
};
/** Photos per slide each style aims for, so the picker knows how many to choose. */
export const PER_SLIDE: Record<SocialStyle, number> = {editorial: 1.35, bold: 1.1, collage: 2.2};
export function targetCount(slides: number, style: SocialStyle, available: number): number {
 return Math.max(0, Math.min(available, Math.max(slides, Math.round(slides * PER_SLIDE[style]))));
}

export interface SlidePlan { layout: SlideLayout; photos: string[] }
export interface PlanOptions { seed?: number; keepFirst?: boolean; keepLast?: boolean }

/**
 * Splits photos (already in post order) into `slides` slides and chooses a template for each.
 * Dynamic programming over (slides used, photos used, last template): every template costs less
 * the more the style likes it, repeating the previous slide's template costs more, landscapes are
 * not cropped to full bleed, the first slide prefers one strong photo and the last a portrait.
 * Photos can be left out, at a cost, when they cannot all be placed well.
 */
export function planSlides(photos: Photo[], slides: number, style: SocialStyle, aspectOf: AspectOf, o: PlanOptions = {}): SlidePlan[] {
 const K = photos.length, n = Math.min(slides, K);
 if (n <= 0) return [];
 const shapes = photos.map(p => shapeOf(aspectOf(p.id)));
 const T = TEMPLATES.length, rng = random(o.seed ?? 1), w = WEIGHT[style];
 const noise = Array.from({length: n}, () => TEMPLATES.map(() => rng() * .18));
 const cost = (t: SlideTemplate, ti: number, i: number, s: number, prev: number): number => {
  const k = SLOTS[t], here = shapes.slice(i, i + k);
  let c = 1 - w[t] + noise[s][ti];
  if (prev === ti) c += t === 'bleed' && style === 'bold' ? .25 : .9;
  // A landscape in full bleed runs edge to edge across the middle; less striking than a portrait.
  if (t === 'bleed') c += here[0] === 'land' ? .3 : here[0] === 'square' ? .15 : 0;
  if (s === 0) {
   if (k > 1) c += .7;
   else if (t === 'bleed' && here[0] !== 'land') c -= .2;
  }
  if (s === n - 1 && n > 1) {
   if (t === 'bleed' && here[0] === 'port') c -= .35;
   else if (t === 'tall') c -= .2;
   else if (k > 2) c += .3;
  }
  return c;
 };
 const skipCost = (i: number) => (o.keepFirst && i === 0) || (o.keepLast && i === K - 1) ? Infinity : .8;
 // f[s][i][t + 1]: best cost after s slides holding the first i photos, last template t (-1: none yet).
 const INF = Infinity, size = (n + 1) * (K + 1) * (T + 1);
 const f = new Float64Array(size).fill(INF), from = new Int32Array(size).fill(-1), via = new Int8Array(size).fill(-1);
 const at = (s: number, i: number, t: number) => (s * (K + 1) + i) * (T + 1) + t + 1;
 f[at(0, 0, -1)] = 0;
 const relax = (to: number, v: number, src: number, tpl: number) => {if (v < f[to]) {f[to] = v; from[to] = src; via[to] = tpl;}};
 for (let i = 0; i <= K; i++) for (let s = 0; s <= n; s++) for (let pt = -1; pt < T; pt++) {
  const here = at(s, i, pt), v = f[here];
  if (v === INF) continue;
  if (i < K) relax(at(s, i + 1, pt), v + skipCost(i), here, -1);
  if (s === n) continue;
  TEMPLATES.forEach((t, ti) => {
   const k = SLOTS[t];
   if (i + k > K || !fits(t, shapes.slice(i, i + k))) return;
   relax(at(s + 1, i + k, ti), v + cost(t, ti, i, s, pt), here, ti);
  });
 }
 let end = -1;
 for (let t = -1; t < T; t++) if (end < 0 || f[at(n, K, t)] < f[end]) end = at(n, K, t);
 if (f[end] === INF) return photos.slice(0, n).map(p => ({layout: autoLayout([p.id], aspectOf), photos: [p.id]}));
 // Walk back: a step that changed the photo count by k with a template is one slide.
 const steps: {t: SlideTemplate; i: number}[] = [];
 for (let cur = end; from[cur] >= 0; cur = from[cur]) {
  if (via[cur] < 0) continue;
  steps.unshift({t: TEMPLATES[via[cur]], i: Math.floor(from[cur] / (T + 1)) % (K + 1)});
 }
 const plans = steps.map(st => ({layout: {template: st.t} as SlideLayout, photos: photos.slice(st.i, st.i + SLOTS[st.t]).map(p => p.id)}));
 vary(plans, o.seed ?? 1);
 return plans;
}

const SINGLE_PLACES: Pick<SlideLayout, 'pos' | 'align'>[] = [
 {pos: 'low', align: 'left'}, {pos: 'high', align: 'right'}, {pos: 'low', align: 'right'},
 {pos: 'mid', align: 'center'}, {pos: 'high', align: 'left'}, {pos: 'low', align: 'center'},
];
/** Gives repeated templates alternating placements (left then right, mirrored pairs). */
function vary(plans: SlidePlan[], seed: number) {
 const rng = random(seed * 7 + 3);
 let single = Math.floor(rng() * SINGLE_PLACES.length), mirror = rng() < .5, framed = false, offset = rng() < .5;
 for (const p of plans) {
  const l = p.layout;
  if (l.template === 'single') {Object.assign(l, SINGLE_PLACES[single % SINGLE_PLACES.length]); single++;}
  else if (l.template === 'stagger' || l.template === 'trio') {l.mirror = mirror; mirror = !mirror;}
  else if (l.template === 'tall') {l.framed = framed; framed = !framed;}
  else if (l.template === 'duo') {l.offset = offset; offset = !offset;}
 }
}

/** A sensible template for photos dropped on a slide or left after removing one. */
export function autoLayout(ids: string[], aspectOf: AspectOf, prev?: SlideLayout): SlideLayout {
 const shapes = ids.map(id => shapeOf(aspectOf(id)));
 if (ids.length <= 1) {
  if (prev && SLOTS[prev.template] === 1 && (prev.template !== 'tall' || shapes[0] === 'port')) return prev;
  return shapes[0] === 'port' ? {template: 'tall'} : {template: 'single', pos: 'low', align: 'left'};
 }
 if (ids.length === 2) {
  if (prev && SLOTS[prev.template] === 2) return prev;
  return shapes.every(s => s !== 'port') ? {template: 'stagger'} : {template: 'duo', offset: true};
 }
 if (ids.length === 3) return prev?.template === 'trio' ? prev : {template: 'trio'};
 return {template: 'grid'};
}

/** Every layout a slide with these photos can switch to, for the side panel. */
export function slideVariations(n: number): SlideLayout[] {
 if (n === 1) {
  const out: SlideLayout[] = SINGLE_PLACES.map(p => ({template: 'single', ...p}));
  out.push({template: 'tall'}, {template: 'tall', framed: true}, {template: 'bleed'});
  return out;
 }
 if (n === 2) return [{template: 'stagger'}, {template: 'stagger', mirror: true}, {template: 'duo'}, {template: 'duo', offset: true}, {template: 'grid'}];
 if (n === 3) return [{template: 'trio'}, {template: 'trio', mirror: true}, {template: 'grid'}];
 return [{template: 'grid'}];
}
export const sameLayout = (a?: SlideLayout, b?: SlideLayout) => !!a && !!b && a.template === b.template && (a.pos ?? '') === (b.pos ?? '') &&
 (a.align ?? '') === (b.align ?? '') && !!a.mirror === !!b.mirror && !!a.framed === !!b.framed && !!a.offset === !!b.offset;

export const TEMPLATE_NAMES: Record<SlideTemplate, {zh: string; en: string}> = {
 single: {zh: '留白單張', en: 'White space'}, stagger: {zh: '錯位雙張', en: 'Staggered pair'}, tall: {zh: '直幅留邊', en: 'Tall portrait'},
 bleed: {zh: '滿版', en: 'Full bleed'}, duo: {zh: '雙直幅', en: 'Portrait pair'}, trio: {zh: '一大兩小', en: 'Trio'}, grid: {zh: '四格', en: 'Grid'},
};

/** Photo blocks for one slide. Photos keep their whole frame except in full bleed (portraits), the trio and the grid. */
export function slideBlocks(layout: SlideLayout, ids: string[], spec: Spec, aspectOf: AspectOf, defaults: Defaults): Block[] {
 const W = spec.pageW, H = spec.pageH, ox = spec.bleed, oy = spec.bleed;
 const m = W * .065, g = W * .045;
 const a = (i: number) => aspectOf(ids[i]) || 1.5;
 const d = {...defaults, spacing: 0};
 const out: Block[] = [];
 const put = (i: number, x: number, y: number, w: number, h: number) => {
  if (!ids[i]) return;
  const l = leaf(ids[i]);
  out.push(block({x: ox + x, y: oy + y, w: Math.max(4, w), h: Math.max(4, h)}, l, d, true));
 };
 const clampY = (y: number, h: number) => Math.max(Math.min(y, H - m - h), Math.min(m, (H - h) / 2));
 const side = (align: SlideLayout['align'], w: number) => align === 'left' ? m : align === 'right' ? W - m - w : (W - w) / 2;
 switch (layout.template) {
  case 'single': {
   const r = a(0);
   let w: number, h: number;
   if (r >= .93) {
    w = W * (layout.align === 'center' ? .84 : .74); h = w / r;
    if (h > H * .6) {h = H * .6; w = h * r;}
   } else {
    h = H * .62; w = h * r;
    if (w > W - 2 * m) {w = W - 2 * m; h = w / r;}
   }
   const y = layout.pos === 'low' ? H * .86 - h : layout.pos === 'high' ? H * .14 : (H - h) / 2;
   put(0, side(layout.align ?? 'left', w), clampY(y, h), w, h);
   break;
  }
  case 'tall': {
   const r = a(0);
   let framed = !!layout.framed, h = H, w = h * r;
   if (!framed && w > W - 2 * m) framed = true;
   if (framed) {
    h = H - 3 * m; w = h * r;
    if (w > W - 2 * m) {w = W - 2 * m; h = w / r;}
   }
   put(0, (W - w) / 2, (H - h) / 2, w, h);
   break;
  }
  case 'bleed': {
   // Photos much wider than the page run edge to edge across the middle instead of losing half their width.
   const r = a(0);
   if (r > W / H * 1.3) {const h = W / r; put(0, 0, (H - h) / 2, W, h);}
   else put(0, 0, 0, W, H);
   break;
  }
  case 'stagger': {
   let w1 = W * .8, w2 = W * .6, h1 = w1 / a(0), h2 = w2 / a(1);
   const maxT = H - 2 * m;
   if (h1 + g + h2 > maxT) {const k = (maxT - g) / (h1 + h2); w1 *= k; h1 *= k; w2 *= k; h2 *= k;}
   const y0 = (H - (h1 + g + h2)) / 2;
   put(0, layout.mirror ? W - w1 : 0, y0, w1, h1);
   put(1, layout.mirror ? m : W - m - w2, y0 + h1 + g, w2, h2);
   break;
  }
  case 'duo': {
   let w = (W - 2 * m - g) / 2, h1 = w / a(0), h2 = w / a(1);
   const shift = layout.offset ? H * .05 : 0, maxH = H - 2 * m - 2 * shift, tallest = Math.max(h1, h2);
   if (tallest > maxH) {const k = maxH / tallest; w *= k; h1 *= k; h2 *= k;}
   const x0 = (W - (2 * w + g)) / 2;
   put(0, x0, (H - h1) / 2 - shift, w, h1);
   put(1, x0 + w + g, (H - h2) / 2 + shift, w, h2);
   break;
  }
  case 'trio': {
   const wb = W - 2 * m, ws = (W - 2 * m - g) / 2;
   const hb = Math.min(wb / a(0), H * .48);
   const hs = Math.max(20, Math.min(ws * 1.2, H - 2 * m - hb - g));
   const y0 = (H - (hb + g + hs)) / 2;
   const yb = layout.mirror ? y0 + hs + g : y0, ys = layout.mirror ? y0 : y0 + hb + g;
   put(0, m, yb, wb, hb);
   put(1, m, ys, ws, hs);
   put(2, m + ws + g, ys, ws, hs);
   break;
  }
  case 'grid': {
   const n = Math.max(1, ids.length), cols = n <= 4 ? Math.min(2, n) : 3, rows = Math.ceil(n / cols);
   const cw = (W - 2 * m - g * (cols - 1)) / cols;
   const ch = Math.min(cw * H / W, (H - 2 * m - g * (rows - 1)) / rows);
   const y0 = (H - (rows * ch + (rows - 1) * g)) / 2;
   for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols), c = i % cols, inRow = r === rows - 1 ? n - r * cols : cols;
    const x0 = (W - (inRow * cw + (inRow - 1) * g)) / 2;
    put(i, x0 + c * (cw + g), y0 + r * (ch + g), cw, ch);
   }
   break;
  }
 }
 return out;
}

/** A new slide for a plan. */
export function slideSpread(plan: SlidePlan, spec: Spec, aspectOf: AspectOf, defaults: Defaults, bg: string): Spread {
 const s = makeSpread('single');
 s.bg = {color: bg};
 s.slide = plan.layout;
 s.items = slideBlocks(plan.layout, plan.photos, spec, aspectOf, defaults);
 return s;
}
/** Lays a slide out again with a template, keeping its text and elements. */
export function applySlide(s: Spread, layout: SlideLayout, ids: string[], spec: Spec, aspectOf: AspectOf, defaults: Defaults) {
 s.slide = layout;
 s.items = [...slideBlocks(layout, ids, spec, aspectOf, defaults), ...s.items.filter((i: Item) => i.t !== 'block')];
}

// ---- The local brain ----

export interface PhotoFeatures {
 /** Log variance of the Laplacian: higher is sharper. */
 sharp: number;
 /** Mean brightness 0..1 and the share of nearly black or white pixels. */
 light: number; clip: number;
 /** Colourfulness (Hasler and Süsstrunk), roughly 0..1.5. */
 color: number;
 /** 64-bit difference hash as 16 hex digits, for spotting near-duplicates. */
 hash: string;
}
/** Measures a small RGBA image (a thumbnail drawn to about 100 px). */
export function imageFeatures(rgba: ArrayLike<number>, w: number, h: number): PhotoFeatures {
 const N = w * h, L = new Float32Array(N);
 let sum = 0, clip = 0, mrg = 0, myb = 0, srg = 0, syb = 0;
 for (let i = 0; i < N; i++) {
  const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
  const l = .299 * r + .587 * g + .114 * b;
  L[i] = l; sum += l;
  if (l < 10 || l > 245) clip++;
  const rg = r - g, yb = .5 * (r + g) - b;
  mrg += rg; myb += yb; srg += rg * rg; syb += yb * yb;
 }
 mrg /= N; myb /= N;
 const sd = Math.sqrt(Math.max(0, srg / N - mrg * mrg)), sy = Math.sqrt(Math.max(0, syb / N - myb * myb));
 const color = (Math.hypot(sd, sy) + .3 * Math.hypot(mrg, myb)) / 100;
 let lap = 0, lap2 = 0, count = 0;
 for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
  const i = y * w + x, v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w];
  lap += v; lap2 += v * v; count++;
 }
 const variance = count ? lap2 / count - (lap / count) ** 2 : 0;
 // Difference hash on a 9×8 grid of box averages.
 const cell = (cx: number, cy: number) => {
  const x0 = Math.floor(cx * w / 9), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * w / 9));
  const y0 = Math.floor(cy * h / 8), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * h / 8));
  let s = 0, c = 0;
  for (let y = y0; y < Math.min(h, y1); y++) for (let x = x0; x < Math.min(w, x1); x++) {s += L[y * w + x]; c++;}
  return c ? s / c : 0;
 };
 let hash = '';
 for (let y = 0; y < 8; y++) {
  const row = Array.from({length: 9}, (_, x) => cell(x, y));
  let byte = 0;
  for (let x = 0; x < 8; x++) byte = (byte << 1) | (row[x] > row[x + 1] ? 1 : 0);
  hash += byte.toString(16).padStart(2, '0');
 }
 return {sharp: Math.log1p(Math.max(0, variance)), light: N ? sum / N / 255 : .5, clip: N ? clip / N : 0, color, hash};
}
export function hashDistance(a: string, b: string): number {
 if (!a || !b || a.length !== b.length) return 64;
 let d = 0;
 for (let i = 0; i < a.length; i++) {
  let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
  while (x) {d += x & 1; x >>= 1;}
 }
 return d;
}

export interface PickRequest {
 pool: Photo[]; count: number; style: SocialStyle; ratio: SocialRatio; brief: string;
 features: Map<string, PhotoFeatures>; seed: number; lang: 'zh' | 'en';
}
export interface PickResult {
 /** Chosen photos in post order: the cover first, the closing photo last. */
 ids: string[]; cover?: string; closer?: string;
 reasons: Record<string, string>; caption?: string; hashtags?: string[];
}
export interface Brain { id: 'local' | 'claude'; pick(r: PickRequest): Promise<PickResult> }

/** Photos the picker may use. */
export function sourcePhotos(photos: Photo[], s: Pick<SocialSettings, 'source' | 'minRating'>, selected: string[] = []): Photo[] {
 if (s.source === 'selected') {const set = new Set(selected); return photos.filter(p => set.has(p.id));}
 if (s.source === 'favorites') return photos.filter(p => p.favorite);
 if (s.source === 'rated') return photos.filter(p => p.rating >= Math.max(1, s.minRating));
 return photos.slice();
}

const timeOf = (p: Photo) => p.taken ?? p.modified;
/** Quality score: ratings and favourites first, then sharpness, exposure, colour and resolution. */
export function scorePhotos(pool: Photo[], features: Map<string, PhotoFeatures>): Map<string, number> {
 const sharp = pool.map(p => features.get(p.id)?.sharp).filter((v): v is number => v !== undefined);
 const mean = sharp.reduce((a, b) => a + b, 0) / Math.max(1, sharp.length);
 const sd = Math.sqrt(sharp.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, sharp.length)) || 1;
 const out = new Map<string, number>();
 for (const p of pool) {
  const f = features.get(p.id);
  let s = 1 + p.rating * .7 + (p.favorite ? 1.6 : 0) + (p.role === 'cover' ? 1.2 : 0);
  if (p.width * p.height < 1.2e6) s -= 1.5;
  if (f) {
   s += Math.max(-2, Math.min(2, (f.sharp - mean) / sd)) * .45;
   if (f.light < .16 || f.light > .86) s -= .7;
   if (f.clip > .3) s -= .4;
   s += Math.min(1.2, f.color) * .25;
  }
  out.set(p.id, s);
 }
 return out;
}

/** Runs of photos that show nearly the same moment (bursts and near-duplicates), in time order. */
export function similarGroups(ordered: Photo[], features: Map<string, PhotoFeatures>): Photo[][] {
 const groups: Photo[][] = [];
 for (const p of ordered) {
  const last = groups[groups.length - 1], prev = last?.[last.length - 1];
  if (prev) {
   const dist = hashDistance(features.get(prev.id)?.hash ?? '', features.get(p.id)?.hash ?? '');
   const timed = p.taken !== undefined && prev.taken !== undefined, dt = timed ? Math.abs(p.taken! - prev.taken!) : Infinity;
   if (dt <= 2500 || (dt <= 120000 && dist <= 10) || (!timed && dist <= 6)) {last.push(p); continue;}
  }
  groups.push([p]);
 }
 return groups;
}

const PORTRAIT_SHARE: Record<SocialStyle, number> = {editorial: .4, bold: .5, collage: .35};
/**
 * The local brain: removes near-duplicates (keeping the best of each), then picks photos one at a
 * time by score minus closeness to photos already chosen, so the whole shoot is covered and the
 * mix of portraits suits the style. The best photo becomes the cover; a strong portrait from the
 * end of the day closes the post.
 */
export function pickLocal(r: Omit<PickRequest, 'ratio' | 'brief'>, aspectOf: AspectOf): PickResult {
 const zh = r.lang === 'zh';
 const ordered = sortPhotos(r.pool, 'date');
 if (!ordered.length || r.count <= 0) return {ids: [], reasons: {}};
 const scores = scorePhotos(ordered, r.features), score = (p: Photo) => scores.get(p.id) ?? 0;
 const groups = similarGroups(ordered, r.features);
 const best = groups.map(g => g.reduce((a, b) => score(b) > score(a) ? b : a));
 const burst = new Set(groups.filter(g => g.length > 1).map(g => best[groups.indexOf(g)].id));
 let pool = best;
 if (pool.length < r.count) pool = [...best, ...ordered.filter(p => !best.includes(p)).sort((a, b) => score(b) - score(a)).slice(0, r.count - best.length)];
 const t0 = timeOf(ordered[0]), span = Math.max(60000, timeOf(ordered[ordered.length - 1]) - t0);
 const spacing = span / Math.max(1, r.count * 1.5);
 const rng = random(r.seed * 31 + 5);
 const chosen: Photo[] = [];
 const want = PORTRAIT_SHARE[r.style];
 const portraits = () => chosen.filter(p => shapeOf(aspectOf(p.id)) === 'port').length;
 const remaining = new Set(pool), limit = Math.min(r.count, pool.length);
 // Half the picks are the best photo of each stretch of the day, so the post tells the whole story.
 const real = timeOf(ordered[ordered.length - 1]) - t0, segs = real > 0 ? Math.ceil(r.count / 2) : 0;
 for (let s = 0; s < segs && chosen.length < limit; s++) {
  const lo = t0 + real * s / segs, hi = t0 + real * (s + 1) / segs;
  const inSeg = [...remaining].filter(p => timeOf(p) >= lo && (s === segs - 1 ? timeOf(p) <= hi : timeOf(p) < hi));
  if (!inSeg.length) continue;
  const top = inSeg.reduce((a, b) => score(b) > score(a) ? b : a);
  chosen.push(top); remaining.delete(top);
 }
 while (chosen.length < limit) {
  let top: Photo | undefined, topV = -Infinity;
  for (const p of remaining) {
   let near = 0;
   for (const q of chosen) {
    const sim = Math.exp(-Math.abs(timeOf(p) - timeOf(q)) / spacing) * .8 + (hashDistance(r.features.get(p.id)?.hash ?? '', r.features.get(q.id)?.hash ?? '') <= 12 ? .5 : 0);
    near = Math.max(near, sim);
   }
   const port = shapeOf(aspectOf(p.id)) === 'port';
   const share = chosen.length ? portraits() / chosen.length : 0;
   const mix = port && share < want ? .3 : !port && share > want ? .15 : 0;
   const v = score(p) - 1.2 * near + mix + rng() * .05;
   if (v > topV) {topV = v; top = p;}
  }
  if (!top) break;
  chosen.push(top); remaining.delete(top);
 }
 const cover = chosen.reduce((a, b) => score(b) + (shapeOf(aspectOf(b.id)) !== 'land' ? .3 : 0) > score(a) + (shapeOf(aspectOf(a.id)) !== 'land' ? .3 : 0) ? b : a);
 const late = chosen.filter(p => p !== cover && timeOf(p) >= t0 + span * .65);
 const closerList = late.length ? late : chosen.filter(p => p !== cover);
 const closer = closerList.length ? closerList.reduce((a, b) => score(b) + (shapeOf(aspectOf(b.id)) === 'port' ? .6 : 0) > score(a) + (shapeOf(aspectOf(a.id)) === 'port' ? .6 : 0) ? b : a) : undefined;
 const middle = sortPhotos(chosen.filter(p => p !== cover && p !== closer), 'date');
 const ids = [cover, ...middle, ...(closer ? [closer] : [])].map(p => p.id);
 const reasons: Record<string, string> = {};
 for (const p of chosen) {
  const why: string[] = [];
  if (p === cover) why.push(zh ? '封面：整體最強' : 'Cover: strongest overall');
  if (p === closer) why.push(zh ? '結尾：收在當天後段' : 'Closer: from late in the day');
  if (p.favorite) why.push(zh ? '最愛' : 'favourite');
  if (p.rating) why.push(`★${p.rating}`);
  if (burst.has(p.id)) why.push(zh ? '相似照中最清楚的一張' : 'sharpest of similar shots');
  const f = r.features.get(p.id);
  if (f && !why.length && f.color > .6) why.push(zh ? '色彩飽滿' : 'rich colour');
  if (!why.length) why.push(zh ? '補足這段時間的畫面' : 'covers this part of the day');
  reasons[p.id] = why.join(zh ? '、' : ', ');
 }
 return {ids, cover: cover.id, closer: closer?.id, reasons};
}

/** Builds the slides of a post from a pick. */
export function buildSlides(pick: PickResult, photo: (id: string) => Photo | undefined, slides: number, style: SocialStyle, spec: Spec, aspectOf: AspectOf, defaults: Defaults, bg: string, seed: number): Spread[] {
 const ordered = pick.ids.map(photo).filter((p): p is Photo => !!p);
 const plans = planSlides(ordered, slides, style, aspectOf, {seed, keepFirst: true, keepLast: !!pick.closer});
 return plans.map(p => slideSpread(p, spec, aspectOf, defaults, bg));
}
