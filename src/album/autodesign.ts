// Automatic album design: picks photos, splits them into spreads at natural breaks in
// the story, and searches slicing layouts that fit each page.
import type {Block, Defaults, Design, Item, Leaf, Node, Photo, Ratio, Rect, Spec, Spread, SpreadKind} from './model.ts';
import {baseDefaults, block, leaf, spread as makeSpread, uid} from './model.ts';
import {leaves, normalize, ratioAspect, rebalance, type AspectOf} from './layout.ts';
import {bleedArea, bookKinds, designArea, geometry} from './units.ts';
import {layoutItems, PER_SPREAD, planSpreads, spreadChoices, type SpreadLayout, type SpreadStyle} from './spreads.ts';

export function random(seed: number) {
 let a = seed >>> 0 || 1;
 return () => {
  a = (a + 0x6D2B79F5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
 };
}
export type Rng = () => number;
export function shuffle<T>(list: T[], rng: Rng): T[] {
 const a = list.slice();
 for (let i = a.length - 1; i > 0; i--) {const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]];}
 return a;
}

/** minimal and magazine use the spread layouts of spreads.ts (few photos, white space); the others fill pages. */
export type Style = 'minimal' | 'magazine' | 'clean' | 'bold' | 'mixed';
export const presetStyle = (s: Style): s is SpreadStyle => s === 'minimal' || s === 'magazine';
export interface PhotoFilter { minRating: number; favorites: boolean; tag: string; unused: boolean }
export interface WizardOptions {
 filter: PhotoFilter; order: 'date' | 'name' | 'custom'; ratio: Ratio;
 /** Page count, or 0 to choose from the photo count. */
 pages: number; min: number; max: number; style: Style; spacing: number; seed: number;
 /** White space, -1 (tight) to 1 (airy): the spread layouts' frames grow or shrink; classic pages get narrower or wider margins. */
 space?: number;
}
export const defaultWizard = (): WizardOptions => ({filter: {minRating: 0, favorites: false, tag: '', unused: false}, order: 'date', ratio: 'original', pages: 0, min: 2, max: 6, style: 'minimal', spacing: 4, seed: 1, space: 0});
/** The page margin classic pages get for an amount of white space. */
export const marginFor = (buffer: number, space = 0) => buffer * 2 ** Math.max(-1, Math.min(1, space));
/** Photos a spread holds on average in each style. */
export const perSpread = (o: Pick<WizardOptions, 'style' | 'min' | 'max'>) => presetStyle(o.style) ? PER_SPREAD[o.style] : (Math.min(o.min, o.max) + Math.max(o.min, o.max)) / 2;
/** How many photos the smart pick takes from a pool when the page count is left to it. */
export function smartCount(pool: number, style: Style): number {
 if (pool <= 12) return pool;
 const share = style === 'minimal' ? .35 : style === 'magazine' ? .5 : .75;
 return Math.min(pool, Math.max(12, Math.min(220, Math.round(pool * share))));
}

export function sortPhotos(photos: Photo[], order: 'date' | 'name' | 'custom'): Photo[] {
 const byName = (a: Photo, b: Photo) => a.name.localeCompare(b.name, undefined, {numeric: true});
 if (order === 'name') return photos.slice().sort(byName);
 if (order === 'custom') return photos.slice().sort((a, b) => a.order - b.order);
 return photos.slice().sort((a, b) => (a.taken ?? a.modified) - (b.taken ?? b.modified) || byName(a, b));
}
export function selectPhotos(photos: Photo[], f: PhotoFilter, used: Set<string> = new Set()): Photo[] {
 return photos.filter(p => p.rating >= f.minRating && (!f.favorites || p.favorite) && (!f.tag || p.tags.includes(f.tag)) && (!f.unused || !used.has(p.id)));
}

