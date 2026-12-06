import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CELL, PITCH, clusterAt, columnsFor, fitBox, fitView, gridPositions, inRect, placeNew, poolOrder, readingOrder, slotBounds, zoomAt, type Pos} from '../src/album/pool.ts';
import type {Photo} from '../src/album/model.ts';

const photo = (id: string, name: string, taken: number, rating = 0, favorite = false): Photo => ({id, name, size: 1, modified: 0, taken, type: 'image/jpeg', width: 3, height: 2,
 rating, favorite, tags: [], keywords: [], stored: false, order: 0});

test('grid and reading order round-trip', () => {
 const ids = ['a', 'b', 'c', 'd', 'e'];
 const g = Object.fromEntries(gridPositions(ids, 2));
 assert.deepEqual(g.c, [CELL / 2, CELL / 2 + PITCH]);
 assert.deepEqual(readingOrder(g, ids), ids);
 // A loosely placed row still reads left to right, and a photo dropped lower starts a new row.
 const loose: Record<string, Pos> = {a: [300, 100], b: [100, 130], c: [520, 70], d: [90, 400]};
 assert.deepEqual(readingOrder(loose, ['a', 'b', 'c', 'd']), ['b', 'a', 'c', 'd']);
 assert.equal(columnsFor(100, 1600, 900), 13);
 assert.equal(columnsFor(1, 100, 100), 1);
});

test('pool sorts by time, name, rating and a repeatable shuffle', () => {
 const ps = [photo('a', 'IMG_10.jpg', 3, 2), photo('b', 'IMG_9.jpg', 1, 5), photo('c', 'img_100.jpg', 2, 5, true)];
 assert.deepEqual(poolOrder(ps, 'date'), ['b', 'c', 'a']);
 assert.deepEqual(poolOrder(ps, 'name'), ['b', 'a', 'c']);
 assert.deepEqual(poolOrder(ps, 'rating'), ['c', 'b', 'a']);
 assert.deepEqual(poolOrder(ps, 'import'), ['a', 'b', 'c']);
 assert.deepEqual(poolOrder(ps, 'random', 7), poolOrder(ps, 'random', 7));
 assert.deepEqual([...poolOrder(ps, 'random', 7)].sort(), ['a', 'b', 'c']);
});

test('new photos go below the board and drops form a cluster', () => {
 const pos: Record<string, Pos> = Object.fromEntries(gridPositions(['a', 'b', 'c'], 3, [500, 500]));
 const added = placeNew(pos, ['a', 'b', 'c', 'x', 'y', 'z', 'w'], ['x', 'y', 'z', 'w'], 2);
 // Rows as wide as the existing board, starting under it.
 assert.deepEqual(added.get('x'), [500, 500 + CELL + 56]);
 assert.deepEqual(added.get('w'), [500, 500 + CELL + 56 + PITCH]);
 assert.deepEqual(placeNew({}, ['x'], ['x'], 4).get('x'), [CELL / 2, CELL / 2]);
 const c = clusterAt(['p', 'q', 'r', 's'], [1000, 1000]);
 assert.deepEqual(c.get('p'), [1000 - PITCH / 2, 1000 - PITCH / 2]);
 assert.deepEqual(c.get('s'), [1000 + PITCH / 2, 1000 + PITCH / 2]);
});

test('view fitting, zooming and marquee hits', () => {
 const pos: Record<string, Pos> = {a: [80, 80], b: [80 + PITCH * 9, 80 + PITCH * 4]};
 const b = slotBounds(pos, ['a', 'b'])!;
 assert.deepEqual(b, {x: 0, y: 0, w: CELL + PITCH * 9, h: CELL + PITCH * 4});
 const v = fitView(b, 1000, 600);
 // Fits within the margins and centres the board.
 assert.ok(b.w * v.k <= 1000 - 64 + 1e-9 && b.h * v.k <= 600 - 64 + 1e-9);
 assert.ok(Math.abs(v.x + (b.x + b.w / 2) * v.k - 500) < 1e-9);
 const z = zoomAt({x: 10, y: 20, k: 1}, 2, 110, 220);
 assert.deepEqual(z, {x: -90, y: -180, k: 2});
 assert.equal(zoomAt(z, 1000, 0, 0).k, 4);
 // A wide photo's slot is mostly empty above and below the picture.
 assert.deepEqual(fitBox(2), {w: CELL, h: CELL / 2});
 assert.deepEqual(inRect(pos, ['a', 'b'], () => 2, {x: 0, y: 0, w: 100, h: 30}), []);
 assert.deepEqual(inRect(pos, ['a', 'b'], () => 2, {x: 0, y: 0, w: 100, h: 50}), ['a']);
});
