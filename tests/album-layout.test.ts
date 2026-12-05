import {test} from 'node:test';
import assert from 'node:assert/strict';
import {block, leaf, type Block, type Photo} from '../src/album/model.ts';
import {appendLeaves, blockLayout, dropSide, freeze, insertLeaf, leaves, placePhoto, rebalance, removeLeaf, slideGap, transpose} from '../src/album/layout.ts';
import {alternatives, autoDesign, candidates, defaultWizard, makeUnits, random, segment, shuffleImages, spreadPhotos} from '../src/album/autodesign.ts';
import {ALBUM_PRESETS, bookKinds, geometry, pageMap, parseRanges, toMm, fromMm} from '../src/album/units.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const aspects: Record<string, number> = {a: 1.5, b: 2 / 3, c: 1.5, d: 1, e: 1.5, f: 2 / 3};
const aspectOf = (id: string) => aspects[id] ?? 1.5;

test('rebalance gives every photo its own aspect with exact spacing', () => {
 const b = block({x: 10, y: 10, w: 300, h: 200}, leaf('a'));
 appendLeaves(b, [leaf('b')]);
 insertLeaf(b, leaves(b.root)[1].id, 'bottom', [leaf('c')]);
 b.spacing = 5;
 rebalance(b, aspectOf, true);
 const {cells} = blockLayout(b, aspectOf);
 for (const c of cells) near(c.w / c.h, aspectOf(c.leaf.photo), 1e-6);
 const [a, bb] = cells;
 near(bb.x - (a.x + a.w), 5);
 assert.ok(b.w <= 300 + 1e-9 && b.h <= 200 + 1e-9);
 near(Math.max(b.w / 300, b.h / 200), 1);
});

test('fit mode keeps whole photos inside the frame and aligns them', () => {
 const b = block({x: 0, y: 0, w: 400, h: 100}, leaf('a'));
 b.fill = false; b.align = 'left';
 const {content, cells} = blockLayout(b, aspectOf);
 assert.deepEqual(content, {x: 0, y: 0, w: 150, h: 100});
 near(cells[0].w, 150);
 freeze(b, aspectOf);
 assert.equal(b.fill, true);
 near(b.w, 150);
});

test('inserting next to a photo creates a split in that direction and removal collapses it', () => {
 const b = block({x: 0, y: 0, w: 100, h: 100}, leaf('a'));
 const first = leaves(b.root)[0].id;
 insertLeaf(b, first, 'right', [leaf('b')]);
 assert.equal(b.root.t === 'split' && b.root.dir, 'row');
 insertLeaf(b, first, 'left', [leaf('c')]);
 assert.equal(b.root.t === 'split' && b.root.kids.length, 3);
 assert.deepEqual(leaves(b.root).map(l => l.photo), ['c', 'a', 'b']);
 insertLeaf(b, first, 'top', [leaf('d')]);
 assert.deepEqual(leaves(b.root).map(l => l.photo), ['c', 'd', 'a', 'b']);
 removeLeaf(b, leaves(b.root)[1].id);
 assert.equal(b.root.t === 'split' && b.root.kids.length, 3);
 assert.ok(b.root.t === 'split' && b.root.kids.every(k => k.t === 'leaf'));
 transpose(b.root);
 assert.equal(b.root.t === 'split' && b.root.dir, 'col');
 const only = block({x: 0, y: 0, w: 10, h: 10}, leaf('x'));
 assert.equal(removeLeaf(only, leaves(only.root)[0].id), false);
});

test('sliding a gap moves the boundary but keeps the total', () => {
 const b = block({x: 0, y: 0, w: 210, h: 100}, leaf('a'));
 appendLeaves(b, [leaf('b')]);
 b.spacing = 10;
 const before = blockLayout(b, aspectOf);
 near(before.cells[0].w, 100);
 slideGap(before.gaps[0], 200, 30);
 const after = blockLayout(b, aspectOf);
 near(after.cells[0].w, 130); near(after.cells[1].w, 70); near(after.cells[1].x, 140);
 slideGap(after.gaps[0], 200, 500);
 assert.ok(blockLayout(b, aspectOf).cells[1].w >= 8 - 1e-9);
});