interface Unit { photos: Photo[]; time: number; pano: boolean }
/** Group members travel together; panoramas get their own spread. */
export function makeUnits(ordered: Photo[]): Unit[] {
 const units: Unit[] = [], groups = new Map<string, Unit>();
 for (const p of ordered) {
  const time = p.taken ?? p.modified;
  if (p.role === 'panorama') {units.push({photos: [p], time, pano: true}); continue;}
  if (p.group) {
   const g = groups.get(p.group);
   if (g) {g.photos.push(p); continue;}
   const u = {photos: [p], time, pano: false};
   groups.set(p.group, u); units.push(u); continue;
  }
  units.push({photos: [p], time, pano: false});
 }
 return units;
}

/**
 * Splits units into slots of the given capacities (1 = single page, 2 = spread), preferring
 * breaks at large gaps in capture time and counts close to the target.
 */
export function segment(counts: number[], times: number[], capacity: number[], min: number, max: number): number[][] {
 const n = counts.length, s = capacity.length;
 if (!s) return [];
 if (!n) return capacity.map(() => []);
 const total = counts.reduce((a, b) => a + b, 0), capTotal = capacity.reduce((a, b) => a + b, 0);
 const gapScore = (i: number) => i <= 0 || i >= n ? 0 : Math.min(1, Math.log1p(Math.max(0, times[i] - times[i - 1]) / 60000) / Math.log1p(180));
 const prefix = [0];
 for (const c of counts) prefix.push(prefix[prefix.length - 1] + c);
 const INF = 1e18;
 const cost: number[][] = Array.from({length: s + 1}, () => Array(n + 1).fill(INF));
 const from: number[][] = Array.from({length: s + 1}, () => Array(n + 1).fill(-1));
 cost[0][0] = 0;
 for (let k = 1; k <= s; k++) {
  const cap = capacity[k - 1], target = total / capTotal * cap;
  const lo = cap === 1 ? Math.max(1, Math.floor(min / 2)) : min, hi = cap === 1 ? Math.max(1, Math.ceil(max / 2)) : max;
  for (let i = 1; i <= n; i++) {
   for (let j = i - 1; j >= 0; j--) {
    const c = prefix[i] - prefix[j];
    if (c > hi && i - j > 1) break;
    if (c < lo && j > 0) continue;
    if (cost[k - 1][j] >= INF) continue;
    // Deviation is relative to the target, so a clear break in the story outweighs an uneven count.
    const v = cost[k - 1][j] + (c - target) ** 2 / Math.max(1, target) - 3 * gapScore(j) + (c < lo ? 6 * (lo - c) : 0) + (c > hi ? 6 * (c - hi) : 0);
    if (v < cost[k][i]) {cost[k][i] = v; from[k][i] = j;}
   }
  }
 }
 if (cost[s][n] >= INF) {
  // Too few photos for the slots: spread them evenly and leave the rest empty.
  const out: number[][] = capacity.map(() => []);
  for (let i = 0; i < n; i++) out[Math.min(s - 1, Math.floor(i * Math.min(s, n) / n))].push(i);
  return out;
 }
 const out: number[][] = [];
 let i = n;
 for (let k = s; k > 0; k--) {
  const j = from[k][i];
  out.unshift(Array.from({length: i - j}, (_, x) => j + x));
  i = j;
 }
 return out;
}

