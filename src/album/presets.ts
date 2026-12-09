// Ready-made layouts (版型) for Instagram carousel slides, measured from editorial carousels and
// seamless-carousel apps: a photo floating in white space, a thin white border, a full-height
// portrait, two photos stacked or staggered, and two-slide layouts whose photos cross the seam.
// Each preset is a list of frames measured on a reference page. presetSlots fits them to the post's
// shape (4:5, 3:4, 1:1) by scaling every frame about its centre, so frames never run into each other
// and edges that bleed keep bleeding. Photos go to the frames whose shape matches theirs; a frame
// without a photo stays empty, and the editor shows it with a "+" (exports leave it out).
// A planner strings presets into a post: the style decides which presets it likes, neighbouring
// slides differ, the first and last slides prefer one strong photo.
import type {Block, Defaults, Rect, SlideLayout, SocialSpan, SocialStyle} from './model.ts';
import {block, leaf} from './model.ts';
import type {AspectOf} from './layout.ts';
import {random} from './autodesign.ts';

export type Shape = 'land' | 'port' | 'square';
export const shapeOf = (aspect: number): Shape => aspect > 1.08 ? 'land' : aspect < .93 ? 'port' : 'square';

export interface Preset {
 id: string; zh: string; en: string;
 /** One slide, or two whose frames run across the seam. */
 slides: 1 | 2;
 /** Size of one slide of the reference the frames were measured on. */
 ref: [number, number];
 /** Frames in reference units; x runs across both slides of a two-slide preset. Later frames lie on top. */
 frames: Rect[];
 /** Frames stretch with the page instead of keeping their shape (tiles that must stay edge to edge). */
 stretch?: boolean;
 /** Frames keep their shape and crop the photo; otherwise a floating frame takes the shape of a photo that suits it. */
 crop?: boolean;
 /** How much the editorial, bold and collage styles like it (no weight: never planned). */
 w?: [number, number, number];
 /** Saved by the user from one of their own slides. */
 mine?: boolean;
 /** Its name when mirrored, for looks that lean to one side. */
 flip?: [string, string];
}

const R45: [number, number] = [1080, 1350], R34: [number, number] = [1500, 2000], RP: [number, number] = [720, 960], RL: [number, number] = [1440, 1800];
const r = (x: number, y: number, w: number, h: number): Rect => ({x, y, w, h});

