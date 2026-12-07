// An Instagram post as one long strip: its slides sit side by side, and a photo, text or element
// may run across the seam into the next slide, like a seamless carousel. Each item still belongs
// to one slide (the one holding its centre) and is stored in that slide's coordinates; drawing a
// slide also draws the parts of its neighbours' items that reach into it. Earlier slides lie
// underneath later ones, the same on the strip and on every slide.
import type {Block, Defaults, Design, Item, Rect, Spread} from './model.ts';
import {block as makeBlock, leaf as makeLeaf} from './model.ts';
import {leafAspect, leaves, type AspectOf} from './layout.ts';

/** How far, in slides, an item may reach from its own slide (a panorama spans two). */
const REACH = 2;

/**
 * Everything drawn on slide `i`: the parts of earlier slides' items that reach into it, its own
 * items (or `own`, such as a layout being previewed), then the parts of later slides' items.
 * Items from other slides are copies moved into this slide's coordinates.
 */
export function slideView(spreads: Spread[], i: number, width: number, own?: Item[]): Item[] {
 const out: Item[] = [];
 const from = Math.max(0, i - REACH), to = Math.min(spreads.length - 1, i + REACH);
 for (let j = from; j <= to; j++) {
  if (j === i) {out.push(...(own ?? spreads[i].items)); continue;}
  const dx = (j - i) * width;
  for (const it of spreads[j].items) if (it.x + dx < width && it.x + it.w + dx > 0) out.push({...it, x: it.x + dx});
 }
 return out;
}

/** A slide of a post ready to draw on its own, with what its neighbours carry into it. */
export function composed(design: Design, spread: Spread, own?: Item[]): Spread {
 const i = design.kind === 'social' ? design.spreads.indexOf(spread) : -1;
 if (i < 0) return own ? {...spread, items: own} : spread;
 return {...spread, items: slideView(design.spreads, i, design.spec.pageW, own)};
}

/** Does any item of the post cross a seam? */
export function crossesSeams(spreads: Spread[], width: number): boolean {
 return spreads.some((s, i) => s.items.some(it => (it.x < -.01 && i > 0) || (it.x + it.w > width + .01 && i < spreads.length - 1)));
}

/**
 * Index of the slide that should own an item at x (width w) in slide i's coordinates: the slide
 * holding its centre. A centre right on a seam belongs to the earlier slide, as in the two-slide templates.
 */
export function ownerOf(x: number, w: number, i: number, count: number, width: number): number {
 const centre = x + w / 2;
 return Math.max(0, Math.min(count - 1, i + Math.ceil(centre / width - 1e-6) - 1));
}

/**
 * Gives every item to the slide holding its centre, after items were moved along the strip.
 * Moved items go on top of their new slide. Returns the ids of the items that changed slide.
 */
export function rehome(spreads: Spread[], width: number): string[] {
 const moved: {item: Item; to: number}[] = [];
 spreads.forEach((s, i) => {
  const keep: Item[] = [];
  for (const it of s.items) {
   const to = ownerOf(it.x, it.w, i, spreads.length, width);
   if (to === i) keep.push(it);
   else {it.x -= (to - i) * width; moved.push({item: it, to});}
  }
  if (keep.length !== s.items.length) s.items = keep;
 });
 for (const m of moved) spreads[m.to].items.push(m.item);
 return moved.map(m => m.item.id);
}

/** Where slide i starts on the strip, in millimetres. */
export const slideStart = (i: number, width: number) => i * width;

/** Marks a slide as arranged by hand: it keeps its arrangement instead of following its template. */
export function markFree(s: Spread) { s.slide = s.slide ? {...s.slide, free: true} : {template: 'single', free: true}; }

/** An item's rectangle on the strip. */
export const onStrip = (i: number, it: Rect, width: number): Rect => ({x: i * width + it.x, y: it.y, w: it.w, h: it.h});

/** The rectangle around several rectangles. */
export function bounds(rs: Rect[]): Rect {
 const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y));
 return {x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y};
}

/** Margin of a slide's white space, as the templates use it. */
export const slideMargin = (width: number) => width * .065;

