import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseDefaults, type Photo} from '../src/album/model.ts';
import {ALBUM_PRESETS} from '../src/album/units.ts';
import {defaultWizard, designFromPlan, spreadPhotos} from '../src/album/autodesign.ts';
import {ALBUM_SCHEMA, albumContent, readAlbum} from '../src/album/claude.ts';

// Landscape, landscape, portrait, repeating; one shot a minute.
function photos(n: number): Photo[] {
 return Array.from({length: n}, (_, i) => {
  const port = i % 3 === 2;
  return {id: 'p' + i, name: `IMG_${i}.jpg`, width: port ? 4000 : 6000, height: port ? 6000 : 4000, taken: 1_000_000 + i * 60_000, modified: 0,
   rating: 0, favorite: false, tags: [], keywords: [], size: 1, type: 'image/jpeg', stored: false, order: i} as Photo;
 });
}
const aspectFor = (list: Photo[]) => (id: string) => {const p = list.find(x => x.id === id)!; return p.width / p.height;};
const labels = (list: Photo[]) => new Map(list.map((p, i) => [`P${i + 1}`, p.id]));

test('an album plan from Claude is mapped to photo ids and cleaned', () => {
 const list = photos(10);
 const plan = readAlbum({
  title: ' 海邊的午後 ',
  cover: 'p3',
  spreads: [
   {photos: ['P1', 'P2', 'P99'], lead: 'P2', note: '抵達'},
   {photos: ['P2', 'P3'], lead: 'P7', note: '重複的照片會被拿掉'},
   {photos: [], lead: '', note: '空的跨頁'},
   {photos: ['P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'], lead: 'P9', note: '太多張'},
  ],
 }, labels(list), 4);
 assert.equal(plan.title, '海邊的午後');
 assert.equal(plan.cover, 'p2');
 // Unknown and repeated labels go, empty spreads go, a lead not on its spread is dropped.
 assert.deepEqual(plan.spreads[0], {ids: ['p0', 'p1'], lead: 'p1', note: '抵達'});
 assert.deepEqual(plan.spreads[1].ids, ['p2']);
 assert.equal(plan.spreads[1].lead, undefined);
 // Seven photos with at most four a spread: split in two, the lead staying with its part.
 assert.deepEqual(plan.spreads.slice(2).map(s => s.ids), [['p3', 'p4', 'p5'], ['p6', 'p7', 'p8', 'p9']]);
 assert.deepEqual(plan.spreads.slice(2).map(s => s.lead), [undefined, 'p8']);
 assert.equal(plan.spreads.length, 4);
 // Nothing usable: an empty plan, which the caller reports instead of making an empty book.
 assert.deepEqual(readAlbum({spreads: [{photos: ['X1']}]} as never, labels(list), 4).spreads, []);
 assert.deepEqual(readAlbum({} as never, labels(list), 4), {title: '', cover: undefined, spreads: []});
});

test('the album brief tells Claude the book, the look and the language, and labels every thumbnail', () => {
 const list = photos(3);
 list[1].role = 'panorama';
 const content = albumContent({count: 3, look: 'minimal', min: 1, max: 3, singles: true, cover: false, brief: '婚紗外拍', lang: 'zh'},
  list.map((p, i) => ({label: `P${i + 1}`, photo: p, data: 'AAAA', type: 'image/webp'})), aspectFor(list));
 assert.equal(content.length, 7);
 const intro = content[0].type === 'text' ? content[0].text : '';
 assert.ok(intro.includes('婚紗外拍') && intro.includes('zh-TW') && intro.includes('single right-hand page') && intro.includes('no printed cover'));
 assert.ok(content[3].type === 'text' && content[3].text.startsWith('P2') && content[3].text.includes('全景'));
 assert.ok(content[2].type === 'image' && content[2].source.media_type === 'image/webp');
 assert.equal(ALBUM_SCHEMA.additionalProperties, false);
 assert.deepEqual([...ALBUM_SCHEMA.required], ['title', 'cover', 'spreads']);
});

test('a planned book keeps exactly the planned spreads, photos and leads in every look', () => {
 const list = photos(12), aspectOf = aspectFor(list);
 const byId = (id: string) => list.find(p => p.id === id)!;
 const groups = [['p0'], ['p1', 'p2'], ['p3', 'p4', 'p5'], ['p6', 'p7', 'p8', 'p9', 'p10'], ['p11']];
 const plan = {spreads: groups.map((g, i) => ({photos: g.map(byId), lead: i === 2 ? 'p5' : i === 3 ? 'p8' : undefined})), cover: byId('p4')};
 const area = (s: ReturnType<typeof designFromPlan>['spreads'][number], id: string) => {
  for (const it of s.items) if (it.t === 'block' && it.root.t === 'leaf' && it.root.photo === id) return it.w * it.h;
  return 0;
 };
 for (const style of ['minimal', 'magazine', 'mixed'] as const) {
  for (const start of ['left', 'right'] as const) {
   const spec = {...ALBUM_PRESETS[0], start, cover: start === 'left' ? {w: ALBUM_PRESETS[0].pageW, h: ALBUM_PRESETS[0].pageH, spine: 15, wrap: 18} : undefined};
   const r = designFromPlan(plan, spec, {...defaultWizard(), style, seed: 7}, aspectOf, baseDefaults());
   assert.equal(r.spreads.length, groups.length, `${style} ${start}`);
   assert.deepEqual(r.spreads.map(s => spreadPhotos(s).sort()), groups.map(g => g.slice().sort()), `${style} ${start}`);
   assert.equal(r.used, 12);
   // A book that starts on the right opens and closes on single pages.
   if (start === 'right') assert.deepEqual([r.spreads[0].kind, r.spreads[0].side, r.spreads[4].kind, r.spreads[4].side], ['single', 'right', 'single', 'left']);
   else assert.ok(r.spreads.every(s => s.kind === 'spread'));
   // The cover only where the book has one.
   assert.equal(!!r.cover, start === 'left');
   if (r.cover) assert.deepEqual(spreadPhotos(r.cover), ['p4']);
  }
  // In the preset looks the lead is the largest photo on its spread.
  if (style !== 'mixed') {
   const r = designFromPlan(plan, {...ALBUM_PRESETS[0], start: 'left'}, {...defaultWizard(), style, seed: 3}, aspectOf, baseDefaults());
   const s = r.spreads[2], others = ['p3', 'p4'].map(id => area(s, id));
   assert.ok(area(s, 'p5') > 0 && others.every(a => area(s, 'p5') >= a * .99), style);
  }
 }
 // Photos the plan marks main elsewhere do not compete with the lead.
 const marked = list.map(p => p.id === 'p3' ? {...p, role: 'main' as const} : p);
 const r = designFromPlan({spreads: [{photos: ['p3', 'p4', 'p5'].map(id => marked.find(p => p.id === id)!), lead: 'p5'}]}, {...ALBUM_PRESETS[0], start: 'left'}, {...defaultWizard(), style: 'magazine', seed: 1}, aspectOf);
 assert.ok(area(r.spreads[0], 'p5') >= area(r.spreads[0], 'p3') * .99);
});
