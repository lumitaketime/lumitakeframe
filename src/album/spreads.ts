// Spread layouts for albums in the spirit of editorial Instagram carousels: few photos, much white
// space, a single photo across both pages, a full-bleed page beside a quiet one. A spread layout is
// either one two-page preset (its frames may cross the fold) or a preset for each page, taken from
// the carousel presets in presets.ts, which fit any page shape. The planner gives each spread a
// layout and a share of the photos: the style decides which layouts it likes and how many photos a
// spread should hold, story breaks (long gaps in capture time) prefer to fall between spreads,
// neighbouring spreads look different, and photos go to frames of their own shape.
import type {Block, Defaults, Item, Photo, Rect, Spec, SpreadKind} from './model.ts';
import {block, leaf} from './model.ts';
import type {AspectOf} from './layout.ts';
import {random} from './autodesign.ts';
import {assignShapes, fitInside, getPreset, PRESETS, presetSlots, shapeOf, symmetric, takesPhotoShape, type Preset} from './presets.ts';
import {geometry} from './units.ts';

/** minimal: one or two photos a spread, white space; magazine: a few photos a spread, still airy. */
export type SpreadStyle = 'minimal' | 'magazine';
export interface SpreadLayout {
 /** A two-page preset across the spread. */
 pair?: string;
 /** Otherwise a preset on each page ('blank' leaves a page white); a single page uses left. */
 left?: string; right?: string;
 /** Mirrored two-page preset, or mirrored page presets. */
 mirror?: boolean;
}

/** How much each style likes a page preset or a two-page preset (0..1); missing: never planned. */
const LIKE: Record<string, [number, number]> = {
 blank: [.85, .35], bleed: [.8, .6], border: [.6, .55], fullheight: [.7, .7], port: [.6, .5], porttall: [.95, .8],
 land: [.7, .6], landlow: [.9, .8], fullwidth: [.5, .6], square: [.5, .5], duo: [.3, .7], stack: [.35, .7],
 stagger: [.25, .6], topbottom: [.15, .55], stackbleed: [.1, .4], trio: [.05, .6], grid4: [0, .4],
 pano: [.8, .7], wide: [.95, .8], widesmall: [.9, .7], bleedspan: [.85, .7], bleedspanplus: [.35, .7], wideoff: [.75, .6], twoport: [.6, .7], portbleed: [.7, .7], landport: [.45, .7],
 portland: [.45, .7], portland2: [.55, .7], landover: [.25, .6], overlap: [.2, .55], collage4: [0, .45], collage5: [0, .4],
};
const AT: Record<SpreadStyle, number> = {minimal: 0, magazine: 1};
const like = (id: string | undefined, style: SpreadStyle) => id ? LIKE[id]?.[AT[style]] ?? 0 : 0;
/** Photos a spread should hold, by style. */
export const PER_SPREAD: Record<SpreadStyle, number> = {minimal: 1.6, magazine: 3};

export const layoutId = (l: SpreadLayout) => l.pair ? `${l.pair}${l.mirror ? '~' : ''}` : `${l.left ?? '-'}|${l.right ?? '-'}${l.mirror ? '~' : ''}`;
export const layoutPresets = (l: SpreadLayout): Preset[] => (l.pair ? [l.pair] : [l.left, l.right]).map(id => getPreset(id)).filter((p): p is Preset => !!p);
/** Frames a layout holds. */
export const layoutFrames = (l: SpreadLayout) => layoutPresets(l).reduce((n, p) => n + p.frames.length, 0);
export function layoutName(l: SpreadLayout, lang: 'zh' | 'en'): string {
 if (l.pair) {const p = getPreset(l.pair); return p ? (l.mirror && p.flip ? p.flip[lang === 'zh' ? 0 : 1] : p[lang]) : l.pair;}
 const name = (id?: string) => {const p = getPreset(id); return p ? p[lang] : '';};
 return [name(l.left), name(l.right)].filter(Boolean).join(' ｜ ');
}

