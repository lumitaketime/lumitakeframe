// Layout suggestions for the spread being designed. Every option (scope, style, crop ratio,
// spacing, margins, hero photo, order) produces a fresh ranked set at once, so they can be
// changed freely while the suggestions follow. Runs in a worker (suggest.worker.ts) so large
// spreads never hold up the editor.
import type {Block, Defaults, Item, Node, Photo, Ratio, Rect, Spec, Spread} from './model.ts';
import {block, leaf, uid} from './model.ts';
import {cached, designBlock, designSpread, picker, random, spreadPhotos, type SpreadPlan} from './autodesign.ts';
import {blockLayout, leaves, placePhoto, ratioAspect, type AspectOf} from './layout.ts';
import {bleedArea, designArea, geometry} from './units.ts';
import {layoutItems, layoutName, spreadChoices} from './spreads.ts';

export type Scope = 'spread' | 'left' | 'right';
/** auto mixes styles; minimal uses the airy spread layouts; clean leaves white space; bold uses full-bleed photos; grid is even cells; collage fills the page. */
export type SuggestStyle = 'auto' | 'minimal' | 'clean' | 'bold' | 'grid' | 'collage';
export interface SuggestOptions {
 scope: Scope;
 style: SuggestStyle;
 ratio: Ratio;
 /** Space between photos in mm. */
 spacing: number;
 /** Distance from the page edge in mm. */
 margin: number;
 /** auto: the photo marked main, else sometimes the best rated; none; or a photo id. */
 hero: string;
 /** keep: photos stay in reading order; free: order may change for a better fit. */
 order: 'keep' | 'free';
 /** White space of the airy spread layouts, -1 (tight) to 1 (airy). */
 space?: number;
}
export const defaultSuggest = (spec: Pick<Spec, 'spacing' | 'buffer'>): SuggestOptions => ({scope: 'spread', style: 'auto', ratio: 'original', spacing: spec.spacing, margin: spec.buffer, hero: 'auto', order: 'keep', space: 0});
export interface SuggestRequest { spread: Spread; spec: Spec; photos: Photo[]; options: SuggestOptions; defaults: Defaults; count: number; seed: number }
export type SuggestKind = 'minimal' | 'clean' | 'bold' | 'grid' | 'collage';
/** name: an airy layout's own name (Chinese, English), such as full bleed leaning left. */
export interface Suggestion { items: Item[]; score: number; kind: SuggestKind; hero: boolean; name?: [string, string] }

/** Photos of a spread split by page side: blocks whose centre lies left of the fold belong to the left page. */
export function pagePhotos(spread: Spread, fold: number | undefined, side: 'left' | 'right'): {ids: string[]; blocks: Set<string>} {
 const blocks = spread.items.filter((i): i is Block => i.t === 'block' && (fold === undefined || (i.x + i.w / 2 < fold) === (side === 'left')));
 return {ids: blocks.sort((a, b) => a.x - b.x || a.y - b.y).flatMap(b => leaves(b.root).map(l => l.photo)), blocks: new Set(blocks.map(b => b.id))};
}

/** Usual shape of grid cells: the crop ratio, or the middle photo shape. */
export function cellShape(photos: Photo[], ratio: Ratio, aspectOf: AspectOf): number {
 if (ratio !== 'original' && ratio !== 'mixed') return ratioAspect(ratio, 1.5);
 const shapes = photos.map(p => aspectOf(p.id)).sort((a, b) => a - b);
 return shapes.length ? shapes[shapes.length >> 1] : 1.5;
}
/** Columns and cell width for n even cells in the area; wide steps down to looser grids. */
export function gridPlan(n: number, area: Rect, cell: number, spacing: number, wide = 0): {cols: number; size: number} | undefined {
 const options: {cols: number; size: number}[] = [];
 for (let cols = 1; cols <= n; cols++) {
  const rows = Math.ceil(n / cols);
  const cw = (area.w - (cols - 1) * spacing) / cols, ch = (area.h - (rows - 1) * spacing) / rows;
  if (cw > 0 && ch > 0) options.push({cols, size: Math.min(cw, ch * cell)});
 }
 options.sort((a, b) => b.size - a.size);
 return options[Math.min(wide, options.length - 1)];
}
/**
 * Even cells in rows, centred in the area. A short last row keeps the cell size and is
 * centred, as on a contact sheet. size caps the cell width so both pages can match.
 */
