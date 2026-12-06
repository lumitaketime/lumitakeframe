import {test} from 'node:test';
import assert from 'node:assert/strict';
import {block, leaf, project, spread, uid, type Design, type Node, type Photo} from '../src/album/model.ts';
import {ALBUM_PRESETS, geometry} from '../src/album/units.ts';
import {designSequence, sequenceCsv, sequenceNames, showSequence, spreadOrder} from '../src/album/sequence.ts';

const photo = (id: string, name = `${id}.JPG`, order = 0): Photo => ({id, name, size: 1, modified: Date.UTC(2026, 4, 9, 12), type: 'image/jpeg', width: 3000, height: 2000,
 rating: 0, favorite: false, tags: [], keywords: [], stored: false, order});
const aspect = () => 1.5;
const split = (dir: 'row' | 'col', kids: Node[]): Node => ({t: 'split', id: uid(), dir, kids, w: kids.map(() => 1)});

function design(): Design {
 const spec = ALBUM_PRESETS[3]; // 30 × 20 cm, two pages side by side
 const g = geometry(spec, 'spread');
 const left = g.pages[0], right = g.pages[1];
 const s1 = spread('spread');
 // Left page: a tall photo beside two stacked ones. Right page: a 2 × 2 grid.
 s1.items.push(block({...left}, split('row', [leaf('a'), split('col', [leaf('b'), leaf('c')])])));
 s1.items.push(block({...right}, split('col', [split('row', [leaf('d'), leaf('e')]), split('row', [leaf('f'), leaf('g')])])));
 const s2 = spread('spread');
 s2.items.push(block({...right}, leaf('h')));
 s2.items.push(block({...left}, leaf('a')));
 const cover = spread('cover');
 return {id: 'd', kind: 'album', name: 'Wedding', spec, spreads: [s1, s2], cover, created: 0};
}

test('album photos are read page by page, row by row', () => {
 const d = design();
 assert.deepEqual(spreadOrder(d.spreads[0], d, aspect, 'rows').map(c => c.photo), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
 assert.deepEqual(spreadOrder(d.spreads[0], d, aspect, 'columns').map(c => c.photo), ['a', 'b', 'c', 'd', 'f', 'e', 'g']);
 // Block order in the file does not matter: the left page comes first.
 assert.deepEqual(spreadOrder(d.spreads[1], d, aspect, 'rows').map(c => [c.photo, c.side]), [['a', 0], ['h', 1]]);
});

test('sequence skips repeats, keeps pages and can add unused photos', () => {
 const d = design();
 const photos = 'abcdefghxy'.split('').map((id, i) => photo(id, undefined, 10 - i));
 const once = designSequence(d, photos, aspect, {cover: true, order: 'rows', repeats: false, unused: false});
 assert.deepEqual(once.map(i => i.photo), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
 assert.deepEqual(once.map(i => i.page), [1, 1, 1, 2, 2, 2, 2, 4]);
 const all = designSequence(d, photos, aspect, {cover: false, order: 'rows', repeats: true, unused: true});
 assert.deepEqual(all.map(i => i.photo), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'a', 'h', 'y', 'x']);
 assert.equal(all.at(-1)?.placed, false);
 // Photos that were deleted from the project are left out.
 assert.equal(designSequence(d, photos.filter(p => p.id !== 'e'), aspect, {cover: false, order: 'rows', repeats: false, unused: false}).length, 7);
});

test('slideshow order follows the slides', () => {
 const p = project('P');
 const d = design();
 p.designs.push(d);
 p.photos = 'abcdefgh'.split('').map(id => photo(id));
 const sh = {slides: [{id: '1', t: 'photo', photo: 'h', fit: 'contain'}, {id: '2', t: 'spread', design: 'd', spread: d.spreads[1].id}, {id: '3', t: 'title', title: '', sub: ''}]} as never;
 assert.deepEqual(showSequence(sh, p, aspect, {cover: false, order: 'rows', repeats: true, unused: false}).map(i => [i.photo, i.page]), [['h', 1], ['a', 2], ['h', 2]]);
});

test('file names follow the pattern and stay unique', () => {
 const items = [photo('a', 'IMG_0001.JPG'), photo('b', 'IMG_0002.heic'), photo('c', 'DSC 9.jpeg')].map((p, i) => ({photo: p, page: i * 6}));
 const base = {digits: 3, start: 1, step: 1, ext: 'keep' as const, lower: false};
 const ctx = {album: 'Wedding', project: 'Lin & Chen'};
 assert.deepEqual(sequenceNames(items, {...base, template: '{name}_{n}'}, ctx), ['IMG_0001_001.JPG', 'IMG_0002_002.heic', 'DSC 9_003.jpeg']);
 assert.deepEqual(sequenceNames(items, {...base, template: '婚禮_{n}', digits: 4, ext: 'jpg'}, ctx), ['婚禮_0001.jpg', '婚禮_0002.jpg', '婚禮_0003.jpg']);
 assert.deepEqual(sequenceNames(items, {...base, template: '{album}-p{page}-{n}', start: 10, step: 10, lower: true}, ctx), ['wedding-p00-010.jpg', 'wedding-p06-020.heic', 'wedding-p12-030.jpeg']);
 assert.deepEqual(sequenceNames(items, {...base, template: '{project}/{date}', ext: 'jpg'}, ctx), ['Lin & Chen-20260509.jpg', 'Lin & Chen-20260509_2.jpg', 'Lin & Chen-20260509_3.jpg']);
 // Names that differ only in letter case clash on macOS and Windows.
 assert.deepEqual(sequenceNames([photo('a', 'A.jpg'), photo('b', 'a.JPG')].map(p => ({photo: p, page: 1})), {...base, template: '{name}', lower: true}, ctx), ['a.jpg', 'a_2.jpg']);
 // The number widens when the sequence outgrows the chosen digits.
 const many = Array.from({length: 1200}, (_, i) => ({photo: photo(String(i), `x${i}.jpg`), page: 1}));
 assert.equal(sequenceNames(many, {...base, template: '{n}'}, ctx).at(-1), '1200.jpg');
 // An empty result falls back to the number.
 assert.deepEqual(sequenceNames(items.slice(0, 1), {...base, template: '???'}, ctx), ['-.JPG']);
 assert.deepEqual(sequenceNames(items.slice(0, 1), {...base, template: '  '}, ctx), ['001.JPG']);
});

test('csv lists every renamed file', () => {
 const csv = sequenceCsv([{name: 'a, b.jpg', original: 'x.jpg', page: 0, placed: true}, {name: 'c.jpg', original: 'y "1".jpg', page: 3, placed: true}, {name: 'd.jpg', original: 'z.jpg', page: 0, placed: false}]);
 assert.equal(csv, '﻿#,file,original,page\r\n1,"a, b.jpg",x.jpg,cover\r\n2,c.jpg,"y ""1"".jpg",3\r\n3,d.jpg,z.jpg,\r\n');
});