/** Every layout the planner may use for a spread (or a single page), with what the style thinks of it. */
export function spreadLayouts(kind: SpreadKind, style: SpreadStyle): {l: SpreadLayout; c: number}[] {
 const pages = PRESETS.filter(p => p.slides === 1 && LIKE[p.id] && like(p.id, style) > 0);
 if (kind !== 'spread') return pages.filter(p => p.frames.length).map(p => ({l: {left: p.id}, c: 1 - like(p.id, style)}));
 const out: {l: SpreadLayout; c: number}[] = [];
 for (const p of PRESETS.filter(p => p.slides === 2 && like(p.id, style) > 0)) for (const mirror of symmetric(p) ? [false] : [false, true])
  out.push({l: {pair: p.id, ...(mirror ? {mirror} : {})}, c: 2 * (1 - like(p.id, style)) - .15});
 for (const a of pages) for (const b of pages) {
  if (!a.frames.length && !b.frames.length) continue;
  const n = a.frames.length + b.frames.length;
  // Two busy pages side by side tire the eye; a white page beside one photo rests it.
  let c = (1 - like(a.id, style)) + (1 - like(b.id, style));
  if (a.frames.length > 1 && b.frames.length > 1) c += style === 'minimal' ? .8 : .25;
  if (a.id === b.id && a.frames.length === 1) c -= .2;
  if ((!a.frames.length || !b.frames.length) && n > 1) c += .3;
  // A full-bleed page beside a white one: the quiet spread minimal albums are made of.
  if (style === 'minimal' && n === 1 && (a.id === 'bleed' || b.id === 'bleed' || a.id === 'fullheight' || b.id === 'fullheight')) c -= .3;
  out.push({l: {left: a.id, right: b.id}, c});
 }
 return out;
}

type Slots = {rect: Rect; edge: boolean; p: Preset}[];
const slotCache = new Map<string, Slots>();
/** White space, from -1 (tight) through 0 (as the preset was drawn) to 1 (airy). */
export const SPACE_STEPS: [number, string, string][] = [[-.7, '緊密', 'Tight'], [0, '標準', 'Standard'], [.7, '寬鬆', 'Airy']];
/** How much the floating frames of a layout grow (tight) or shrink (airy) for an amount of white space. */
export const spaceScale = (space: number) => 2 ** (-Math.max(-1, Math.min(1, space)) * .34);
/**
 * Frames of a layout on a spread or single page of this spec, in fill order, in spread coordinates
 * (bleed included). space makes the white space tighter or airier: see spaceFrames.
 */
export function layoutSlots(l: SpreadLayout, spec: Spec, kind: SpreadKind, space = 0): Slots {
 const key = `${layoutId(l)}|${kind}|${spec.pageW}|${spec.pageH}|${spec.bleed}|${space.toFixed(2)}`;
 const hit = slotCache.get(key);
 if (hit && !layoutPresets(l).some(p => p.mine)) return hit.map(s => ({...s, rect: {...s.rect}}));
 const out = makeSlots(l, spec, kind, space);
 if (slotCache.size > 4000) slotCache.clear();
 slotCache.set(key, out);
 return out.map(s => ({...s, rect: {...s.rect}}));
}
const overlaps = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
/**
 * Tighter or airier white space on one page (or across a two-page layout): the frames that float in
 * white space grow or shrink together, each keeping its place in the free space (a photo set low
 * stays low), while frames that bleed stay as they are. Growing stops short of the page's edge and
 * of the bleeding frames, so a tight layout never runs into either.
 */
