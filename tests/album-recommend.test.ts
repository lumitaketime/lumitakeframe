import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseDefaults, block, leaf, spread, uid, type Block, type Node, type Photo} from '../src/album/model.ts';
import {ALBUM_PRESETS, designArea, geometry} from '../src/album/units.ts';
import {blockLayout, leaves} from '../src/album/layout.ts';
import {defaultSuggest, gridBlocks, pagePhotos, recommend, type SuggestOptions} from '../src/album/recommend.ts';

const photo = (id: string, w = 3000, h = 2000, rating = 0, role?: Photo['role']): Photo => ({id, name: id, size: 1, modified: 0, type: 'image/jpeg', width: w, height: h, rating, favorite: false, tags: [], keywords: [], stored: false, order: 0, role});
const spec = ALBUM_PRESETS[0];
const g = geometry(spec, 'spread');
const chain = (ids: string[]): Node => ids.length === 1 ? leaf(ids[0]) : {t: 'split', id: uid(), dir: 'row', kids: ids.map(leaf), w: ids.map(() => 1)};
function sample(n = 5) {
 const photos = Array.from({length: n}, (_, i) => photo('p' + i, i % 2 ? 2000 : 3000, i % 2 ? 3000 : 2000, i));
 const s = spread('spread');
 s.items.push(block({...g.pages[0]}, chain(photos.slice(0, 2).map(p => p.id))), block({...g.pages[1]}, chain(photos.slice(2).map(p => p.id))));
 return {photos, s};
}
const ids = (items: ReturnType<typeof recommend>[number]['items']) => items.filter((i): i is Block => i.t === 'block').flatMap(b => leaves(b.root).map(l => l.photo)).sort();
const ask = (o: Partial<SuggestOptions>, n = 5) => {
 const {photos, s} = sample(n);
 return {photos, s, list: recommend({spread: s, spec, photos, options: {...defaultSuggest(spec), ...o}, defaults: baseDefaults(), count: 12, seed: 3})};
};

test('suggestions keep every photo, differ from each other and rank best first', () => {
 const {list} = ask({});
 assert.ok(list.length >= 8, `got ${list.length}`);
 for (const s of list) assert.deepEqual([...ids(s.items)].sort(), ['p0', 'p1', 'p2', 'p3', 'p4']);
 // The airy layouts are mixed in near the top; the rest are ranked by score.
 const ranked = list.filter(s => s.kind !== 'minimal');
 for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].score >= ranked[i].score);
 assert.ok(list.some(s => s.kind === 'clean') && list.some(s => s.kind === 'bold') && list.some(s => s.kind === 'minimal'));
 const minimal = ask({style: 'minimal'}).list;
 assert.ok(minimal.length >= 3 && minimal.every(s => s.kind === 'minimal'));
});

test('options steer the suggestions', () => {
 assert.ok(ask({style: 'clean'}).list.every(s => s.kind === 'clean'));
 // Grid cells all have the same size.
 const grid = ask({style: 'grid', ratio: 'square'}).list;
 assert.ok(grid.length >= 3 && grid.every(s => s.kind === 'grid'));
 for (const s of grid.slice(0, 3)) {
  const cells = s.items.filter((i): i is Block => i.t === 'block').flatMap(b => blockLayout(b, () => 1.5).cells);
  const w = cells.map(c => Math.round(c.w * 10)), h = cells.map(c => Math.round(c.h * 10));
  assert.equal(new Set(w).size, 1); assert.equal(new Set(h).size, 1); assert.equal(w[0], h[0]);
 }
 // A chosen hero is the largest photo of each hero suggestion.
 const hero = ask({hero: 'p3', style: 'clean'}).list.filter(s => s.hero);
 assert.ok(hero.length >= 1);
 for (const s of hero) {
  const cells = s.items.filter((i): i is Block => i.t === 'block').flatMap(b => blockLayout(b, id => id === 'p1' || id === 'p3' ? 2 / 3 : 1.5).cells);
  const big = cells.reduce((a, b) => a.w * a.h >= b.w * b.h ? a : b);
  assert.equal(big.leaf.photo, 'p3');
 }
 // Wider margins keep photos further from the trim edge.
 const wide = ask({margin: 30, style: 'clean'}).list;
 for (const s of wide) for (const b of s.items.filter((i): i is Block => i.t === 'block')) assert.ok(b.x >= g.trim.x + 29.9 && b.y >= g.trim.y + 29.9);
});

test('one page can be redesigned while the other stays', () => {
 const {s, list} = ask({scope: 'right'});
 const leftBlock = s.items[0] as Block;
 assert.deepEqual(pagePhotos(s, g.fold, 'right').ids, ['p2', 'p3', 'p4']);
 assert.ok(list.length >= 4);
 for (const sug of list) {
  assert.ok(sug.items.some(i => i.id === leftBlock.id), 'left page kept');
  for (const b of sug.items.filter((i): i is Block => i.t === 'block' && i.id !== leftBlock.id)) assert.ok(b.x >= g.fold! - 1e-6);
  assert.deepEqual(ids(sug.items), ['p0', 'p1', 'p2', 'p3', 'p4']);
 }
});

test('grid blocks centre a short last row', () => {
 const ps = Array.from({length: 5}, (_, i) => photo('g' + i));
 const area = designArea(spec, g.pages[0], g.fold);
 const bs = gridBlocks(ps, area, 'h32', 4, baseDefaults(), 1.5);
 assert.equal(bs.length, 2);
 const [a, b] = bs;
 assert.ok(Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) < 1e-6);
 assert.ok(b.w < a.w);
 assert.equal(leaves(a.root).length + leaves(b.root).length, 5);
});

test('suggestions stay quick for a busy spread', () => {
 const t0 = performance.now();
 const {list} = ask({order: 'free'}, 10);
 assert.ok(list.length >= 8);
 assert.ok(performance.now() - t0 < 4000);
});