test('photo placement crops in fill mode and reports print resolution', () => {
 const l = leaf('a');
 const p = placePhoto({x: 0, y: 0, w: 100, h: 100}, l, 3000, 2000, true);
 near(p.dest.h, 100); near(p.dest.w, 150); near(p.dest.x, -25);
 near(25.4 / p.scale, 508);
 l.cx = 0;
 near(placePhoto({x: 0, y: 0, w: 100, h: 100}, l, 3000, 2000, true).dest.x, 0);
 const fit = placePhoto({x: 0, y: 0, w: 100, h: 100}, l, 3000, 2000, false, 'center', 'top');
 near(fit.dest.w, 100); near(fit.dest.y, 0); near(fit.dest.h, 100 * 2 / 3);
 assert.equal(dropSide({x: 0, y: 0, w: 100, h: 100}, 5, 50), 'left');
 assert.equal(dropSide({x: 0, y: 0, w: 100, h: 100}, 50, 95), 'bottom');
 assert.equal(dropSide({x: 0, y: 0, w: 100, h: 100}, 50, 50), 'center');
});

test('units convert and ranges parse', () => {
 near(toMm(12, 'in'), 304.8); near(toMm(30, 'cm'), 300); near(fromMm(25.4, 'px', 300), 300);
 assert.deepEqual(parseRanges('1-4, 9, 12-13', 20), [1, 2, 3, 4, 9, 12, 13]);
 assert.deepEqual(parseRanges('3–1', 5), [1, 2, 3]);
 assert.equal(parseRanges('0-2', 5), null);
 assert.equal(parseRanges('2, x', 5), null);
 assert.equal(parseRanges('', 3)?.length, 3);
});

test('book kinds and page numbers follow the start side', () => {
 assert.equal(bookKinds('left', 20).length, 10);
 const right = bookKinds('right', 20);
 assert.equal(right[0].kind, 'single'); assert.equal(right[0].side, 'right');
 assert.equal(right[right.length - 1].side, 'left');
 assert.equal(right.reduce((n, k) => n + (k.kind === 'single' ? 1 : 2), 0), 20);
 const spec = ALBUM_PRESETS[0];
 const g = geometry(spec, 'spread');
 near(g.w, 606); near(g.fold!, 303); near(g.safe[0].x, 11);
 const design = {id: 'd', kind: 'album' as const, name: 'x', spec, created: 0, spreads: right.map(k => ({id: 'x', kind: k.kind, side: k.side, items: [], bg: {color: '#fff'}, notes: []}))};
 assert.deepEqual(pageMap(design).slice(0, 2), [[1], [2, 3]]);
});

test('segmentation breaks at large time gaps', () => {
 const minute = 60000;
 const times = [0, 1, 2, 3, 200, 201, 202, 203].map(t => t * minute);
 const parts = segment(times.map(() => 1), times, [2, 2], 2, 6);
 assert.deepEqual(parts, [[0, 1, 2, 3], [4, 5, 6, 7]]);
 const empty = segment([1], [0], [2, 2, 2], 2, 6);
 assert.equal(empty.flat().length, 1);
});

test('candidate search fills a landscape page well', () => {
 const c = candidates([1.5, 1.5, 1.5, 1.5], {x: 0, y: 0, w: 300, h: 200}, 4, random(3));
 assert.ok(c.length > 3);
 assert.ok(c[0].score > .8, `score ${c[0].score}`);
});

