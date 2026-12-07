import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseDefaults, spread, type Design, type Photo} from '../src/album/model.ts';
import {ALBUM_PRESETS} from '../src/album/units.ts';
import {spreadPhotos} from '../src/album/autodesign.ts';
import {joinSpreads, placePhotos, placements, relayout, removePhoto, splitSpread, type LayoutContext} from '../src/album/timeline.ts';

function photos(n: number): Photo[] {
 return Array.from({length: n}, (_, i) => ({id: 'p' + i, name: `IMG_${i}.jpg`, width: i % 3 ? 3000 : 2000, height: i % 3 ? 2000 : 3000, taken: 1000 + i, rating: 0, favorite: false, tags: [], size: 1, type: 'image/jpeg'}) as unknown as Photo);
}
const list = photos(10);
const spec = ALBUM_PRESETS[0];
const ctx: LayoutContext = {spec, ratio: 'original', spacing: spec.spacing, defaults: baseDefaults(), aspectOf: id => {const p = list.find(x => x.id === id)!; return p.width / p.height;}, photo: id => list.find(p => p.id === id)};
function album(groups: string[][]): Design {
 const d = {id: 'd', kind: 'album', name: 'A', spec, spreads: [], created: 0} as unknown as Design;
 for (const g of groups) {const s = spread(); relayout(s, g, ctx); d.spreads.push(s);}
 return d;
}
const ids = (d: Design) => d.spreads.map(spreadPhotos).map(g => [...g].sort());

test('relayout keeps text and notes and places every photo once', () => {
 const s = spread();
 s.items.push({t: 'text', id: 'tx', x: 0, y: 0, w: 10, h: 10} as never);
 s.notes.push({id: 'n', x: 1, y: 1, text: 'hi', from: 'client', done: false, at: 0});
 relayout(s, ['p0', 'p1', 'p2'], ctx);
 assert.deepEqual([...spreadPhotos(s)].sort(), ['p0', 'p1', 'p2']);
 assert.ok(s.items.some(i => i.id === 'tx'));
 assert.equal(s.notes.length, 1);
});

test('cutting a spread moves the later photos to a new spread after it', () => {
 const d = album([['p0', 'p1', 'p2', 'p3'], ['p4']]);
 const order = spreadPhotos(d.spreads[0]);
 const next = splitSpread(d, 0, 2, ctx);
 assert.ok(next);
 assert.equal(d.spreads.length, 3);
 assert.deepEqual([...spreadPhotos(d.spreads[0])].sort(), order.slice(0, 2).sort());
 assert.deepEqual([...spreadPhotos(d.spreads[1])].sort(), order.slice(2).sort());
 assert.equal(splitSpread(d, 0, 0, ctx), undefined, 'a cut before the first photo does nothing');
});

test('joining two spreads keeps all photos and the notes of both', () => {
 const d = album([['p0', 'p1'], ['p2', 'p3', 'p4'], ['p5']]);
 d.spreads[1].notes.push({id: 'n', x: 1, y: 1, text: 'move', from: 'client', done: false, at: 0});
 assert.ok(joinSpreads(d, 0, ctx));
 assert.deepEqual(ids(d), [['p0', 'p1', 'p2', 'p3', 'p4'], ['p5']]);
 assert.equal(d.spreads[0].notes.length, 1);
 assert.equal(joinSpreads(d, 1, ctx), false, 'the last spread has nothing to join');
});

test('placing photos moves them from other spreads instead of copying', () => {
 const d = album([['p0', 'p1', 'p2'], ['p3', 'p4']]);
 placePhotos(d, 1, 0, ['p1', 'p9'], ctx);
 assert.deepEqual(ids(d), [['p0', 'p2'], ['p1', 'p3', 'p4', 'p9']]);
 const where = placements(d);
 assert.equal(where.get('p9')?.spread, 1);
 assert.equal(where.get('p0')?.spread, 0);
});

test('placing within the same spread reorders around the moved photo', () => {
 const d = album([['p0', 'p1', 'p2', 'p3']]);
 const order = spreadPhotos(d.spreads[0]);
 placePhotos(d, 0, 4, [order[0]], ctx);
 assert.equal(spreadPhotos(d.spreads[0]).length, 4);
 removePhoto(d, 0, order[0], ctx);
 assert.deepEqual([...spreadPhotos(d.spreads[0])].sort(), order.slice(1).sort());
});
