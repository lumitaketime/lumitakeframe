import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Photo} from '../src/album/model.ts';
import type {PhotoFeatures} from '../src/album/social.ts';
import {chooseGrouping, groupPhotos, HEAD, layoutGroups, moodGroups, regroup, sceneGroups, shapeGroups, similarHeaps, tagGroups, usefulKinds, type PhotoGroup} from '../src/album/groups.ts';
import {CELL, PITCH, slotBounds, type Pos} from '../src/album/pool.ts';

const MIN = 60e3;
const photo = (i: number, taken: number | undefined, extra: Partial<Photo> = {}): Photo => ({id: 'p' + i, name: `IMG_${String(i).padStart(4, '0')}.jpg`, size: 1, modified: i, type: 'image/jpeg',
 width: 6000, height: 4000, taken, rating: 0, favorite: false, tags: [], keywords: [], stored: false, order: i, ...extra});
const hash = (k: number) => k.toString(16).padStart(16, '0').slice(-16);
const feat = (light: number, warm: number, color: number, h = 0, sharp = 5): PhotoFeatures => ({sharp, light, clip: 0, color, hash: hash(h), warm});
const ctx = (features = new Map<string, PhotoFeatures>(), picked?: string[]) => ({features, aspectOf: () => 1.5, lang: 'zh' as const, picked});
const every = (groups: PhotoGroup[], photos: Photo[]) => {
 const ids = groups.flatMap(g => g.ids);
 assert.equal(ids.length, photos.length, 'each photo once');
 assert.deepEqual(new Set(ids), new Set(photos.map(p => p.id)));
};

test('scenes cut at days and at the long pauses, and say when', () => {
 const day1 = Date.UTC(2026, 5, 6, 9), day2 = Date.UTC(2026, 5, 7, 9);
 const photos: Photo[] = [];
 let i = 0;
 // Day one: a morning run, a pause of two hours, an afternoon run; day two: one run.
 for (let k = 0; k < 12; k++) photos.push(photo(i++, day1 + k * 2 * MIN));
 for (let k = 0; k < 10; k++) photos.push(photo(i++, day1 + 150 * MIN + k * 3 * MIN));
 for (let k = 0; k < 8; k++) photos.push(photo(i++, day2 + k * MIN));
 photos.push(photo(i++, undefined));
 const g = sceneGroups(photos, 'zh');
 every(g, photos);
 assert.deepEqual(g.map(x => x.ids.length), [12, 10, 8, 1]);
 assert.match(g[0].name, /\d+\/\d+（.）\s\d\d:\d\d–\d\d:\d\d/);
 assert.equal(g[3].name, '沒有拍攝時間');
 // A steady stream of photos is not cut into pieces.
 const steady = Array.from({length: 40}, (_, k) => photo(k, day1 + k * 90e3));
 assert.equal(sceneGroups(steady, 'zh').length, 1);
});

test('similar shots stay together with the best first', () => {
 const t0 = Date.UTC(2026, 5, 6, 9);
 const photos = Array.from({length: 9}, (_, k) => photo(k, t0 + (k < 4 ? k * 800 : k * 10 * MIN)));
 const features = new Map(photos.map((p, k) => [p.id, feat(.5, 0, .4, k < 4 ? 1 : k * 0x9f3a7c1b5d, k === 2 ? 9 : 4)]));
 const g = similarHeaps(photos, features, 'zh');
 every(g, photos);
 assert.equal(g[0].ids.length, 4);
 assert.equal(g[0].ids[0], 'p2', 'sharpest of the burst leads');
 assert.match(g[0].name, /相似 4 張/);
 assert.equal(g[g.length - 1].name, '單張');
});

test('light and colour heaps are named by what sets them apart', () => {
 const photos = Array.from({length: 24}, (_, k) => photo(k, Date.UTC(2026, 5, 6, 9) + k * MIN));
 const features = new Map(photos.map((p, k) => [p.id,
  k < 8 ? feat(.8, .2, .7) : k < 16 ? feat(.25, -.15, .5) : feat(.5, 0, .02)]));
 const g = moodGroups(photos, features, 'zh');
 every(g, photos);
 const names = g.map(x => x.name).join(' / ');
 assert.ok(g.some(x => /明亮/.test(x.name) && x.ids.includes('p0')), names);
 assert.ok(g.some(x => /暗調|冷色/.test(x.name) && x.ids.includes('p10')), names);
 assert.ok(g.some(x => x.name.includes('黑白') && x.ids.includes('p20')), names);
 // A set that is all warm still splits, relative to itself.
 const warm = new Map(photos.map((p, k) => [p.id, feat(.55 + (k % 2) * .25, .3, .6)]));
 assert.ok(moodGroups(photos, warm, 'zh').length >= 2);
});

