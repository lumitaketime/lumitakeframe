// Cards reuse the spread editor: flat cards have a front and a back page, folded cards
// have an outside spread (back | front) and an inside spread.
import type {Block, Design, Project, Rect, Spread, TextItem} from './model.ts';
import {baseDefaults, text} from './model.ts';
import {designBlock, picker, random} from './autodesign.ts';
import {designArea, geometry} from './units.ts';

export function cardSideNames(d: Design): {zh: string; en: string}[] {
 if (d.spreads.every(s => s.kind === 'single')) return [{zh: '正面', en: 'Front'}, {zh: '背面', en: 'Back'}];
 return [{zh: '外側封底', en: 'Outside back'}, {zh: '外側封面', en: 'Outside front'}, {zh: '內頁左', en: 'Inside left'}, {zh: '內頁右', en: 'Inside right'}];
}

/** Fills a new card with the best-rated photos and editable wording. */
export function cardTemplate(d: Design, project: Project, studio: string) {
 const best = project.photos.slice().sort((a, b) => b.rating - a.rating || Number(b.favorite) - Number(a.favorite) || (a.taken ?? a.modified) - (b.taken ?? b.modified));
 if (!best.length) return;
 const spec = d.spec, rng = random(7), pick = picker(rng, 0);
 const opts = {ratio: 'original' as const, spacing: spec.spacing, defaults: baseDefaults(), style: 'clean' as const};
 const aspectOf = (id: string) => {const p = project.photos.find(x => x.id === id); return p ? p.width / p.height : 1.5;};
 const add = (s: Spread, b?: Block) => {if (b) s.items.push(b);};
 const serif = {font: 'Georgia, "Noto Serif TC", "Songti TC", serif'};
 const textFor = (area: Rect, value: string, size: number, over: Partial<TextItem> = {}) => text(area, value, {...serif, size, ...over});
 const split = (r: Rect, k: number): [Rect, Rect] => [{...r, h: r.h * k}, {x: r.x, y: r.y + r.h * k + spec.spacing, w: r.w, h: r.h * (1 - k) - spec.spacing}];
 const title = 'Thank You';
 const message = '謝謝你們陪我們走過這一天。\nThank you for sharing our day.';
 const signature = studio ? `© ${studio}` : '';
 if (d.spreads.every(s => s.kind === 'single')) {
  const [front, back] = d.spreads;
  const g = geometry(spec, 'single'), area = designArea(spec, g.pages[0]);
  const [top, bottom] = split(area, .76);
  add(front, designBlock(best.slice(0, 1), top, opts, aspectOf, pick, rng));
  front.items.push(textFor(bottom, title, 26, {tracking: .08}));
  if (back) {
   const [a, b] = split(area, .6);
   add(back, designBlock(best.slice(1, 4), a, opts, aspectOf, pick, rng));
   back.items.push(textFor(b, message + (signature ? `\n\n${signature}` : ''), 10, {leading: 1.5}));
  }
  return;
 }
 const [outside, inside] = d.spreads;
 const g = geometry(spec, 'spread');
 const [backPage, frontPage] = g.pages;
 const fa = designArea(spec, frontPage, g.fold), ba = designArea(spec, backPage, g.fold);
 const [top, bottom] = split(fa, .78);
 add(outside, designBlock(best.slice(0, 1), top, opts, aspectOf, pick, rng));
 outside.items.push(textFor(bottom, title, 24, {tracking: .08}));
 if (signature) outside.items.push(textFor({x: ba.x, y: ba.y + ba.h - 10, w: ba.w, h: 10}, signature, 7, {color: '#777777'}));
 if (inside) {
  add(inside, designBlock(best.slice(1, 4), ba, opts, aspectOf, pick, rng));
  inside.items.push(textFor({x: fa.x, y: fa.y + fa.h * .3, w: fa.w, h: fa.h * .4}, message, 11, {leading: 1.6}));
 }
}
