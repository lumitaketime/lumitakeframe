// The album as one line of photos in story order, cut into spreads. Cutting, joining and dropping
// photos here changes which photos share a spread; each spread that changes is laid out again,
// keeping its text, elements, background and notes.
import type {Defaults, Design, Item, Photo, Ratio, SocialStyle, Spec, Spread} from './model.ts';
import {spread as newSpread} from './model.ts';
import type {AspectOf} from './layout.ts';
import {designSpread, spreadPhotos} from './autodesign.ts';
import {applySlide, autoLayout, healPairs, pageOf} from './social.ts';

export interface LayoutContext {
 spec: Spec; ratio: Ratio; spacing: number; defaults: Defaults;
 aspectOf: AspectOf; photo: (id: string) => Photo | undefined;
 /** Instagram slides use the ready-made slide layouts instead of the album layouts. */
 slides?: boolean;
 /** The post's style, for choosing among the slide layouts. */
 style?: SocialStyle;
}

const notBlock = (i: Item) => i.t !== 'block';
/** Posts: a slide laid out on its own takes its partner out of a two-slide layout too. */
function heal(d: Design, c: LayoutContext) { if (c.slides) healPairs(d.spreads, c.spec, c.aspectOf, c.defaults); }

/** Lays a spread out again with these photos, in this order. */
export function relayout(s: Spread, ids: string[], c: LayoutContext, seed = 1) {
 if (c.slides) {applySlide(s, autoLayout(ids, c.aspectOf, s.slide, pageOf(c.spec), c.style), ids, c.spec, c.aspectOf, c.defaults); return;}
 const photos = ids.map(c.photo).filter((p): p is Photo => !!p);
 const blocks = designSpread(s, c.spec, {photos, style: 'clean', variety: 0, seed}, {ratio: c.ratio, spacing: c.spacing, defaults: c.defaults}, c.aspectOf);
 s.items = [...s.items.filter(notBlock), ...blocks];
}

/** Cuts spread `index` before its photo number `at`; the rest move to a new spread after it. */
export function splitSpread(d: Design, index: number, at: number, c: LayoutContext): Spread | undefined {
 const s = d.spreads[index];
 if (!s) return undefined;
 const ids = spreadPhotos(s);
 if (at <= 0 || at >= ids.length) return undefined;
 const next = newSpread(c.slides ? 'single' : 'spread');
 next.bg = {...s.bg};
 d.spreads.splice(index + 1, 0, next);
 relayout(s, ids.slice(0, at), c, index + 1);
 relayout(next, ids.slice(at), c, index + 2);
 heal(d, c);
 return next;
}

/** Joins spread `index` with the one after it. The second spread's notes are kept; its text and elements go. */
export function joinSpreads(d: Design, index: number, c: LayoutContext): boolean {
 const a = d.spreads[index], b = d.spreads[index + 1];
 if (!a || !b) return false;
 const ids = [...spreadPhotos(a), ...spreadPhotos(b)];
 a.notes.push(...b.notes);
 d.spreads.splice(index + 1, 1);
 relayout(a, ids, c, index + 1);
 heal(d, c);
 return true;
}

/** Where each photo of the design sits: spread index and position on it. */
export function placements(d: Design): Map<string, {spread: number; at: number}> {
 const out = new Map<string, {spread: number; at: number}>();
 d.spreads.forEach((s, i) => spreadPhotos(s).forEach((id, at) => {if (!out.has(id)) out.set(id, {spread: i, at});}));
 return out;
}

/** Takes these photos off every spread but `keep`, laying out each spread that loses one. */
export function takeOut(d: Design, keep: number, photoIds: string[], c: LayoutContext) {
 const moving = new Set(photoIds);
 d.spreads.forEach((s, i) => {
  if (i === keep) return;
  const ids = spreadPhotos(s);
  if (ids.some(id => moving.has(id))) relayout(s, ids.filter(id => !moving.has(id)), c, i + 1);
 });
 heal(d, c);
}

/**
 * Puts photos on spread `index` before position `at`. Photos already on another spread of this
 * design move from there, so the album never shows a photo twice by accident.
 */
export function placePhotos(d: Design, index: number, at: number, photoIds: string[], c: LayoutContext) {
 const target = d.spreads[index];
 if (!target || !photoIds.length) return;
 const moving = new Set(photoIds);
 const before = spreadPhotos(target);
 // Count moved photos that sat before the insertion point on the same spread.
 const shift = before.slice(0, at).filter(id => moving.has(id)).length;
 takeOut(d, index, photoIds, c);
 const ids = before.filter(id => !moving.has(id));
 ids.splice(Math.max(0, Math.min(ids.length, at - shift)), 0, ...photoIds);
 relayout(target, ids, c, index + 1);
 heal(d, c);
}

/** Takes one photo off a spread and lays out what remains. */
export function removePhoto(d: Design, index: number, photo: string, c: LayoutContext) {
 const s = d.spreads[index];
 if (!s) return;
 relayout(s, spreadPhotos(s).filter(id => id !== photo), c, index + 1);
 heal(d, c);
}