export function gridBlocks(photos: Photo[], area: Rect, ratio: Ratio, spacing: number, defaults: Defaults, cell: number, wide = 0, size = Infinity): Block[] {
 const n = photos.length, plan = gridPlan(n, area, cell, spacing, wide);
 if (!n || !plan) return [];
 const cols = plan.cols, rows = Math.ceil(n / cols), w = Math.min(plan.size, size), h = w / cell;
 const gh = rows * h + (rows - 1) * spacing, top = area.y + (area.h - gh) / 2;
 const ls = photos.map(p => leaf(p.id));
 const make = (kids: typeof ls, rowCount: number, y: number): Block => {
  const per = Math.min(cols, kids.length), bw = per * w + (per - 1) * spacing, bh = rowCount * h + (rowCount - 1) * spacing;
  const rowsOf: Node[] = [];
  for (let r = 0; r < rowCount; r++) {
   const row = kids.slice(r * cols, r * cols + cols);
   rowsOf.push(row.length === 1 ? row[0] : {t: 'split', id: uid(), dir: 'row', kids: row, w: row.map(() => 1)});
  }
  const root: Node = rowsOf.length === 1 ? rowsOf[0] : {t: 'split', id: uid(), dir: 'col', kids: rowsOf, w: rowsOf.map(() => 1)};
  const b = block({x: area.x + (area.w - bw) / 2, y, w: bw, h: bh}, root, {...defaults, spacing});
  b.ratio = ratio;
  return b;
 };
 const last = n - (rows - 1) * cols;
 if (rows > 1 && last < cols) return [make(ls.slice(0, (rows - 1) * cols), rows - 1, top), make(ls.slice((rows - 1) * cols), 1, top + (rows - 1) * (h + spacing))];
 return [make(ls, rows, top)];
}
interface Built { items: Item[]; kind: SuggestKind; hero: boolean; name?: [string, string] }
interface Built { items: Item[]; kind: SuggestKind; hero: boolean }