export function spaceFrames(slots: {rect: Rect; edge: boolean}[], page: Rect, space: number, min: number) {
 const free = slots.filter(s => !s.edge), fixed = slots.filter(s => s.edge);
 if (!free.length || Math.abs(space) < .01) return;
 const x0 = Math.min(...free.map(s => s.rect.x)), y0 = Math.min(...free.map(s => s.rect.y));
 const box = {x: x0, y: y0, w: Math.max(...free.map(s => s.rect.x + s.rect.w)) - x0, h: Math.max(...free.map(s => s.rect.y + s.rect.h)) - y0};
 const at = (span: number, from: number, size: number, lo: number) => span - size > 1e-6 ? (from - lo) / (span - size) : .5;
 const rx = at(page.w, box.x, box.w, page.x), ry = at(page.h, box.y, box.h, page.y);
 const moved = (f: number) => {
  const w = box.w * f, h = box.h * f, X = page.x + (page.w - w) * rx, Y = page.y + (page.h - h) * ry;
  return free.map(s => ({x: X + (s.rect.x - box.x) * f, y: Y + (s.rect.y - box.y) * f, w: s.rect.w * f, h: s.rect.h * f}));
 };
 const fits = (rs: Rect[]) => rs.every(r => r.x >= page.x + min - 1e-6 && r.y >= page.y + min - 1e-6 && r.x + r.w <= page.x + page.w - min + 1e-6 && r.y + r.h <= page.y + page.h - min + 1e-6
  && fixed.every(e => !overlaps(r, e.rect, min * .6)));
 let f = spaceScale(space);
 if (f > 1 && !fits(moved(f))) {
  // As tight as it goes: the largest scale that still fits.
  let lo = 1, hi = f;
  for (let i = 0; i < 14; i++) {const m = (lo + hi) / 2; if (fits(moved(m))) lo = m; else hi = m;}
  f = lo;
 }
 moved(f).forEach((r, i) => Object.assign(free[i].rect, r));
}
function makeSlots(l: SpreadLayout, spec: Spec, kind: SpreadKind, space = 0): Slots {
 const g = geometry(spec, kind), W = spec.pageW, H = spec.pageH, b = g.bleed;
 const out: Slots = [], min = Math.min(W, H) * .035;
 // Frames reaching an outer edge of the paper run on into the bleed; the fold is not an outer edge.
 const place = (p: Preset, mirror: boolean, x0: number, outerL: boolean, outerR: boolean, span: number) => {
  const here = presetSlots(p, W, H, mirror).map(s => ({rect: {...s.rect, x: x0 + s.rect.x, y: b + s.rect.y}, edge: s.edge}));
  spaceFrames(here, {x: x0, y: b, w: span, h: H}, space, min);
  for (const s of here) {
   const r = {...s.rect, x: s.rect.x - x0, y: s.rect.y - b}, e = .01;
   let x = x0 + r.x, w = r.w, y = b + r.y, h = r.h;
   if (r.x <= e && outerL) {x -= b; w += b;}
   if (r.x + r.w >= span - e && outerR) w += b;
   if (r.y <= e) {y -= b; h += b;}
   if (r.y + r.h >= H - e) h += b;
   out.push({rect: {x, y, w, h}, edge: s.edge, p});
  }
 };
 if (kind !== 'spread') {const p = getPreset(l.left ?? l.pair); if (p && p.slides === 1) place(p, !!l.mirror, b, true, true, W); return out;}
 if (l.pair) {const p = getPreset(l.pair); if (p) place(p, !!l.mirror, b, true, true, 2 * W); return out;}
 const [first, second] = l.mirror ? [l.right, l.left] : [l.left, l.right];
 const a = getPreset(first), c = getPreset(second);
 if (a) place(a, !!l.mirror, b, true, false, W);
 if (c) place(c, !!l.mirror, b + W, false, true, W);
 return out;
}

/** Photo blocks for a layout: photos go to frames of their shape (in order otherwise); floating frames take the photo's shape. */
export function layoutItems(l: SpreadLayout, photos: string[], spec: Spec, kind: SpreadKind, aspectOf: AspectOf, defaults: Defaults, space = 0): Item[] {
 const slots = layoutSlots(l, spec, kind, space);
 const ids = photos.filter(Boolean).slice(0, slots.length);
 const {map} = assignShapes(slots.map(s => shapeOf(s.rect.w / s.rect.h)), ids.map(id => shapeOf(aspectOf(id))));
 const d = {...defaults, spacing: 0, stroke: 0, radius: 0, shadow: {...defaults.shadow, opacity: 0}};
 const out: Block[] = [];
 slots.forEach((s, i) => {
  const id = map[i] >= 0 ? ids[map[i]] : '';
  if (!id) return;
  const rect = {...s.rect};
  if (takesPhotoShape(s.p, rect, s.edge, aspectOf(id))) fitInside(rect, aspectOf(id));
  const bl = block(rect, leaf(id), d, true);
  bl.ratio = 'original';
  out.push(bl);
 });
 return out;
}