function photos(n: number): Photo[] {
 return Array.from({length: n}, (_, i) => ({id: 'p' + i, name: `IMG_${String(i).padStart(4, '0')}.jpg`, size: 1, modified: i, type: 'image/jpeg', width: i % 3 ? 6000 : 4000, height: i % 3 ? 4000 : 6000,
  taken: Date.UTC(2026, 10, 25, 10) + i * 60000 + (i >= 20 ? 3600000 : 0), rating: i % 5, favorite: i % 7 === 0, tags: [], keywords: [], stored: false, order: i}));
}
const photoAspect = (list: Photo[]) => (id: string) => {const p = list.find(x => x.id === id)!; return p.width / p.height;};

test('auto design uses every selected photo exactly once and stays inside the spread', () => {
 const list = photos(41);
 list[5].role = 'panorama'; list[5].width = 9000; list[5].height = 3000;
 list[10].role = 'main';
 list[11].group = 'g'; list[12].group = 'g';
 const spec = ALBUM_PRESETS[0];
 const result = autoDesign(list, spec, {...defaultWizard(), seed: 7}, photoAspect(list));
 const placed = result.spreads.flatMap(spreadPhotos);
 assert.equal(placed.length, 41);
 assert.equal(new Set(placed).size, 41);
 const g = geometry(spec, 'spread');
 for (const s of result.spreads) for (const it of s.items) {
  assert.ok(it.x >= -1e-6 && it.y >= -1e-6 && it.x + it.w <= g.w + 1e-6 && it.y + it.h <= g.h + 1e-6);
 }
 const groupSpread = result.spreads.find(s => spreadPhotos(s).includes('p11'))!;
 assert.ok(spreadPhotos(groupSpread).includes('p12'));
 const pano = result.spreads.find(s => spreadPhotos(s).includes('p5'))!;
 assert.equal(spreadPhotos(pano).length, 1);
 assert.equal(pano.items[0].w, g.w);
 const fixed = autoDesign(list, spec, {...defaultWizard(), pages: 24}, photoAspect(list));
 assert.equal(fixed.spreads.length, 12);
 const right = autoDesign(list, {...spec, start: 'right'}, {...defaultWizard(), pages: 20}, photoAspect(list));
 assert.equal(right.spreads[0].kind, 'single');
 assert.equal(right.spreads.flatMap(spreadPhotos).length, 41);
});

test('alternatives and shuffles keep the same photos', () => {
 const list = photos(5), spec = ALBUM_PRESETS[0];
 const r = autoDesign(list, spec, {...defaultWizard(), pages: 2}, photoAspect(list));
 const s = r.spreads[0];
 const before = spreadPhotos(s).sort();
 const alts = alternatives(s, spec, list, {ratio: 'original', spacing: 4, defaults: {spacing: 4, stroke: 0, strokeColor: '#fff', shadow: {opacity: 0, distance: 0, blur: 0, angle: 0, color: '#000'}, radius: 0}}, photoAspect(list), 8, 3);
 assert.ok(alts.length >= 4);
 for (const items of alts) assert.deepEqual(spreadPhotos({...s, items}).sort(), before);
 shuffleImages(s, photoAspect(list), random(2));
 assert.deepEqual(spreadPhotos(s).sort(), before);
 for (const it of s.items) if (it.t === 'block') assert.ok(Number.isFinite((it as Block).w));
 assert.equal(makeUnits(list).length, 5);
});

test('auto design starts new spreads at long breaks in capture time', () => {
 const times: number[] = [];
 let at = 0;
 for (let i = 0; i < 24; i++) {at += ([6, 12, 18].includes(i) ? 90 : 2) * 60000; times.push(at);}
 const parts = segment(Array(24).fill(1), times, Array(6).fill(2), 2, 6);
 const starts = new Set(parts.map(p => p[0]));
 for (const chapter of [6, 12, 18]) assert.ok(starts.has(chapter), `spread starts at photo ${chapter + 1}`);
 const even = segment(Array(24).fill(1), times.map((_, i) => i * 120000), Array(6).fill(2), 2, 6);
 assert.deepEqual(even.map(p => p.length), [4, 4, 4, 4, 4, 4]);
});