/** Built-in presets: one slide first, then two-slide ones, roughly from simple to busy. */
export const PRESETS: Preset[] = [
 {id: 'blank', zh: '空白', en: 'Blank', slides: 1, ref: R45, frames: []},
 {id: 'bleed', zh: '滿版', en: 'Full bleed', slides: 1, ref: R45, frames: [r(0, 0, 1080, 1350)], stretch: true, w: [.5, 1, .3]},
 {id: 'border', zh: '細白框', en: 'Thin white border', slides: 1, ref: R34, frames: [r(64, 64, 1372, 1872)], crop: true, w: [.7, .7, .3]},
 {id: 'fullheight', zh: '直式滿高', en: 'Full-height portrait', slides: 1, ref: RL, frames: [r(120, 0, 1200, 1800)], w: [.9, .8, .3]},
 {id: 'port', zh: '直式置中', en: 'Portrait, centred', slides: 1, ref: R45, frames: [r(100, 123, 879, 1100)], w: [.6, .4, .3]},
 {id: 'porttall', zh: '直式留白', en: 'Portrait in white space', slides: 1, ref: RP, frames: [r(97, 64, 544, 814)], w: [.85, .5, .3]},
 {id: 'land', zh: '橫式置中', en: 'Landscape, centred', slides: 1, ref: R45, frames: [r(75, 359, 935, 622)], w: [.6, .3, .3]},
 {id: 'landlow', zh: '橫式靠下', en: 'Landscape, low', slides: 1, ref: RL, frames: [r(159, 890, 1122, 748)], w: [.9, .3, .3]},
 {id: 'fullwidth', zh: '滿寬橫式', en: 'Landscape, full width', slides: 1, ref: R34, frames: [r(0, 440, 1500, 1200)], w: [.5, .8, .2]},
 {id: 'square', zh: '方形', en: 'Square', slides: 1, ref: R45, frames: [r(106, 232, 877, 877)], crop: true, w: [.4, .3, .3]},
 {id: 'duo', zh: '左右兩張', en: 'Side by side', slides: 1, ref: R45, frames: [r(75, 373, 450, 562), r(555, 373, 450, 562)], crop: true, w: [.5, .2, .8]},
 {id: 'stack', zh: '上下兩張', en: 'One above the other', slides: 1, ref: R45, frames: [r(145, 123, 795, 530), r(145, 690, 795, 530)], crop: true, w: [.6, .3, .8]},
 {id: 'stagger', zh: '錯位兩張', en: 'Staggered pair', slides: 1, ref: R45, frames: [r(70, 70, 570, 706), r(440, 566, 570, 706)], w: [.5, .2, .8]},
 {id: 'topbottom', zh: '上留白下出血', en: 'Framed above, bleed below', slides: 1, ref: RL, frames: [r(139, 65, 1162, 775), r(0, 928, 1440, 872)], w: [.6, .6, .7]},
 {id: 'stackbleed', zh: '上下滿版', en: 'Two full-width halves', slides: 1, ref: RL, frames: [r(0, 0, 1440, 900), r(0, 900, 1440, 900)], stretch: true, w: [.3, .8, .6]},
 {id: 'trio', zh: '一大兩小', en: 'One large, two small', slides: 1, ref: R45, frames: [r(70, 116, 940, 560), r(70, 725, 446, 510), r(564, 725, 446, 510)], crop: true, w: [.25, .15, .8]},
 {id: 'grid4', zh: '四格', en: 'Grid of four', slides: 1, ref: R45, frames: [r(70, 94, 446, 557), r(564, 94, 446, 557), r(70, 700, 446, 557), r(564, 700, 446, 557)], crop: true, w: [.1, .05, .6]},
 {id: 'pano', zh: '全景滿版', en: 'Panorama, edge to edge', slides: 2, ref: R34, frames: [r(0, 0, 3000, 2000)], stretch: true, w: [.6, 1, .3]},
 {id: 'wide', zh: '大橫幅跨頁', en: 'Wide band across', slides: 2, ref: RP, frames: [r(114, 66, 1212, 828)], w: [.8, .7, .4]},
 {id: 'widesmall', zh: '橫幅置中跨頁', en: 'Smaller band across', slides: 2, ref: RP, frames: [r(203, 104, 1129, 752)], w: [.7, .4, .3]},
 // Full bleed and bands that lean to one side, so the fold falls on a third of the photo instead of its middle.
 {id: 'bleedspan', zh: '滿版跨頁靠左', en: 'Full bleed across, from the left', flip: ['滿版跨頁靠右', 'Full bleed across, from the right'], slides: 2, ref: RP, frames: [r(0, 0, 1040, 960)], stretch: true},
 {id: 'bleedspanplus', zh: '滿版跨頁靠左＋小圖', en: 'Full bleed from the left, a small photo beside', flip: ['滿版跨頁靠右＋小圖', 'Full bleed from the right, a small photo beside'], slides: 2, ref: RP, frames: [r(0, 0, 1000, 960), r(1100, 318, 250, 324)]},
 {id: 'wideoff', zh: '橫幅跨頁靠左', en: 'Band across, to the left', flip: ['橫幅跨頁靠右', 'Band across, to the right'], slides: 2, ref: RP, frames: [r(64, 150, 1010, 660)]},
 {id: 'twoport', zh: '直式一大一小', en: 'Two portraits, small then large', slides: 2, ref: RP, frames: [r(97, 64, 544, 814), r(737, 14, 640, 930)], w: [.7, .5, .4]},
 {id: 'portbleed', zh: '直式＋右側出血', en: 'Portrait, then bleed', slides: 2, ref: RP, frames: [r(106, 66, 561, 815), r(780, 0, 660, 960)], w: [.7, .7, .4]},
 {id: 'landport', zh: '橫幅跨頁＋直式', en: 'Band across, then a portrait', slides: 2, ref: R34, frames: [r(144, 795, 1498, 1030), r(1698, 94, 1214, 1736)], w: [.8, .6, .5]},
 {id: 'portland', zh: '直式＋大橫幅跨頁', en: 'Portrait, then a band across', slides: 2, ref: R34, frames: [r(124, 541, 871, 1269), r(1178, 692, 1790, 1233)], w: [.8, .6, .5]},
 {id: 'portland2', zh: '直式＋橫式', en: 'Portrait and landscape', slides: 2, ref: RP, frames: [r(77, 60, 552, 828), r(677, 338, 716, 488)], w: [.7, .4, .5]},
 {id: 'landover', zh: '橫式疊直式', en: 'Landscape over a portrait', slides: 2, ref: RP, frames: [r(54, 238, 822, 560), r(810, 33, 592, 887)], w: [.6, .4, .7]},
 {id: 'overlap', zh: '兩張疊放', en: 'Two overlapping', slides: 2, ref: RP, frames: [r(23, 35, 1059, 722), r(749, 305, 691, 583)], w: [.5, .4, .8]},
 {id: 'collage4', zh: '四張拼貼', en: 'Collage of four', slides: 2, ref: RP, frames: [r(47, 25, 825, 565), r(91, 606, 506, 345), r(646, 473, 735, 487), r(702, 71, 683, 467)], crop: true, w: [.3, .2, .9]},
 {id: 'collage5', zh: '五張拼貼', en: 'Collage of five', slides: 2, ref: R34, frames: [r(50, 90, 1108, 760), r(174, 1072, 958, 658), r(1266, 286, 1046, 717), r(1388, 1173, 924, 767), r(2348, 575, 610, 888)], crop: true, w: [.3, .2, .9]},
];