/** How well a layout suits these photos: shapes that do not match cost a lot (a portrait cut into a wide band). */
function fitCost(l: SpreadLayout, shapes: string[], spec: Spec, kind: SpreadKind, hero: number): number {
 const slots = layoutSlots(l, spec, kind);
 if (slots.length !== shapes.length) return Infinity;
 const fs = slots.map(s => shapeOf(s.rect.w / s.rect.h));
 const {map, cost} = assignShapes(fs, shapes as ReturnType<typeof shapeOf>[]);
 let c = cost * 2.2;
 // The photo marked main should be the largest on its spread.
 if (hero >= 0) {
  const at = map.indexOf(hero), area = (r: Rect) => r.w * r.h;
  if (at >= 0 && slots.some((s, i) => i !== at && area(s.rect) > area(slots[at].rect) * 1.05)) c += .8;
 }
 return c;
}

/** Layouts for these photos on this spread, best first (mirrored twins included, only one of each look). */
export function spreadChoices(photos: Photo[], spec: Spec, kind: SpreadKind, style: SpreadStyle, aspectOf: AspectOf): SpreadLayout[] {
 const shapes = photos.map(p => shapeOf(aspectOf(p.id)));
 const hero = photos.findIndex(p => p.role === 'main');
 return spreadLayouts(kind, style)
  .filter(x => layoutFrames(x.l) === photos.length)
  .map(x => ({l: x.l, c: x.c + fitCost(x.l, shapes, spec, kind, hero)}))
  .filter(x => Number.isFinite(x.c))
  .sort((a, b) => a.c - b.c)
  .map(x => x.l);
}

export interface SpreadSlot { kind: SpreadKind; side?: 'left' | 'right' }
export interface PlannedSpread { kind: SpreadKind; side?: 'left' | 'right'; layout?: SpreadLayout; photos: Photo[] }

/**
 * Shares photos (in story order) among the slots and gives each a layout. Dynamic programming over
 * (slot, photos used): a spread costs what its best layout costs for its photos, plus the distance
 * from the style's photo count; a long gap in capture time just before a spread's first photo
 * lowers the cost, so chapters start on a new spread. Panoramas get a spread to themselves.
 * Then each spread takes its best layout that differs from the spread before.
 */