/** Suggestions for the request, best first and all different from each other and from the current layout. */
export function recommend(r: SuggestRequest): Suggestion[] { return cached(() => build(r)); }
function build(r: SuggestRequest): Suggestion[] {
 const o = r.options, spec: Spec = {...r.spec, buffer: Math.max(0, o.margin)};
 const g = geometry(spec, r.spread.kind);
 const byId = new Map(r.photos.map(p => [p.id, p]));
 const aspectOf: AspectOf = id => {const p = byId.get(id); return p ? p.width / p.height : 1.5;};
 const twoPages = g.pages.length === 2 && r.spread.kind === 'spread';
 const side = twoPages && o.scope !== 'spread' ? o.scope : undefined;
 const scoped = side ? pagePhotos(r.spread, g.fold, side) : undefined;
 const ids = [...new Set(scoped ? scoped.ids : spreadPhotos(r.spread))];
 let photos = ids.map(id => byId.get(id)).filter((p): p is Photo => !!p);
 if (!photos.length) return [];
 // The hero choice overrides roles on copies only.
 const heroId = o.hero !== 'auto' && o.hero !== 'none' && photos.some(p => p.id === o.hero) ? o.hero : undefined;
 photos = photos.map(p => p.role === 'main' && (o.hero === 'none' || heroId) && p.id !== heroId ? {...p, role: undefined} : p.id === heroId ? {...p, role: 'main'} : p);
 const keep = r.spread.items.filter(i => i.t !== 'block' || (scoped && !scoped.blocks.has(i.id)));
 const opts = {ratio: o.ratio, spacing: Math.max(0, o.spacing), defaults: r.defaults};
 const rng = random(r.seed);
 const orders: Photo[][] = [photos];
 if (o.order === 'free' && photos.length > 1) {
  const land = (p: Photo) => aspectOf(p.id) >= 1;
  orders.push([...photos.filter(land), ...photos.filter(p => !land(p))], [...photos.filter(p => !land(p)), ...photos.filter(land)],
   [...photos].sort((a, b) => b.rating - a.rating || Number(b.favorite) - Number(a.favorite)), shuffled(photos, rng));
 }
 const styles: ('clean' | 'bold')[] = o.style === 'clean' ? ['clean'] : o.style === 'bold' ? ['bold'] : ['clean', 'bold'];
 const built: Built[] = [];
 const k = photos.length;
 const heroMode = o.hero === 'none' ? false : heroId ? true : undefined;
 const areaOf = (page: Rect & {side: string}) => designArea(spec, page, g.fold);

 // The airy spread layouts (one photo across both pages, a photo beside a white page...).
 const airy: Built[] = [];
 if ((o.style === 'minimal' || o.style === 'auto') && !side && k <= 8) {
  for (const list of orders.slice(0, o.style === 'minimal' ? orders.length : 1))
   for (const style of ['minimal', 'magazine'] as const)
    for (const l of spreadChoices(list, spec, r.spread.kind, style, aspectOf).slice(0, o.style === 'minimal' ? 10 : 3))
     airy.push({items: layoutItems(l, list.map(p => p.id), spec, r.spread.kind, aspectOf, r.defaults, o.space ?? 0), kind: 'minimal', hero: false, name: [layoutName(l, 'zh'), layoutName(l, 'en')]});
 }
 if (o.style === 'minimal') built.push(...airy);
 else if (o.style === 'grid' || o.style === 'collage') {
  for (const list of orders) built.push(...pageSets(list, twoPages && !side).map(parts => {
   const pages = side ? [g.pages[side === 'left' ? 0 : 1]] : g.pages;
   const items: Item[] = [];
   // Grid cells share one size and shape across both pages.
   const cell = cellShape(list, o.ratio, aspectOf);
   const size = Math.min(...parts.map((part, i) => pages[i] && part.photos.length ? gridPlan(part.photos.length, areaOf(pages[i]), cell, opts.spacing, part.wide)?.size ?? Infinity : Infinity));
   parts.forEach((part, i) => {
    const page = pages[i];
    if (!page || !part.photos.length) return;
    if (o.style === 'grid') items.push(...gridBlocks(part.photos, areaOf(page), o.ratio, opts.spacing, r.defaults, cell, part.wide, size));
    else {const b = designBlock(part.photos, bleedArea(spec, page, g.fold), {...opts, style: 'bold'}, aspectOf, picker(rng, part.wide ? .8 : 0), rng); if (b) items.push(b);}
   });
   return {items, kind: o.style as SuggestKind, hero: false};
  }));
 } else if (side) {
  // One page of a spread: lay out its photos there and keep the other page as it is.
  const page = g.pages[side === 'left' ? 0 : 1];
  for (const list of orders) for (const style of styles) for (let v = 0; v < 8; v++) {
   const pick = picker(rng, v === 0 ? 0 : 1);
   const items: Item[] = [];
   if (style === 'bold' && list.length === 1) items.push(fullBleed(list[0], bleedArea(spec, page, g.fold), r.defaults));
   else {const b = designBlock(list, areaOf(page), {...opts, style}, aspectOf, pick, rng, heroIndex(list)); if (b) items.push(b);}
   built.push({items, kind: style, hero: false});
  }
 } else {
  orders.forEach((list, at) => {for (const style of styles) {
   const plans: SpreadPlan[] = [{photos: list, style, variety: 0, seed: 1, hero: heroMode}];
   // Reordered photos add a few designs each; the reading order gets the full range.
   const main = at === 0;
   if (k >= 2 && twoPages) {
    if (heroMode !== true) for (let m = Math.max(1, Math.floor(k / 2) - (main ? 2 : 0)); m <= Math.min(k - 1, Math.ceil(k / 2) + (main ? 2 : 0)); m++) plans.push({photos: list, style, variety: .3, seed: m * 7, split: m, hero: false});
    if (heroMode !== false) plans.push({photos: list, style, variety: .4, seed: 3, hero: true, split: 0}, {photos: list, style, variety: .4, seed: 5, hero: true, split: 1});
   }
   for (let i = 0; i < (main ? 5 : 2); i++) plans.push({photos: list, style, variety: 1, seed: Math.floor(rng() * 1e9), hero: heroMode});
   for (const plan of plans) built.push({items: designSpread(r.spread, spec, plan, opts, aspectOf), kind: style, hero: !!plan.hero || (plan.hero === undefined && list.some(p => p.role === 'main'))});
  }});
 }

 const current = signature(r.spread.items.filter(i => i.t === 'block'));
 const seen = new Set([current]);
 const out: Suggestion[] = [];
 for (const b of built) {
  const blocks = b.items.filter((i): i is Block => i.t === 'block');
  if (!blocks.length) continue;
  const sig = signature(blocks);
  if (seen.has(sig)) continue;
  seen.add(sig);
  const area = side ? [areaOf(g.pages[side === 'left' ? 0 : 1])] : g.pages.map(areaOf);
  out.push({items: [...b.items, ...keep], kind: b.kind, hero: b.hero, score: score(blocks, area, aspectOf, b.hero, byId, g.fold), ...(b.name ? {name: b.name} : {})});
 }
 // Airy layouts use less of the page, so the score would always rank them last: keep their own order.
 if (o.style === 'minimal') return out.slice(0, r.count);
 const ranked = out.sort((a, b) => b.score - a.score).slice(0, r.count);
 const extra: Suggestion[] = [];
 for (const b of airy) {
  const blocks = b.items.filter((i): i is Block => i.t === 'block'), sig = signature(blocks);
  if (!blocks.length || seen.has(sig) || extra.length >= 3) continue;
  seen.add(sig);
  extra.push({items: [...b.items, ...keep], kind: 'minimal', hero: false, score: 0, ...(b.name ? {name: b.name} : {})});
 }
 // In the mixed list they come second, fourth and sixth.
 extra.forEach((e, i) => ranked.splice(Math.min(ranked.length, 1 + i * 2), 0, e));
 return ranked.slice(0, r.count);
}