/**
 * Lines an item moved on the strip snaps to: every slide's edges, centre and margins, and the
 * edges and centres of other items.
 */
export function snapGuides(count: number, width: number, height: number, others: Rect[] = []): {xs: number[]; ys: number[]} {
 const m = slideMargin(width), xs: number[] = [], ys = [0, m, height / 2, height - m, height];
 for (let i = 0; i <= count; i++) xs.push(i * width);
 for (let i = 0; i < count; i++) xs.push(i * width + m, i * width + width / 2, (i + 1) * width - m);
 for (const r of others) {xs.push(r.x, r.x + r.w / 2, r.x + r.w); ys.push(r.y, r.y + r.h / 2, r.y + r.h);}
 return {xs, ys};
}

/** Snaps a span starting at v of the given size: its start, centre or end to the nearest line within reach. */
export function snapSpan(v: number, size: number, lines: number[], reach: number): {v: number; line?: number} {
 let best: {d: number; v: number; line: number} | undefined;
 for (const l of lines) for (const off of [0, size / 2, size]) {
  const d = Math.abs(v + off - l);
  if (d < reach && (!best || d < best.d)) best = {d, v: l - off, line: l};
 }
 return best ? {v: best.v, line: best.line} : {v};
}

export type Align = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
/** Where r goes to line up with an edge or the centre of area. */
export function alignIn(r: Rect, area: Rect, how: Align): {x: number; y: number} {
 const x = how === 'left' ? area.x : how === 'center' ? area.x + (area.w - r.w) / 2 : how === 'right' ? area.x + area.w - r.w : r.x;
 const y = how === 'top' ? area.y : how === 'middle' ? area.y + (area.h - r.h) / 2 : how === 'bottom' ? area.y + area.h - r.h : r.y;
 return {x, y};
}

/** New start positions that space rectangles evenly along an axis, keeping the first and last in place. */
export function distribute(rs: Rect[], axis: 'x' | 'y'): number[] {
 const pos = (r: Rect) => axis === 'x' ? r.x : r.y, size = (r: Rect) => axis === 'x' ? r.w : r.h;
 const order = rs.map((r, i) => ({r, i})).sort((a, b) => pos(a.r) - pos(b.r));
 const out = rs.map(pos);
 if (rs.length < 3) return out;
 const first = order[0].r, last = order[order.length - 1].r;
 const span = pos(last) + size(last) - pos(first), used = order.reduce((s, o) => s + size(o.r), 0);
 const gap = (span - used) / (order.length - 1);
 let at = pos(first);
 for (const o of order) {out[o.i] = at; at += size(o.r) + gap;}
 return out;
}

/**
 * Frames for photos dropped on the strip at x, y (strip coordinates), one photo each: the first
 * centred on the pointer, the next ones further along the strip. Each goes to the slide holding its
 * centre, in that slide's coordinates.
 */
export function dropBlocks(ids: string[], x: number, y: number, count: number, width: number, height: number, aspectOf: AspectOf, defaults: Defaults): {slide: number; block: Block}[] {
 const end = count * width;
 return ids.map((id, k) => {
  const a = aspectOf(id);
  let h = height * (a >= 1 ? .42 : .62), w = h * a;
  if (w > width * .82) {w = width * .82; h = w / a;}
  const cx = Math.max(w / 2, Math.min(end - w / 2, x + k * width * .7));
  const cy = Math.max(h / 2, Math.min(height - h / 2, y));
  const slide = Math.max(0, Math.min(count - 1, Math.floor(cx / width)));
  const b = makeBlock({x: cx - w / 2 - slide * width, y: cy - h / 2, w, h}, makeLeaf(id), defaults, true);
  return {slide, block: b};
 });
}

/** Gives a one-photo frame the shape of its photo, keeping its centre and area. */
export function fitToPhoto(b: Block, aspectOf: AspectOf) {
 const ls = leaves(b.root);
 if (ls.length !== 1) return;
 const a = leafAspect(ls[0], b, aspectOf), area = b.w * b.h;
 const w = Math.sqrt(area * a), h = w / a, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
 Object.assign(b, {x: cx - w / 2, y: cy - h / 2, w, h});
 Object.assign(ls[0], {cx: .5, cy: .5});
}
