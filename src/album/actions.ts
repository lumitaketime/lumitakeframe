// Spread-level actions shared by the planner, designer and layout picker.
import type {Block, Item, Photo, Ratio, Spread} from './model.ts';
import {designSpread, flipSpread, random, shuffleImages, spreadPhotos} from './autodesign.ts';
import {store} from './store.svelte.ts';
import {geometry} from './units.ts';
import {leaves, rebalance} from './layout.ts';
import {applyPair, applySlide, healPairs, pageOf, pairAt, sameLayout} from './social.ts';
import {presetChoices} from './presets.ts';
import {relayout as timelineRelayout, type LayoutContext} from './timeline.ts';

function opts(s: Spread) {
 const first = s.items.find((i): i is Block => i.t === 'block');
 const d = store.design!;
 return {ratio: (first?.ratio ?? 'original') as Ratio, spacing: first?.spacing ?? d.spec.spacing, defaults: store.user.defaults};
}
const keep = (s: Spread): Item[] => s.items.filter(i => i.t !== 'block');
export function photosOf(ids: string[]): Photo[] { return ids.map(id => store.photo(id)).filter((p): p is Photo => !!p); }

/** Redesigns a spread with the given photos, keeping its text and elements. */
export function relayout(s: Spread, ids: string[], style?: 'clean' | 'bold', seed = Math.floor(Math.random() * 1e9)) {
 const d = store.design;
 if (d?.kind === 'social') {timelineRelayout(s, ids, layoutContext(), seed); healPairs(d.spreads, d.spec, store.aspectOf, store.user.defaults); return;}
 const rng = random(seed);
 const chosen = style ?? (rng() < .5 ? 'clean' : 'bold');
 const items = designSpread(s, store.design!.spec, {photos: photosOf(ids), style: chosen, variety: .9, seed}, opts(s), store.aspectOf);
 s.items = [...items, ...keep(s)];
}
export function shuffleLayout(s: Spread) {
 const d = store.design;
 if (d?.kind === 'social') {
  // Another of the ready-made layouts that suit these photos, among the best few.
  const style = d.social?.style ?? 'editorial', pair = pairAt(d.spreads, d.spreads.indexOf(s));
  const pickOf = (ids: string[], slides: 1 | 2) => {
   const options = ids.length ? presetChoices(ids.map(store.aspectOf), slides, style, pageOf(d.spec)).filter(l => !sameLayout(l, s.slide)).slice(0, 5) : [];
   return options[Math.floor(Math.random() * options.length)];
  };
  if (pair) {
   const pick = pickOf(pair.ids, 2);
   if (pick) applyPair(d.spreads[pair.start], d.spreads[pair.start + 1], pick, pair.ids, d.spec, store.aspectOf, store.user.defaults);
   return;
  }
  const ids = spreadPhotos(s), next = pickOf(ids, 1);
  if (next) applySlide(s, next, ids, d.spec, store.aspectOf, store.user.defaults);
  return;
 }
 relayout(s, spreadPhotos(s));
}
/** Kind of page a new spread of this design gets: albums add spreads, cards and posts add their own kind. */
export function newSpreadKind(): 'spread' | 'single' {
 const d = store.design;
 if (!d || d.kind === 'album') return 'spread';
 return d.spreads[0]?.kind === 'spread' ? 'spread' : 'single';
}
export function shuffleSpread(s: Spread) { shuffleImages(s, store.aspectOf, random(Math.floor(Math.random() * 1e9))); }
/** What the timeline helpers need to lay out a spread of the design being edited. */
export function layoutContext(): LayoutContext {
 const d = store.design!;
 return {spec: d.spec, ratio: 'original', spacing: d.spec.spacing, defaults: store.user.defaults, aspectOf: store.aspectOf, photo: id => store.photo(id), slides: d.kind === 'social', style: d.social?.style};
}
export function flip(s: Spread) { flipSpread(s, geometry(store.design!.spec, s.kind).w); }
export function addPhotos(s: Spread, ids: string[]) {
 const current = spreadPhotos(s);
 relayout(s, [...current, ...ids.filter(id => !current.includes(id))], 'clean');
}
/** Applies a chosen layout (from the picker) while keeping text and elements. */
export function applyItems(s: Spread, items: Item[]) { s.items = [...items, ...keep(s)]; }
export function refitAll(s: Spread) { for (const it of s.items) if (it.t === 'block') rebalance(it, store.aspectOf, false); }
export function photoCount(s: Spread) { return s.items.reduce((n, it) => n + (it.t === 'block' ? leaves(it.root).length : 0), 0); }
/** Expands grouped photos so the whole group travels together. */
export function withGroups(ids: string[]): string[] {
 const out: string[] = [];
 const photos = store.project?.photos ?? [];
 for (const id of ids) {
  const p = store.photo(id);
  const group = p?.group ? photos.filter(x => x.group === p.group).map(x => x.id) : [id];
  for (const g of group) if (!out.includes(g)) out.push(g);
 }
 return out;
}