test('orientation, keywords and the recommended pick', () => {
 const t0 = Date.UTC(2026, 5, 6, 9);
 const photos = [photo(0, t0), photo(1, t0 + MIN, {width: 4000, height: 6000}), photo(2, t0 + 2 * MIN, {width: 9000, height: 3000}), photo(3, t0 + 3 * MIN, {width: 4000, height: 4000})];
 const shapes = shapeGroups(photos, id => {const p = photos.find(x => x.id === id)!; return p.width / p.height;}, 'zh');
 assert.deepEqual(shapes.map(g => g.name), ['橫幅', '直幅', '方形', '全景']);
 const tagged = [photo(0, t0, {keywords: ['典禮', '戶外']}), photo(1, t0, {keywords: ['典禮']}), photo(2, t0, {tags: ['宴客']}), photo(3, t0, {tags: ['宴客']}), photo(4, t0)];
 const tags = tagGroups(tagged, 'zh');
 every(tags, tagged);
 assert.deepEqual(tags.map(g => g.name), ['典禮', '宴客', '沒有關鍵字']);
 const many = Array.from({length: 10}, (_, k) => photo(k, t0 + (k < 3 ? k * 500 : k * 5 * MIN)));
 const f = new Map(many.map((p, k) => [p.id, feat(k === 9 ? .04 : .5, 0, .4, k < 3 ? 7 : k * 0x1b873593, k === 0 ? 8 : 5)]));
 const pick = groupPhotos(many, 'pick', ctx(f, ['p0', 'p4', 'p6']));
 every(pick, many);
 assert.deepEqual(pick[0].ids, ['p0', 'p4', 'p6']);
 const skip = pick.find(g => g.id === 'pick-skip')!;
 assert.ok(skip.ids.includes('p1') && skip.ids.includes('p2') && skip.ids.includes('p9'), 'repeats and a dark frame can be skipped');
});

test('the automatic choice suits the set', () => {
 const d = Date.UTC(2026, 5, 6, 9);
 const trip = Array.from({length: 30}, (_, k) => photo(k, d + Math.floor(k / 10) * 864e5 + (k % 10) * 5 * MIN));
 assert.equal(chooseGrouping(trip, ctx()).by, 'scene');
 const burst = Array.from({length: 20}, (_, k) => photo(k, d + Math.floor(k / 4) * 3 * MIN + (k % 4) * 400));
 assert.equal(chooseGrouping(burst, ctx(new Map(burst.map((p, k) => [p.id, feat(.5, 0, .4, Math.floor(k / 4) * 0x51ed270b)])))).by, 'similar');
 const rated = Array.from({length: 12}, (_, k) => photo(k, undefined, {rating: k % 3 ? 3 : 5}));
 assert.equal(chooseGrouping(rated, ctx()).by, 'rating');
 const plain = Array.from({length: 12}, (_, k) => photo(k, undefined));
 const f = new Map(plain.map((p, k) => [p.id, feat(k < 6 ? .8 : .2, 0, .5, k * 0x2545f491)]));
 const c = chooseGrouping(plain, ctx(f));
 assert.equal(c.by, 'mood');
 assert.ok(c.why.length > 4);
 assert.ok(usefulKinds(plain, ctx(f)).includes('mood'));
 assert.ok(!usefulKinds(plain, ctx(f)).includes('rating'), 'no ratings, nothing to group by');
});

test('heaps sit side by side without overlapping, with room for their titles', () => {
 const groups = [12, 3, 7, 1, 20, 5].map((n, g) => Array.from({length: n}, (_, i) => `g${g}-${i}`));
 const at = layoutGroups(groups, 12);
 const pos = Object.fromEntries(at) as Record<string, Pos>;
 const boxes = groups.map(ids => slotBounds(pos, ids)!);
 for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
  const A = boxes[a], B = boxes[b];
  const apart = A.x + A.w + PITCH - CELL <= B.x || B.x + B.w + PITCH - CELL <= A.x || A.y + A.h + HEAD <= B.y || B.y + B.h + HEAD <= A.y;
  assert.ok(apart, `heaps ${a} and ${b} touch`);
 }
 for (const b of boxes) assert.ok(b.x + b.w <= 12 * PITCH);
 // Everything is placed, once.
 assert.equal(at.size, groups.flat().length);
});

test('dragging photos between heaps changes where they belong, and nothing more', () => {
 const groups: PhotoGroup[] = [{id: 'a', name: 'A', ids: ['a1', 'a2', 'a3']}, {id: 'b', name: 'B', ids: ['b1', 'b2']}];
 const pos: Record<string, Pos> = Object.fromEntries(layoutGroups(groups.map(g => g.ids), 10));
 // a1 dropped among b's photos joins b.
 let moved: Record<string, Pos> = {...pos, a1: [pos.b2[0] + 10, pos.b2[1] + 10]};
 let next = regroup(groups, moved, ['a1']);
 assert.deepEqual(next.find(g => g.id === 'b')!.ids.sort(), ['a1', 'b1', 'b2']);
 assert.deepEqual(next.find(g => g.id === 'a')!.ids, ['a2', 'a3']);
 // Dropped far away from every heap, a photo is on its own.
 moved = {...pos, a1: [9000, 9000]};
 next = regroup(groups, moved, ['a1']);
 assert.ok(!next.some(g => g.ids.includes('a1')));
 // A whole heap moved together stays a heap; nudging a photo inside its heap keeps it there.
 moved = {...pos, b1: [pos.b1[0] + 3000, pos.b1[1]], b2: [pos.b2[0] + 3000, pos.b2[1]]};
 assert.deepEqual(regroup(groups, moved, ['b1', 'b2']).find(g => g.id === 'b')!.ids, ['b1', 'b2']);
 moved = {...pos, a2: [pos.a2[0] + 20, pos.a2[1] + 30]};
 assert.ok(regroup(groups, moved, ['a2']).find(g => g.id === 'a')!.ids.includes('a2'));
 // The last photo of a heap dropped on another heap joins it, and the empty heap disappears.
 moved = {...pos, b2: [9000, 9000]};
 const step1 = regroup(groups, moved, ['b2']);
 moved = {...moved, b1: [pos.a1[0] + 8, pos.a1[1] + 5]};
 const step2 = regroup(step1, moved, ['b1']);
 assert.ok(!step2.some(g => g.id === 'b'));
 assert.ok(step2.find(g => g.id === 'a')!.ids.includes('b1'));
});