export function planSpreads(photos: Photo[], slots: SpreadSlot[], spec: Spec, style: SpreadStyle, aspectOf: AspectOf, seed = 1): PlannedSpread[] {
 const K = photos.length, n = slots.length;
 if (!n) return [];
 const rng = random(seed);
 const shapes = photos.map(p => shapeOf(aspectOf(p.id)));
 const target = PER_SPREAD[style];
 const time = (p: Photo) => p.taken ?? p.modified;
 const gap = (i: number) => i <= 0 || i >= K ? 0 : Math.min(1, Math.log1p(Math.max(0, time(photos[i]) - time(photos[i - 1])) / 60000) / Math.log1p(180));
 const table = new Map<string, {l: SpreadLayout; c: number}[]>();
 const layouts = (kind: SpreadKind) => {
  let t = table.get(kind);
  if (!t) {t = spreadLayouts(kind, style); table.set(kind, t);}
  return t;
 };
 const maxK = Math.min(8, K);
 // best[s][i][k]: cost of slot s holding photos i..i+k-1 with its best layout.
 const memo = new Map<string, number>();
 const spreadCost = (s: number, i: number, k: number) => {
  const key = `${slots[s].kind}:${i}:${k}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const part = photos.slice(i, i + k), sh = shapes.slice(i, i + k);
  const pano = part.findIndex(p => p.role === 'panorama');
  let best = Infinity;
  if (k === 0) best = 2.5;
  else if (pano >= 0 && (k > 1 || slots[s].kind !== 'spread')) best = Infinity;
  else if (pano >= 0) best = 0;
  else {
   const hero = part.findIndex(p => p.role === 'main');
   for (const x of layouts(slots[s].kind)) {
    if (layoutFrames(x.l) !== k) continue;
    const c = x.c + fitCost(x.l, sh, spec, slots[s].kind, hero);
    if (c < best) best = c;
   }
  }
  const per = slots[s].kind === 'spread' ? target : Math.max(1, target / 2);
  const v = best + .35 * (k - per) ** 2 / Math.max(1, per);
  memo.set(key, v);
  return v;
 };
 const INF = Infinity;
 const f: number[][] = Array.from({length: n + 1}, () => Array(K + 1).fill(INF));
 const from: number[][] = Array.from({length: n + 1}, () => Array(K + 1).fill(-1));
 f[0][0] = 0;
 // With fewer photos than slots, some spreads stay empty; otherwise every spread holds a photo.
 const lo = K >= n ? 1 : 0;
 // Photos of one group (G) share a spread: no spread may start inside a group.
 const inGroup = (i: number) => i > 0 && i < K && !!photos[i].group && photos[i].group === photos[i - 1].group;
 for (let s = 0; s < n; s++) for (let i = 0; i <= K; i++) {
  if (f[s][i] === INF) continue;
  for (let k = lo; k <= maxK && i + k <= K; k++) {
   if (k && inGroup(i + k)) continue;
   const v = f[s][i] + spreadCost(s, i, k) - (k ? .9 * gap(i) : 0);
   if (v < f[s + 1][i + k]) {f[s + 1][i + k] = v; from[s + 1][i + k] = i;}
  }
 }
 const counts: number[] = [];
 if (f[n][K] === INF) {
  // Too many photos for the pages: spread them evenly.
  for (let s = 0; s < n; s++) counts.push(Math.floor(K * (s + 1) / n) - Math.floor(K * s / n));
 } else {
  let i = K;
  for (let s = n; s > 0; s--) {const j = from[s][i]; counts.unshift(i - j); i = j;}
 }
 const out: PlannedSpread[] = [];
 let at = 0, prev = '', prev2 = '';
 const mirrorOf = new Map<string, boolean>(), uses = new Map<string, number>();
 for (let s = 0; s < n; s++) {
  const part = photos.slice(at, at + counts[s]);
  at += counts[s];
  const slot = slots[s];
  let layout: SpreadLayout | undefined;
  if (part.length === 1 && part[0].role === 'panorama' && slot.kind === 'spread') layout = {pair: 'pano'};
  else if (part.length) {
   const sh = part.map(p => shapeOf(aspectOf(p.id))), hero = part.findIndex(p => p.role === 'main');
   const ranked = layouts(slot.kind).filter(x => layoutFrames(x.l) === part.length)
    .map(x => ({l: x.l, c: x.c + fitCost(x.l, sh, spec, slot.kind, hero) + rng() * .3 + .22 * (uses.get(layoutId({...x.l, mirror: false})) ?? 0)}))
    .filter(x => Number.isFinite(x.c)).sort((a, b) => a.c - b.c);
   const base = (l: SpreadLayout) => layoutId({...l, mirror: false});
   const pick = ranked.find(x => base(x.l) !== prev && base(x.l) !== prev2) ?? ranked.find(x => base(x.l) !== prev) ?? ranked[0];
   if (pick) {
    layout = {...pick.l};
    // A look that comes back turns to the other side.
    const id = base(layout);
    const asym = layoutPresets(layout).some(p => !symmetric(p)) || (!layout.pair && layout.left !== layout.right);
    if (asym) {const m = mirrorOf.has(id) ? !mirrorOf.get(id) : rng() < .5; mirrorOf.set(id, m); layout.mirror = m || undefined;}
    prev2 = prev; prev = id; uses.set(id, (uses.get(id) ?? 0) + 1);
   }
  }
  out.push({kind: slot.kind, side: slot.side, layout, photos: part});
 }
 return out;
}