// ---- The user's own presets ----
const MINE = 'album-social-presets';
let mine: Preset[] | undefined;
/** Presets the user saved from their own slides (kept on this device). */
export function minePresets(): Preset[] {
 if (!mine) {
  try {
   const raw = (globalThis as {localStorage?: Storage}).localStorage?.getItem(MINE);
   const list = raw ? JSON.parse(raw) : [];
   mine = Array.isArray(list) ? list.filter((p: Preset) => p && typeof p.id === 'string' && Array.isArray(p.frames) && (p.slides === 1 || p.slides === 2)).map((p: Preset) => ({...p, mine: true})) : [];
  } catch {mine = [];}
 }
 return mine;
}
function storeMine(list: Preset[]) {
 mine = list;
 try {(globalThis as {localStorage?: Storage}).localStorage?.setItem(MINE, JSON.stringify(list));} catch {/* kept for this session only */}
}
/** Saves frames (in page units, x across both slides of a pair) as one of the user's presets. */
export function saveMine(frames: Rect[], slides: 1 | 2, W: number, H: number, name: {zh: string; en: string}): Preset {
 const p: Preset = {id: `mine-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...name, slides, ref: [W, H],
  frames: frames.map(f => ({x: f.x, y: f.y, w: f.w, h: f.h})), crop: true, mine: true};
 storeMine([...minePresets(), p]);
 return p;
}
export function removeMine(id: string) { storeMine(minePresets().filter(p => p.id !== id)); }

export function getPreset(id?: string): Preset | undefined {
 if (!id) return undefined;
 return PRESETS.find(p => p.id === id) ?? minePresets().find(p => p.id === id);
}

// ---- Geometry ----
const EDGE = .004;
export interface Slot {
 /** The frame on the pages, x across both slides of a pair. */
 rect: Rect;
 /** Which slide holds its centre (a centre right on the seam belongs to the first). */
 slide: number;
 /** It touches an outer edge of the pages, so it bleeds and keeps its shape. */
 edge: boolean;
}
/** Is a preset the same when mirrored left to right? Then mirroring offers nothing new. */
export function symmetric(p: Preset): boolean {
 const total = p.ref[0] * p.slides, tol = p.ref[0] * .03;
 return p.frames.every(f => p.frames.some(g => Math.abs(total - f.x - f.w - g.x) < tol && Math.abs(f.y - g.y) < tol && Math.abs(f.w - g.w) < tol && Math.abs(f.h - g.h) < tol));
}
/**
 * The frames of a preset on slides W × H, in fill order: the first slide's frames, then the
 * second's, each in the preset's order. Every frame is scaled about its centre by the smaller of
 * the two page scales, so a layout made for 4:5 shrinks a little on a square post instead of
 * running off it; frames touching an edge are stretched back to it, so bleeds stay bleeds.
 */
export function presetSlots(p: Preset, W: number, H: number, mirror = false): Slot[] {
 const [rw, rh] = p.ref, total = rw * p.slides;
 const sx = W / rw, sy = H / rh, u = Math.min(sx, sy);
 const out = p.frames.map((f0, i) => {
  const f = mirror ? {...f0, x: total - f0.x - f0.w} : f0;
  const L = f.x <= rw * EDGE, R = f.x + f.w >= total - rw * EDGE, T = f.y <= rh * EDGE, B = f.y + f.h >= rh * (1 - EDGE);
  // Stretched frames scale with each side of the page; the others by the smaller scale, about their centre.
  const kx = p.stretch ? sx : u, ky = p.stretch ? sy : u;
  const cx = (f.x + f.w / 2) * sx, cy = (f.y + f.h / 2) * sy, w = f.w * kx, h = f.h * ky;
  const x0 = L ? 0 : cx - w / 2, x1 = R ? p.slides * W : cx + w / 2, y0 = T ? 0 : cy - h / 2, y1 = B ? H : cy + h / 2;
  const rect: Rect = {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
  const slide = p.slides === 1 || rect.x + rect.w / 2 <= W + 1e-6 ? 0 : 1;
  return {rect, slide, edge: L || R || T || B, i};
 });
 return out.sort((a, b) => a.slide - b.slide || a.i - b.i).map(({rect, slide, edge}) => ({rect, slide, edge}));
}

/** Shrinks a frame to the shape of its photo, keeping its centre (the whole photo shows, nothing is cropped). */
export function fitInside(b: Rect, aspect: number) {
 if (!(aspect > 0)) return;
 const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
 let w = b.w, h = b.h;
 if (aspect > w / h) h = w / aspect; else w = h * aspect;
 Object.assign(b, {x: cx - w / 2, y: cy - h / 2, w, h});
}
/** Should a frame of this preset take the shape of the photo put in it? Floating frames do, when the shapes already agree. */
export function takesPhotoShape(p: Preset | undefined, frame: Rect, edge: boolean, aspect: number): boolean {
 return !!p && !p.crop && !p.stretch && !edge && shapeOf(frame.w / frame.h) === shapeOf(aspect);
}

// ---- Which photo goes where ----
const mismatch = (a: Shape, b: Shape) => a === b ? 0 : a === 'square' || b === 'square' ? .2 : .8;
/**
 * Puts photos (in story order) into frames (in fill order) so shapes match; among equally good
 * choices the story order holds and earlier frames fill first. Returns, for each frame, the index
 * of its photo (-1: empty), and the cost of the shapes that do not match.
 */
export function assignShapes(frames: Shape[], photos: Shape[]): {map: number[]; cost: number} {
 const m = Math.min(frames.length, photos.length);
 const ident = () => {
  const map = frames.map((_, i) => i < m ? i : -1);
  return {map, cost: map.reduce((c, j, i) => c + (j >= 0 ? mismatch(frames[i], photos[j]) : 0), 0)};
 };
 if (frames.length > 7) return ident();
 let best: {map: number[]; cost: number; score: number} | undefined;
 const used = new Array(frames.length).fill(false), at = new Array(m).fill(-1);
 const walk = (j: number, cost: number, inv: number, late: number) => {
  if (best && cost + inv * .05 + late * .001 >= best.score) return;
  if (j === m) {
   const map = frames.map(() => -1);
   at.forEach((f, k) => {map[f] = k;});
   best = {map, cost, score: cost + inv * .05 + late * .001};
   return;
  }
  for (let f = 0; f < frames.length; f++) {
   if (used[f]) continue;
   let more = 0;
   for (let k = 0; k < j; k++) if (at[k] > f) more++;
   used[f] = true; at[j] = f;
   walk(j + 1, cost + mismatch(frames[f], photos[j]), inv + more, late + f);
   used[f] = false;
  }
 };
 walk(0, 0, 0, 0);
 return best ? {map: best.map, cost: best.cost} : ident();
}

/**
 * Photo blocks for a preset on slides W × H, each in its own slide's coordinates. Photos are
 * matched to frames by shape, or, with inOrder, taken one per frame in fill order ('' leaves a
 * frame empty). Floating frames take the shape of a photo that suits them.
 */
export function presetBlocks(p: Preset, mirror: boolean, photos: string[], W: number, H: number, aspectOf: AspectOf, defaults: Defaults, inOrder = false): {slide: number; block: Block}[] {
 const slots = presetSlots(p, W, H, mirror);
 let per: string[];
 if (inOrder) per = slots.map((_, i) => photos[i] ?? '');
 else {
  const ids = photos.filter(Boolean).slice(0, slots.length);
  const {map} = assignShapes(slots.map(s => shapeOf(s.rect.w / s.rect.h)), ids.map(id => shapeOf(aspectOf(id))));
  per = map.map(j => j >= 0 ? ids[j] : '');
 }
 const d = {...defaults, spacing: 0};
 return slots.map((s, i) => {
  const rect = {...s.rect, x: s.rect.x - s.slide * W};
  const id = per[i];
  if (id && takesPhotoShape(p, rect, s.edge, aspectOf(id))) fitInside(rect, aspectOf(id));
  return {slide: s.slide, block: block(rect, leaf(id), d, true)};
 });
}

/** The layout a slide remembers for a preset. */
export const presetLayout = (p: Preset, mirror = false, pair?: 'start' | 'end'): SlideLayout =>
 ({template: p.slides === 2 ? 'bridge' : 'single', preset: p.id, ...(mirror ? {mirror: true} : {}), ...(pair ? {pair} : {})});

const STYLE_AT: Record<SocialStyle, number> = {editorial: 0, bold: 1, collage: 2};
const weight = (p: Preset, style: SocialStyle) => p.w?.[STYLE_AT[style]] ?? .3;
/** Page shape a plan or a choice is made for: one slide's width and height. */
export type Page = [number, number];
const slotShapes = (p: Preset, page: Page, mirror = false) => presetSlots(p, page[0], page[1], mirror).map(s => shapeOf(s.rect.w / s.rect.h));

/**
 * Presets for photos of these shapes on one slide or two, best first: frame shapes that match the
 * photos, then what the style likes. With no photos, every preset with frames (to fill in later).
 * Asymmetric presets also come mirrored. The user's own presets come last.
 */
export function presetChoices(aspects: number[], slides: 1 | 2, style: SocialStyle, page: Page): SlideLayout[] {
 const n = aspects.length, shapes = aspects.map(shapeOf);
 const out: {l: SlideLayout; c: number}[] = [];
 for (const p of PRESETS) {
  if (p.slides !== slides || !p.frames.length || (n && p.frames.length !== n)) continue;
  for (const mirror of symmetric(p) ? [false] : [false, true]) {
   const c = (n ? assignShapes(slotShapes(p, page, mirror), shapes).cost : 0) + (1 - weight(p, style)) * .4 + (mirror ? .01 : 0);
   out.push({l: presetLayout(p, mirror), c});
  }
 }
 out.sort((a, b) => a.c - b.c);
 const own = minePresets().filter(p => p.slides === slides && (!n || p.frames.length === n)).map(p => presetLayout(p));
 return [...out.map(o => o.l), ...own];
}
/** The best one-slide (or two-slide) preset for these photos; a current preset that still fits is kept. */
export function bestPreset(aspects: number[], slides: 1 | 2, style: SocialStyle, page: Page, prev?: SlideLayout): SlideLayout | undefined {
 const cur = getPreset(prev?.preset);
 if (cur && cur.slides === slides && cur.frames.length === aspects.length && aspects.length) return presetLayout(cur, !!prev?.mirror);
 return presetChoices(aspects, slides, style, page).find(l => !getPreset(l.preset)?.mine && getPreset(l.preset)!.frames.length === aspects.length);
}

// ---- Planning a post ----
/** Extra cost of a two-slide preset, by setting and style: about one pair a post sometimes, several often. */
const SPAN: Record<SocialSpan, Record<SocialStyle, number>> = {
 off: {editorial: Infinity, bold: Infinity, collage: Infinity},
 some: {editorial: -.15, bold: .2, collage: 0},
 more: {editorial: -.6, bold: -.4, collage: -.5},
};
export interface PresetPlan { layout: SlideLayout; photos: string[] }
export interface PresetPlanOptions { seed?: number; keepFirst?: boolean; keepLast?: boolean; span?: SocialSpan; page?: Page }

/**
 * Splits photos (already in post order) into `slides` slides and chooses a preset for each.
 * Dynamic programming over (slides used, photos used, previous preset): a preset costs less the
 * more the style likes it and the better its frames suit the photos' shapes; repeating the previous
 * slide's preset costs more; the first and last slides prefer one photo. Two-slide presets take two
 * slides and cost as much, plus what the span setting adds. Photos can be left out at a cost.
 * A two-slide preset gives a plan for each slide: the first holds the photos, the second none.
 */
export function planPresets(photos: {id: string}[], slides: number, style: SocialStyle, aspectOf: AspectOf, o: PresetPlanOptions = {}): PresetPlan[] {
 const K = photos.length;
 if (K <= 0 || slides <= 0) return [];
 const page = o.page ?? [108, 135];
 const list = PRESETS.filter(p => p.w && p.frames.length);
 const P = list.length, shapes = photos.map(p => shapeOf(aspectOf(p.id)));
 const spanCost = SPAN[o.span ?? 'some'][style];
 const frameShapes = list.map(p => slotShapes(p, page));
 // fit[p][i]: how badly preset p suits the photos starting at i.
 const fit = list.map((p, pi) => photos.map((_, i) => i + p.frames.length > K ? Infinity : assignShapes(frameShapes[pi], shapes.slice(i, i + p.frames.length)).cost));
 const skipCost = (i: number) => (o.keepFirst && i === 0) || (o.keepLast && i === K - 1) ? Infinity : .8;
 const solve = (n: number): PresetPlan[] | undefined => {
  const rng = random(o.seed ?? 1);
  const noise = Array.from({length: n}, () => list.map(() => rng() * .18));
  const cost = (pi: number, i: number, s: number, prev: number) => {
   const p = list[pi], k = p.frames.length, span = p.slides;
   let c = (1 - weight(p, style) + noise[s][pi]) * span + (span === 2 ? spanCost : 0) + fit[pi][i];
   if (prev === pi) c += p.id === 'bleed' && style === 'bold' ? .25 : .9;
   if (s === 0) c += k === 1 ? -.2 : .6;
   if (s + span === n && n > 1) c += k === 1 ? -.2 : k > 2 ? .3 : 0;
   return c;
  };
  const INF = Infinity, size = (n + 1) * (K + 1) * (P + 1);
  const f = new Float64Array(size).fill(INF), from = new Int32Array(size).fill(-1), via = new Int16Array(size).fill(-1);
  const at = (s: number, i: number, t: number) => (s * (K + 1) + i) * (P + 1) + t + 1;
  f[at(0, 0, -1)] = 0;
  const relax = (to: number, v: number, src: number, tpl: number) => {if (v < f[to]) {f[to] = v; from[to] = src; via[to] = tpl;}};
  for (let i = 0; i <= K; i++) for (let s = 0; s <= n; s++) for (let pt = -1; pt < P; pt++) {
   const here = at(s, i, pt), v = f[here];
   if (v === INF) continue;
   if (i < K) relax(at(s, i + 1, pt), v + skipCost(i), here, -1);
   if (s === n) continue;
   for (let pi = 0; pi < P; pi++) {
    const p = list[pi], k = p.frames.length;
    if (s + p.slides > n || (p.slides === 2 && spanCost === INF) || i + k > K) continue;
    // The cover stands alone on the first slide (a layout with more photos could move it further on).
    if (s === 0 && o.keepFirst && k > 1) continue;
    relax(at(s + p.slides, i + k, pi), v + cost(pi, i, s, pt), here, pi);
   }
  }
  let end = -1;
  for (let t = -1; t < P; t++) if (end < 0 || f[at(n, K, t)] < f[end]) end = at(n, K, t);
  if (f[end] === INF) return undefined;
  const steps: {p: Preset; i: number}[] = [];
  for (let cur = end; from[cur] >= 0; cur = from[cur]) {
   if (via[cur] < 0) continue;
   steps.unshift({p: list[via[cur]], i: Math.floor(from[cur] / (P + 1)) % (K + 1)});
  }
  // Asymmetric presets alternate sides each time they come back.
  const side = new Map<string, boolean>(), vary = random((o.seed ?? 1) * 7 + 3);
  const plans: PresetPlan[] = [];
  for (const st of steps) {
   const ids = photos.slice(st.i, st.i + st.p.frames.length).map(p => p.id);
   let mirror = false;
   if (!symmetric(st.p)) {mirror = side.has(st.p.id) ? !side.get(st.p.id) : vary() < .5; side.set(st.p.id, mirror);}
   if (st.p.slides === 2) plans.push({layout: presetLayout(st.p, mirror, 'start'), photos: ids}, {layout: presetLayout(st.p, mirror, 'end'), photos: []});
   else plans.push({layout: presetLayout(st.p, mirror), photos: ids});
  }
  return plans;
 };
 // Two-slide presets can stretch fewer photos over more slides; otherwise a slide needs a photo.
 for (let n = slides; n >= 1; n--) {
  const plans = n <= 2 * K ? solve(n) : undefined;
  if (plans) return plans;
 }
 return [];
}