/** How photos are shared between pages: even, one more on either side; wide picks a looser grid. */
function pageSets(list: Photo[], two: boolean): {photos: Photo[]; wide: number}[][] {
 if (!two) return [0, 1, 2].map(w => [{photos: list, wide: w}]);
 const k = list.length, out: {photos: Photo[]; wide: number}[][] = [];
 const splits = [...new Set([Math.ceil(k / 2), Math.floor(k / 2), Math.ceil(k / 2) + 1, Math.floor(k / 2) - 1])].filter(m => m >= (k > 1 ? 1 : 0) && m <= k);
 for (const m of splits) for (const w of [0, 1]) out.push([{photos: list.slice(0, m), wide: w}, {photos: list.slice(m), wide: w}]);
 return out;
}
function shuffled<T>(list: T[], rng: () => number): T[] {
 const a = list.slice();
 for (let i = a.length - 1; i > 0; i--) {const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]];}
 return a;
}
const heroIndex = (photos: Photo[]) => photos.findIndex(p => p.role === 'main');
function fullBleed(p: Photo, area: Rect, d: Defaults): Block {
 const b = block(area, leaf(p.id), {...d, stroke: 0, radius: 0, shadow: {...d.shadow, opacity: 0}});
 b.ratio = 'original';
 return b;
}
const sigNode = (n: Node): string => n.t === 'leaf' ? n.photo : n.dir[0] + '(' + n.kids.map(sigNode).join(',') + ')';
function signature(blocks: Item[]): string {
 return blocks.filter((i): i is Block => i.t === 'block').map(b => `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}:${b.fill ? 'F' : 'N'}${sigNode(b.root)}`).sort().join('|');
}

/**
 * Ranks a layout: how much of the pages the photos use, how little is cropped away, similar
 * photo sizes (unless one photo is meant to lead) and balance between the two pages.
 */
export function score(blocks: Block[], pages: Rect[], aspectOf: AspectOf, hero: boolean, photos: Map<string, Photo>, fold?: number): number {
 let used = 0, kept = 0, n = 0, left = 0, right = 0;
 const sizes: number[] = [];
 for (const b of blocks) for (const c of blockLayout(b, aspectOf).cells) {
  const p = photos.get(c.leaf.photo), w = p?.width ?? 3, h = p?.height ?? 2;
  const pl = placePhoto(c, c.leaf, w, h, b.fill, b.align, b.valign);
  const a = pl.clip.w * pl.clip.h;
  used += a; sizes.push(a); n++;
  kept += Math.min(1, a / Math.max(1e-6, pl.dest.w * pl.dest.h));
  if (fold !== undefined) {if (pl.clip.x + pl.clip.w / 2 < fold) left += a; else right += a;}
 }
 if (!n) return 0;
 const total = pages.reduce((s, r) => s + r.w * r.h, 0);
 const cover = Math.min(1.15, used / Math.max(1, total));
 const crop = Math.pow(kept / n, 1.4);
 const harmony = hero ? 1 : Math.pow(Math.min(...sizes) / Math.max(...sizes), .15);
 const balance = fold !== undefined && pages.length === 2 && n > 1 ? .75 + .25 * Math.pow(Math.min(left, right) / Math.max(left, right, 1e-6), .5) : 1;
 return Math.pow(cover, .7) * crop * harmony * balance;
}