/** A light tree over photo indexes used while searching. */
type T = number | {d: 'row' | 'col'; k: T[]};
function affine(t: T, a: number[], gap: number): {a: number; b: number} {
 if (typeof t === 'number') return {a: a[t], b: 0};
 const parts = t.k.map(x => affine(x, a, gap)), gaps = (t.k.length - 1) * gap;
 if (t.d === 'row') return {a: parts.reduce((s, p) => s + p.a, 0), b: parts.reduce((s, p) => s + p.b, 0) + gaps};
 const A = 1 / parts.reduce((s, p) => s + 1 / p.a, 0);
 return {a: A, b: A * (parts.reduce((s, p) => s + p.b / p.a, 0) - gaps)};
}
function areas(t: T, a: number[], gap: number, w: number, h: number, out: number[]) {
 if (typeof t === 'number') {out[t] = w * h; return;}
 const parts = t.k.map(x => affine(x, a, gap));
 t.k.forEach((x, i) => t.d === 'row' ? areas(x, a, gap, parts[i].a * h + parts[i].b, h, out) : areas(x, a, gap, w, (w - parts[i].b) / parts[i].a, out));
}
function flatten(t: T): T {
 if (typeof t === 'number') return t;
 const k: T[] = [];
 for (const x of t.k.map(flatten)) {if (typeof x !== 'number' && x.d === t.d) k.push(...x.k); else k.push(x);}
 return {d: t.d, k};
}
const key = (t: T): string => typeof t === 'number' ? String(t) : t.d[0] + '(' + t.k.map(key).join(',') + ')';
function enumerate(lo: number, hi: number): T[] {
 if (hi - lo === 1) return [lo];
 const out: T[] = [];
 for (let m = lo + 1; m < hi; m++) for (const a of enumerate(lo, m)) for (const b of enumerate(m, hi)) for (const d of ['row', 'col'] as const) out.push({d, k: [a, b]});
 return out;
}
function sample(lo: number, hi: number, rng: Rng): T {
 if (hi - lo === 1) return lo;
 const m = lo + 1 + Math.floor(rng() * (hi - lo - 1));
 return {d: rng() < .5 ? 'row' : 'col', k: [sample(lo, m, rng), sample(m, hi, rng)]};
}

export interface Candidate { tree: T; score: number; rect: Rect }
let memo: Map<string, Candidate[]> | undefined;
/** Runs fn with layout candidates cached by photo shapes and area, for designing the same photos many ways. */
export function cached<R>(fn: () => R): R {
 const prev = memo;
 memo = new Map();
 try {return fn();} finally {memo = prev;}
}
/** Layout candidates for photos in order, best first. hero marks a photo that should be largest. */
export function candidates(aspects: number[], area: Rect, gap: number, rng: Rng, hero = -1, limit = 24): Candidate[] {
 const n = aspects.length;
 if (!n) return [];
 const mkey = memo ? `${aspects.map(a => a.toFixed(4)).join(',')}|${area.x.toFixed(2)},${area.y.toFixed(2)},${area.w.toFixed(2)},${area.h.toFixed(2)}|${gap}|${hero}` : '';
 const hit = memo?.get(mkey);
 if (hit) return hit.slice(0, limit);
 const list = search(aspects, area, gap, rng, hero, memo ? Math.max(limit, 24) : limit);
 memo?.set(mkey, list);
 return list.slice(0, limit);
}
function search(aspects: number[], area: Rect, gap: number, rng: Rng, hero: number, limit: number): Candidate[] {
 const n = aspects.length;
 const trees = n <= 6 ? enumerate(0, n) : Array.from({length: 1400}, () => sample(0, n, rng));
 const seen = new Map<string, Candidate>();
 for (const raw of trees) {
  const tree = flatten(raw), k = key(tree);
  if (seen.has(k)) continue;
  const f = affine(tree, aspects, gap);
  let h = area.h, w = f.a * h + f.b;
  if (w > area.w) {w = area.w; h = (w - f.b) / f.a;}
  if (w <= 0 || h <= 0) continue;
  const ar: number[] = [];
  areas(tree, aspects, gap, w, h, ar);
  const max = Math.max(...ar), min = Math.min(...ar);
  if (min <= 0) continue;
  let score = (w * h) / (area.w * area.h) * Math.pow(min / max, .22);
  if (hero >= 0) score *= Math.pow(ar[hero] / max, 2);
  // A little noise keeps repeated designs from looking identical.
  score *= 1 + (rng() - .5) * .04;
  seen.set(k, {tree, score, rect: {x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h}});
 }
 return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
function toNode(t: T, ls: Leaf[]): Node {
 if (typeof t === 'number') return ls[t];
 return {t: 'split', id: uid(), dir: t.d, kids: t.k.map(x => toNode(x, ls)), w: t.k.map(() => 1)};
}

export interface PageOptions { ratio: Ratio; spacing: number; defaults: Defaults; style: 'clean' | 'bold' }
/** Places photos on one area; clean tightens the frame around the photos, bold fills it. */
export function designBlock(photos: Photo[], area: Rect, opts: PageOptions, aspectOf: AspectOf, pick: (c: Candidate[]) => Candidate | undefined, rng: Rng, hero = -1): Block | undefined {
 if (!photos.length) return undefined;
 const aspects = photos.map(p => ratioAspect(opts.ratio, aspectOf(p.id)));
 const choice = pick(candidates(aspects, area, opts.spacing, rng, hero));
 const ls = photos.map(p => leaf(p.id));
 const b = block(area, choice ? toNode(choice.tree, ls) : ls[0], {...opts.defaults, spacing: opts.spacing});
 b.ratio = opts.ratio;
 b.root = normalize(b.root);
 rebalance(b, aspectOf, opts.style === 'clean');
 return b;
}

/** Picks the best candidate, or one of the strongest few with some variety. */
export function picker(rng: Rng, variety = 0): (c: Candidate[]) => Candidate | undefined {
 return c => {
  if (!c.length) return undefined;
  if (!variety) return c[0];
  const top = c.filter(x => x.score >= c[0].score * (1 - .18 * variety)).slice(0, 3 + Math.round(variety * 5));
  return top[Math.floor(rng() * top.length)];
 };
}

export interface SpreadPlan { photos: Photo[]; style: 'clean' | 'bold'; variety: number; seed: number; split?: number; hero?: boolean }
/** Designs one spread or single page. */
export function designSpread(target: Spread, spec: Spec, plan: SpreadPlan, opts: {ratio: Ratio; spacing: number; defaults: Defaults}, aspectOf: AspectOf): Item[] {
 const rng = random(plan.seed), pick = picker(rng, plan.variety);
 const g = geometry(spec, target.kind);
 const photos = plan.photos, page = {ratio: opts.ratio, spacing: opts.spacing, defaults: opts.defaults, style: plan.style};
 const items: Item[] = [];
 if (!photos.length) return items;
 const add = (b?: Block) => {if (b) items.push(b);};
 const fullBleed = (p: Photo, area: Rect) => {
  const b = block(area, leaf(p.id), {...opts.defaults, spacing: opts.spacing, stroke: 0, radius: 0, shadow: {...opts.defaults.shadow, opacity: 0}});
  b.ratio = 'original';
  return b;
 };
 const pano = photos.find(p => p.role === 'panorama');
 if (pano && target.kind === 'spread') {
  items.push(fullBleed(pano, {x: 0, y: 0, w: g.w, h: g.h}));
  return items;
 }
 if (g.pages.length === 1) {
  const area = designArea(spec, g.pages[0]);
  if (plan.style === 'bold' && photos.length === 1) items.push(fullBleed(photos[0], bleedArea(spec, g.pages[0])));
  else add(designBlock(photos, area, page, aspectOf, pick, rng, heroIndex(photos)));
  return items;
 }
 const [left, right] = g.pages;
 const la = designArea(spec, left, g.fold), ra = designArea(spec, right, g.fold);
 const k = photos.length;
 if (k === 1) {
  const p = photos[0], side = rng() < .5 ? left : right, area = side === left ? la : ra;
  if (plan.style === 'bold') items.push(fullBleed(p, bleedArea(spec, side, g.fold)));
  else add(designBlock([p], area, page, aspectOf, pick, rng));
  return items;
 }
 const heroAt = heroIndex(photos);
 const wantHero = plan.hero ?? (heroAt >= 0 || (plan.style === 'bold' && k >= 3 && rng() < .55));
 if (wantHero) {
  const hi = heroAt >= 0 ? heroAt : strongest(photos);
  const hero = photos[hi], rest = photos.filter((_, i) => i !== hi);
  const heroLeft = plan.split !== undefined ? plan.split === 0 : hi < k / 2;
  const heroPage = heroLeft ? left : right, restArea = heroLeft ? ra : la;
  if (plan.style === 'bold') items.push(fullBleed(hero, bleedArea(spec, heroPage, g.fold)));
  else add(designBlock([hero], heroLeft ? la : ra, page, aspectOf, pick, rng));
  add(designBlock(rest, restArea, page, aspectOf, pick, rng));
  return items;
 }
 let best: {score: number; m: number} = {score: -1, m: Math.ceil(k / 2)};
 const from = Math.max(1, Math.floor(k / 2) - 2), to = Math.min(k - 1, Math.ceil(k / 2) + 2);
 if (plan.split !== undefined && plan.split > 0 && plan.split < k) best.m = plan.split;
 else for (let m = from; m <= to; m++) {
  const a = candidates(photos.slice(0, m).map(p => ratioAspect(opts.ratio, aspectOf(p.id))), la, opts.spacing, rng, -1, 1)[0];
  const b = candidates(photos.slice(m).map(p => ratioAspect(opts.ratio, aspectOf(p.id))), ra, opts.spacing, rng, -1, 1)[0];
  const score = ((a?.score ?? 0) + (b?.score ?? 0)) * (1 - Math.abs(m - k / 2) * .06);
  if (score > best.score) best = {score, m};
 }
 add(designBlock(photos.slice(0, best.m), la, page, aspectOf, pick, rng));
 add(designBlock(photos.slice(best.m), ra, page, aspectOf, pick, rng));
 return items;
}
const heroIndex = (photos: Photo[]) => photos.findIndex(p => p.role === 'main');
function strongest(photos: Photo[]): number {
 let best = 0;
 photos.forEach((p, i) => {if (p.rating > photos[best].rating || (p.rating === photos[best].rating && p.favorite && !photos[best].favorite)) best = i;});
 return best;
}

export interface AutoResult { spreads: Spread[]; cover?: Spread; used: number }
/** Designs a whole book, from the photos the options select or from a list already chosen and ordered. */
export function autoDesign(all: Photo[], spec: Spec, o: WizardOptions, aspectOf: AspectOf, defaults: Defaults = baseDefaults(), used?: Set<string>, chosen?: Photo[]): AutoResult {
 const rng = random(o.seed);
 let ordered = chosen ? chosen.slice() : sortPhotos(selectPhotos(all, o.filter, used), o.order);
 const coverPhoto = ordered.find(p => p.role === 'cover');
 let cover: Spread | undefined;
 if (coverPhoto && spec.cover) {
  cover = coverSpread(coverPhoto, spec, defaults);
 } else if (coverPhoto) {
  ordered = [coverPhoto, ...ordered.filter(p => p !== coverPhoto)];
 }
 const units = makeUnits(ordered);
 const panos = units.filter(u => u.pano), rest = units.filter(u => !u.pano);
 const min = Math.max(1, Math.min(o.min, o.max)), max = Math.max(o.min, o.max, 1);
 const restCount = rest.reduce((s, u) => s + u.photos.length, 0);
 let kinds: {kind: SpreadKind; side?: 'left' | 'right'}[];
 if (o.pages > 0) kinds = bookKinds(spec.start, o.pages);
 else {
  const per = presetStyle(o.style) ? PER_SPREAD[o.style] : (min + max) / 2;
  const spreads = Math.max(1, Math.ceil(restCount / per)) + panos.length;
  kinds = bookKinds(spec.start, spreads * 2 + (spec.start === 'right' ? 2 : 0));
 }
 if (presetStyle(o.style)) {
  // Panoramas stay in story order and get a spread to themselves from the planner; a cover photo without a cover leads.
  const all = units.flatMap(u => u.photos);
  const plan = planSpreads(all, kinds, spec, o.style, aspectOf, o.seed);
  const spreads = plan.map(p => {
   const s = makeSpread(p.kind, p.side);
   if (p.layout) s.items = layoutItems(p.layout, p.photos.map(x => x.id), spec, p.kind, aspectOf, defaults, o.space ?? 0);
   return s;
  });
  return {spreads, cover, used: plan.reduce((n, p) => n + p.photos.length, 0)};
 }
 // Classic pages: white space sets how far the photos keep from the page edge.
 if (o.space) spec = {...spec, buffer: marginFor(spec.buffer, o.space)};
 // Panoramas take whole spreads; place them among the regular ones by capture time.
 const regularSlots = kinds.map((k, i) => ({...k, i}));
 const panoSlots = Math.min(panos.length, regularSlots.filter(k => k.kind === 'spread').length - 1);
 const slots = regularSlots.slice();
 const panoUnits = panos.slice(0, Math.max(0, panoSlots));
 const extraPanos = panos.slice(panoUnits.length);
 const normal = [...rest, ...extraPanos.map(u => ({...u, pano: false}))].sort((a, b) => a.time - b.time);
 const fillSlots = slots.slice(0, slots.length - panoUnits.length);
 const caps = fillSlots.map(s => s.kind === 'single' ? 1 : 2);
 const parts = segment(normal.map(u => u.photos.length), normal.map(u => u.time), caps, min, max);
 interface Planned {kind: SpreadKind; side?: 'left' | 'right'; photos: Photo[]; time: number}
 const planned: Planned[] = fillSlots.map((s, i) => {
  const ph = parts[i].flatMap(x => normal[x].photos);
  return {kind: s.kind, side: s.side, photos: ph, time: ph.length ? Math.min(...ph.map(p => p.taken ?? p.modified)) : Infinity};
 });
 for (const u of panoUnits) {
  let at = planned.findIndex((p, i) => i > 0 && p.kind === 'spread' && p.time > u.time);
  if (at < 0) at = planned.length - (planned[planned.length - 1]?.kind === 'single' ? 1 : 0);
  planned.splice(at, 0, {kind: 'spread', photos: u.photos, time: u.time});
 }
 const spreads = planned.map((p, i) => {
  const s = makeSpread(p.kind, p.side);
  const style: 'clean' | 'bold' = o.style === 'mixed' ? (rng() < .4 ? 'bold' : 'clean') : o.style === 'bold' ? 'bold' : 'clean';
  s.items = designSpread(s, spec, {photos: p.photos, style, variety: .5, seed: Math.floor(rng() * 1e9) + i}, {ratio: o.ratio, spacing: o.spacing, defaults}, aspectOf);
  return s;
 });
 return {spreads, cover, used: planned.reduce((n, p) => n + p.photos.length, 0)};
}

/** A cover with this photo across its front. */
function coverSpread(p: Photo, spec: Spec, defaults: Defaults): Spread {
 const cover = makeSpread('cover');
 const g = geometry(spec, 'cover'), front = g.pages[1];
 cover.items.push(block({x: front.x, y: 0, w: g.w - front.x, h: g.h}, leaf(p.id), {...defaults, stroke: 0, radius: 0}));
 return cover;
}

/** A planned book: photos per spread in reading order, the photo leading each, and the cover. */
export interface BookPlan { spreads: {photos: Photo[]; lead?: string}[]; cover?: Photo }
/**
 * Lays out a book someone else planned (an AI service, or any editor): every planned spread becomes one
 * spread with exactly its photos, its lead photo the largest. A book that starts on a right-hand
 * page puts the first entry on that single page and the last on the closing left-hand page. The
 * look decides the layouts, as in autoDesign.
 */
export function designFromPlan(plan: BookPlan, spec: Spec, o: WizardOptions, aspectOf: AspectOf, defaults: Defaults = baseDefaults()): AutoResult {
 const rng = random(o.seed);
 const parts = plan.spreads.filter(s => s.photos.length);
 const n = parts.length;
 const kinds: {kind: SpreadKind; side?: 'left' | 'right'}[] = parts.map((_, i) =>
  spec.start === 'right' && n > 1 && i === 0 ? {kind: 'single', side: 'right'} : spec.start === 'right' && n > 1 && i === n - 1 ? {kind: 'single', side: 'left'} : {kind: 'spread'});
 const classicSpec = !presetStyle(o.style) && o.space ? {...spec, buffer: marginFor(spec.buffer, o.space)} : spec;
 let prev = '';
 const spreads = parts.map((part, i) => {
  const k = kinds[i], s = makeSpread(k.kind, k.side);
  // The lead photo is the one marked main for the layout; other main marks give way to it.
  const photos = part.photos.map(p => part.lead ? {...p, role: p.id === part.lead ? 'main' as const : p.role === 'main' ? undefined : p.role} : p);
  const ids = photos.map(p => p.id);
  if (presetStyle(o.style)) {
   if (photos.length === 1 && photos[0].role === 'panorama' && k.kind === 'spread') {
    s.items = layoutItems({pair: 'pano'}, ids, spec, k.kind, aspectOf, defaults, o.space ?? 0);
    prev = 'pano';
    return s;
   }
   const choices = spreadChoices(photos, spec, k.kind, o.style, aspectOf);
   const base = (l: SpreadLayout) => `${l.pair ?? ''}|${l.left ?? ''}|${l.right ?? ''}`;
   // The best layout that is not the one just used; a near tie goes either way.
   const fresh = choices.filter(l => base(l) !== prev);
   const pick = fresh[fresh.length > 1 && rng() < .3 ? 1 : 0] ?? choices[0];
   if (pick) {
    s.items = layoutItems(pick, ids, spec, k.kind, aspectOf, defaults, o.space ?? 0);
    prev = base(pick);
    return s;
   }
  }
  // Classic looks, and spreads holding more photos than any preset layout. The lead takes a page
  // to itself on about half the busy spreads, so the book does not repeat one pattern.
  const style: 'clean' | 'bold' = o.style === 'bold' ? 'bold' : o.style === 'mixed' ? (rng() < .4 ? 'bold' : 'clean') : 'clean';
  s.items = designSpread(s, classicSpec, {photos, style, variety: .5, seed: Math.floor(rng() * 1e9) + i, hero: part.lead ? photos.length <= 3 || rng() < .55 : undefined}, {ratio: o.ratio, spacing: o.spacing, defaults}, aspectOf);
  prev = '';
  return s;
 });
 const cover = plan.cover && spec.cover ? coverSpread(plan.cover, spec, defaults) : undefined;
 return {spreads, cover, used: parts.reduce((t, p) => t + p.photos.length, 0)};
}

/** Alternative arrangements for the photos already on a spread. */
export function alternatives(target: Spread, spec: Spec, photos: Photo[], opts: {ratio: Ratio; spacing: number; defaults: Defaults}, aspectOf: AspectOf, count = 12, seed = Date.now()): Item[][] {
 const out: Item[][] = [], seen = new Set<string>();
 const rng = random(seed);
 // A few airy layouts first (one photo across both pages, a photo beside a white page).
 if (target.kind !== 'cover' && photos.length <= 8) for (const style of ['minimal', 'magazine'] as const)
  for (const l of spreadChoices(photos, spec, target.kind, style, aspectOf).slice(0, 2)) {
   const items = layoutItems(l, photos.map(p => p.id), spec, target.kind, aspectOf, opts.defaults);
   const sig = items.map(it => it.t === 'block' ? `${Math.round(it.x)},${Math.round(it.y)},${Math.round(it.w)},${Math.round(it.h)}:${sigNode(it.root)}` : '').join('|');
   if (items.length && !seen.has(sig)) {seen.add(sig); out.push(items);}
  }
 const variants: SpreadPlan[] = [];
 const k = photos.length;
 for (const style of ['clean', 'bold'] as const) {
  variants.push({photos, style, variety: 0, seed: 1});
  if (k >= 2 && target.kind === 'spread') for (let m = 1; m < k; m++) variants.push({photos, style, variety: .3, seed: m * 7, split: m, hero: false});
  if (k >= 2 && target.kind === 'spread') {variants.push({photos, style, variety: .4, seed: 3, hero: true, split: 0}); variants.push({photos, style, variety: .4, seed: 5, hero: true, split: 1});}
 }
 for (let i = 0; i < 30; i++) variants.push({photos, style: rng() < .5 ? 'clean' : 'bold', variety: 1, seed: Math.floor(rng() * 1e9)});
 for (const v of variants) {
  if (out.length >= count) break;
  const items = designSpread(target, spec, v, opts, aspectOf);
  const sig = items.map(it => it.t === 'block' ? `${Math.round(it.x)},${Math.round(it.y)},${Math.round(it.w)},${Math.round(it.h)}:${sigNode(it.root)}` : '').join('|');
  if (seen.has(sig)) continue;
  seen.add(sig);
  out.push(items);
 }
 return out;
}
const sigNode = (n: Node): string => n.t === 'leaf' ? 'L' : n.dir[0] + '(' + n.kids.map(sigNode).join(',') + ')';

/** Photos on a spread in reading order. */
export function spreadPhotos(s: Spread): string[] {
 const blocks = s.items.filter((i): i is Block => i.t === 'block');
 // A post slide keeps its photos in story order (the order it was laid out in); a mirrored
 // slide puts the first photo on the right, so reading left to right would swap them.
 // Empty frames of a ready-made layout hold no photo yet.
 return (s.slide ? blocks : blocks.slice().sort((a, b) => a.x - b.x || a.y - b.y)).flatMap(b => leaves(b.root).map(l => l.photo)).filter(Boolean);
}
/** Randomly reassigns photos among the spread's frames and refits each block. */
export function shuffleImages(s: Spread, aspectOf: AspectOf, rng: Rng) {
 const blocks = s.items.filter((i): i is Block => i.t === 'block');
 const ls = blocks.flatMap(b => leaves(b.root));
 if (ls.length < 2) return;
 let ids = ls.map(l => l.photo);
 for (let tries = 0; tries < 5; tries++) {const next = shuffle(ids, rng); if (next.some((v, i) => v !== ids[i])) {ids = next; break;}}
 ls.forEach((l, i) => {l.photo = ids[i]; l.cx = l.cy = .5; l.zoom = 1;});
 for (const b of blocks) rebalance(b, aspectOf, false);
}
/** Mirrors a spread horizontally. */
export function flipSpread(s: Spread, width: number) {
 for (const it of s.items) {
  it.x = width - it.x - it.w;
  if (it.t === 'block') mirror(it.root);
 }
 for (const n of s.notes) n.x = width - n.x;
}
function mirror(n: Node) { if (n.t === 'split') {if (n.dir === 'row') {n.kids.reverse(); n.w.reverse();} n.kids.forEach(mirror);} }

/** Fits existing items into a new spec after a resize. Returns items that no longer fit. */
export function resizeDesign(design: Design, next: Spec, aspectOf: AspectOf): number {
 let removed = 0;
 const old = design.spec;
 const map = (s: Spread) => {
  const a = geometry(old, s.kind), b = geometry(next, s.kind);
  if (s.kind === 'cover' && !next.cover) {removed += s.items.length; s.items = []; return;}
  const sx = (v: number) => (v - a.bleed) / (a.w - a.bleed * 2) * (b.w - b.bleed * 2) + b.bleed;
  const sy = (v: number) => (v - a.bleed) / (a.h - a.bleed * 2) * (b.h - b.bleed * 2) + b.bleed;
  const kx = (b.w - b.bleed * 2) / (a.w - a.bleed * 2), ky = (b.h - b.bleed * 2) / (a.h - a.bleed * 2);
  s.items = s.items.filter(it => {
   const x = sx(it.x), y = sy(it.y), w = it.w * kx, h = it.h * ky;
   if (w < 2 || h < 2 || x > b.w || y > b.h || x + w < 0 || y + h < 0) {removed++; return false;}
   if (it.t === 'text') {Object.assign(it, {x, y, w, h}); it.size *= Math.min(kx, ky); return true;}
   if (it.t === 'decor') {const k = Math.min(kx, ky); Object.assign(it, {x: x + (w - it.w * k) / 2, y: y + (h - it.h * k) / 2, w: it.w * k, h: it.h * k}); return true;}
   Object.assign(it, {x, y, w, h});
   if (!it.fill) rebalance(it, aspectOf, false);
   return true;
  });
  for (const n of s.notes) {n.x = sx(n.x); n.y = sy(n.y);}
 };
 design.spreads.forEach(map);
 if (design.cover) map(design.cover);
 design.spec = next;
 return removed;
}

/** Natural aspect weights for every block on a spread, after photo or ratio changes. */
export function refit(s: Spread, aspectOf: AspectOf) {
 for (const it of s.items) if (it.t === 'block') rebalance(it, aspectOf, false);
}
