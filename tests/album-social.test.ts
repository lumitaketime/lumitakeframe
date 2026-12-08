import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseDefaults, type Photo} from '../src/album/model.ts';
import {pxAt} from '../src/album/units.ts';
import {spreadPhotos} from '../src/album/autodesign.ts';
import {spread as newSpread} from '../src/album/model.ts';
import {applySlide, autoLayout, buildSlides, hashDistance, imageFeatures, pairBlocks, pickLocal, planSlides, scorePhotos, similarGroups, slideBlocks, slideVariations, socialSpec,
 sourcePhotos, targetCount, type PhotoFeatures} from '../src/album/social.ts';

// Landscape, landscape, portrait, repeating; one shot a minute.
function photos(n: number, shape = (i: number) => i % 3 === 2 ? 'port' : 'land'): Photo[] {
 return Array.from({length: n}, (_, i) => {
  const port = shape(i) === 'port';
  return {id: 'p' + i, name: `IMG_${i}.jpg`, width: port ? 4000 : 6000, height: port ? 6000 : 4000, taken: 1_000_000 + i * 60_000, modified: 0,
   rating: 0, favorite: false, tags: [], keywords: [], size: 1, type: 'image/jpeg', stored: false, order: i} as Photo;
 });
}
const aspectFor = (list: Photo[]) => (id: string) => {const p = list.find(x => x.id === id)!; return p.width / p.height;};

test('slides are exactly 1080 px wide at every ratio', () => {
 for (const [r, h] of [['4:5', 1350], ['3:4', 1440], ['1:1', 1080]] as const) {
  const s = socialSpec(r);
  assert.equal(pxAt(s.pageW, s.dpi), 1080);
  assert.equal(pxAt(s.pageH, s.dpi), h);
  assert.equal(s.bleed, 0);
 }
});

test('the planner fills the requested number of slides and places each photo at most once', () => {
 const list = photos(14), aspectOf = aspectFor(list);
 for (const style of ['editorial', 'bold', 'collage'] as const) {
  const plans = planSlides(list, 8, style, aspectOf, {seed: 3});
  assert.equal(plans.length, 8, style);
  const ids = plans.flatMap(p => p.photos);
  assert.equal(new Set(ids).size, ids.length, style);
  // Only the second slide of a two-slide layout holds no photo of its own.
  for (const p of plans) assert.ok(p.photos.length >= 1 || p.layout.pair === 'end');
 }
});

test('neighbouring slides do not repeat a layout when there is a choice', () => {
 const list = photos(12), aspectOf = aspectFor(list);
 for (const seed of [1, 2, 3]) {
  const plans = planSlides(list, 8, 'editorial', aspectOf, {seed});
  let repeats = 0;
  // The two slides of a pair share their layout; compare each layout with the one before it.
  const units = plans.filter(p => p.layout.pair !== 'end');
  for (let i = 1; i < units.length; i++) if (units[i].layout.preset === units[i - 1].layout.preset) repeats++;
  assert.ok(repeats <= 1, units.map(p => p.layout.preset).join(','));
  assert.ok(units.every(p => p.layout.preset), 'every slide gets a ready-made layout');
 }
});

test('landscapes are never put in a portrait frame when planning', () => {
 const list = photos(20, () => 'land'), aspectOf = aspectFor(list), spec = socialSpec('4:5');
 for (const style of ['editorial', 'bold', 'collage'] as const) {
  const plans = planSlides(list, 10, style, aspectOf, {seed: 2});
  for (const p of plans) {
   if (p.layout.pair === 'end') continue;
   const blocks = p.layout.pair === 'start' ? pairBlocks(p.layout, p.photos, spec, aspectOf, baseDefaults()) : slideBlocks(p.layout, p.photos, spec, aspectOf, baseDefaults());
   for (const b of blocks) assert.ok(b.w / b.h > .93, `${style} ${p.layout.preset}: a landscape in a portrait frame`);
  }
 }
});

test('the first and last photo stay on the first and last slide', () => {
 const list = photos(11), aspectOf = aspectFor(list);
 const plans = planSlides(list, 6, 'editorial', aspectOf, {seed: 4, keepFirst: true, keepLast: true});
 assert.equal(plans[0].photos[0], 'p0');
 assert.ok(plans[plans.length - 1].photos.includes('p10'));
 // The cover holds one photo.
 assert.equal(plans[0].photos.length, 1);
});

test('fewer photos than slides: one slide per photo, or a photo across two slides', () => {
 const list = photos(3), aspectOf = aspectFor(list);
 assert.equal(planSlides(list, 8, 'editorial', aspectOf, {span: 'off'}).length, 3);
 const spread = planSlides(list, 8, 'editorial', aspectOf);
 assert.ok(spread.length >= 3 && spread.length <= 6, String(spread.length));
 for (const p of spread) assert.ok(p.photos.length >= 1 || p.layout.pair === 'end');
 assert.deepEqual(planSlides([], 8, 'editorial', aspectOf), []);
});

test('slide blocks stay on the page and keep the photo shape where they do not crop', () => {
 const list = photos(6), aspectOf = aspectFor(list);
 for (const r of ['4:5', '3:4', '1:1'] as const) {
  const spec = socialSpec(r);
  for (const n of [1, 2, 3, 4, 6]) {
   const ids = list.slice(0, n).map(p => p.id);
   for (const layout of slideVariations(n)) {
    const blocks = slideBlocks(layout, ids, spec, aspectOf, baseDefaults());
    assert.equal(blocks.length, n, `${r} ${layout.template} ${n}`);
    for (const b of blocks) {
     assert.ok(b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= spec.pageW + 0.01 && b.y + b.h <= spec.pageH + 0.01, `${r} ${JSON.stringify(layout)} off the page`);
    }
    if (['single', 'tall', 'stagger', 'duo'].includes(layout.template) || (layout.template === 'bleed' && aspectOf(ids[0]) > 1)) {
     blocks.forEach((b, i) => assert.ok(Math.abs(b.w / b.h - aspectOf(ids[i])) < 0.01, `${r} ${layout.template} crops`));
    }
   }
  }
 }
 // Full bleed covers the whole page.
 const spec = socialSpec('4:5');
 const [b] = slideBlocks({template: 'bleed'}, ['p2'], spec, aspectOf, baseDefaults()); // a portrait
 assert.deepEqual([b.x, b.y, b.w, b.h], [0, 0, spec.pageW, spec.pageH]);
});

test('a slide changed by hand gets a ready-made layout for its photos', () => {
 const list = photos(6), aspectOf = aspectFor(list), spec = socialSpec('4:5');
 const frames = (ids: string[]) => slideBlocks(autoLayout(ids, aspectOf), ids, spec, aspectOf, baseDefaults());
 for (const ids of [['p2'], ['p0'], ['p0', 'p1'], ['p0', 'p1', 'p2'], ['p0', 'p1', 'p2', 'p3']]) {
  const l = autoLayout(ids, aspectOf);
  assert.ok(l.preset, ids.join());
  assert.equal(frames(ids).length, ids.length, ids.join());
 }
 // A portrait goes in a portrait frame, a landscape in a landscape one.
 assert.ok(frames(['p2'])[0].w / frames(['p2'])[0].h < 1);
 assert.ok(frames(['p0'])[0].w / frames(['p0'])[0].h > 1);
 assert.equal(autoLayout(['p0', 'p1', 'p2', 'p3', 'p4'], aspectOf).template, 'grid');
 assert.equal(autoLayout([], aspectOf).preset, undefined, 'no photos, no frames');
 // A slide's own layout is kept while it still holds as many photos.
 assert.equal(autoLayout(['p0', 'p1'], aspectOf, {template: 'single', preset: 'duo'}).preset, 'duo');
});

function gradient(w: number, h: number, f: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
 const out = new Uint8ClampedArray(w * h * 4);
 for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {const [r, g, b] = f(x, y); out.set([r, g, b, 255], (y * w + x) * 4);}
 return out;
}

test('a slide keeps its photos in story order, also when mirrored', () => {
 const list = photos(4), aspectOf = aspectFor(list), spec = socialSpec('4:5');
 for (const layout of [{template: 'stagger', mirror: true}, {template: 'trio', mirror: true}, {template: 'duo', offset: true}] as const) {
  const ids = layout.template === 'trio' ? ['p0', 'p1', 'p2'] : ['p1', 'p0'];
  const sp = newSpread('single');
  applySlide(sp, layout, ids, spec, aspectOf, baseDefaults());
  assert.deepEqual(spreadPhotos(sp), ids, layout.template);
  // Laying it out again from its own photos changes nothing.
  const before = JSON.stringify(sp.items.map(i => [i.x, i.y, i.w, i.h]));
  applySlide(sp, layout, spreadPhotos(sp), spec, aspectOf, baseDefaults());
  assert.equal(JSON.stringify(sp.items.map(i => [i.x, i.y, i.w, i.h])), before, layout.template);
  assert.deepEqual(spreadPhotos(sp), ids, layout.template);
 }
});

test('image features: sharp edges, exposure and near-duplicate hashes', () => {
 const w = 64, h = 48;
 const checker = imageFeatures(gradient(w, h, (x, y) => ((x >> 2) + (y >> 2)) % 2 ? [255, 255, 255] : [0, 0, 0]), w, h);
 const smooth = imageFeatures(gradient(w, h, x => [x * 4, x * 4, x * 4]), w, h);
 assert.ok(checker.sharp > smooth.sharp);
 const dark = imageFeatures(gradient(w, h, () => [5, 5, 5]), w, h);
 assert.ok(dark.light < .05 && dark.clip > .9);
 const a = imageFeatures(gradient(w, h, (x, y) => [x * 4, y * 5, 128]), w, h);
 const b = imageFeatures(gradient(w, h, (x, y) => [Math.min(255, x * 4 + 3), y * 5, 128]), w, h);
 const c = imageFeatures(gradient(w, h, (x, y) => [255 - x * 4, 255 - y * 5, 30]), w, h);
 assert.ok(hashDistance(a.hash, b.hash) <= 4);
 assert.ok(hashDistance(a.hash, c.hash) > 20);
 const colourful = imageFeatures(gradient(w, h, x => x % 2 ? [250, 20, 20] : [20, 20, 250]), w, h);
 assert.ok(colourful.color > smooth.color);
});

test('bursts are grouped and only their best photo is picked', () => {
 const list = photos(12);
 // p3, p4, p5 are a burst a second apart; p4 is the favourite.
 list[4].taken = list[3].taken! + 1000; list[5].taken = list[3].taken! + 2000; list[4].favorite = true;
 const features = new Map<string, PhotoFeatures>();
 const groups = similarGroups(list.slice().sort((a, b) => a.taken! - b.taken!), features);
 assert.ok(groups.some(g => g.length === 3));
 const pick = pickLocal({pool: list, count: 8, style: 'editorial', features, seed: 1, lang: 'zh'}, aspectFor(list));
 assert.equal(pick.ids.length, 8);
 assert.ok(pick.ids.includes('p4'));
 assert.ok(!pick.ids.includes('p3') && !pick.ids.includes('p5'));
 assert.equal(pick.ids[0], pick.cover);
 assert.equal(pick.ids[pick.ids.length - 1], pick.closer);
 assert.ok(pick.reasons.p4.includes('最愛'));
});

test('picks cover the whole shoot instead of one moment', () => {
 // 40 photos; the first 20 are rated 3 stars, all in the first 20 minutes.
 const list = photos(40);
 for (let i = 0; i < 20; i++) list[i].rating = 3;
 const pick = pickLocal({pool: list, count: 10, style: 'editorial', features: new Map(), seed: 1, lang: 'en'}, aspectFor(list));
 const late = pick.ids.filter(id => Number(id.slice(1)) >= 20).length;
 assert.ok(late >= 2, `only ${late} from the second half`);
});

test('scores prefer rated, favourite and sharp photos and penalise tiny files', () => {
 const list = photos(4);
 list[1].rating = 5; list[2].favorite = true; list[3].width = 800; list[3].height = 600;
 const s = scorePhotos(list, new Map());
 assert.ok(s.get('p1')! > s.get('p0')! && s.get('p2')! > s.get('p0')! && s.get('p3')! < s.get('p0')!);
});

test('photo sources and target counts', () => {
 const list = photos(10);
 list[2].favorite = true; list[3].rating = 4;
 assert.deepEqual(sourcePhotos(list, {source: 'favorites', minRating: 0}).map(p => p.id), ['p2']);
 assert.deepEqual(sourcePhotos(list, {source: 'rated', minRating: 3}).map(p => p.id), ['p3']);
 assert.deepEqual(sourcePhotos(list, {source: 'selected', minRating: 0}, ['p5', 'p6']).map(p => p.id), ['p5', 'p6']);
 assert.equal(targetCount(8, 'editorial', 100), 9);
 assert.equal(targetCount(8, 'collage', 100), 15);
 assert.equal(targetCount(8, 'bold', 5), 5);
});

test('building a post makes single-page slides with remembered templates', () => {
 const list = photos(16), aspectOf = aspectFor(list), spec = socialSpec('4:5');
 const pick = pickLocal({pool: list, count: targetCount(8, 'editorial', list.length), style: 'editorial', features: new Map(), seed: 1, lang: 'zh'}, aspectOf);
 const slides = buildSlides(pick, id => list.find(p => p.id === id), 8, 'editorial', spec, aspectOf, baseDefaults(), '#ffffff', 1);
 assert.equal(slides.length, 8);
 for (const s of slides) {
  assert.equal(s.kind, 'single');
  assert.ok(s.slide);
  assert.equal(s.bg.color, '#ffffff');
 }
 assert.ok(slides[0].items.some(i => i.t === 'block' && i.root.t === 'leaf' && i.root.photo === pick.cover));
});

test('Claude answers are mapped back to photo ids, cleaned and topped up', async () => {
 const {readPick, promptContent, PICK_SCHEMA} = await import('../src/album/claude.ts');
 const labels = new Map([['P1', 'a'], ['P2', 'b'], ['P3', 'c'], ['P4', 'd'], ['P5', 'e']]);
 const fallback = {ids: ['e', 'd', 'c', 'b', 'a'], reasons: {e: 'local'}};
 const r = readPick({picks: [{id: 'p2', reason: '眼神'}, {id: 'P9', reason: 'x'}, {id: 'P2', reason: 'dup'}, {id: 'P4', reason: '細節'}], cover: 'P2', closer: 'P4', caption: ' 謝謝 ', hashtags: ['wedding', '#婚禮']}, labels, 4, fallback);
 assert.deepEqual(r.ids, ['b', 'e', 'c', 'd']);
 assert.equal(r.cover, 'b');
 assert.equal(r.closer, 'd');
 assert.equal(r.reasons.b, '眼神');
 assert.equal(r.caption, '謝謝');
 assert.deepEqual(r.hashtags, ['#wedding', '#婚禮']);
 // A cover Claude did not list is still first; nothing is invented when the answer is empty.
 const empty = readPick({}, labels, 2, fallback);
 assert.deepEqual(empty.ids, ['e', 'd']);
 const list = photos(2);
 const content = promptContent({pool: list, count: 2, style: 'editorial', ratio: '4:5', brief: '訂婚', seed: 1, lang: 'zh'},
  list.map((p, i) => ({label: `P${i + 1}`, photo: p, data: 'AAAA', type: 'image/jpeg'})), aspectFor(list));
 assert.equal(content.length, 5);
 assert.ok(content[0].type === 'text' && content[0].text.includes('訂婚') && content[0].text.includes('zh-TW'));
 assert.ok(content[2].type === 'image');
 assert.equal(PICK_SCHEMA.additionalProperties, false);
});

test('hash distance counts differing bits, upper or lower case', () => {
 const naive = (a: string, b: string) => {let d = 0; for (let i = 0; i < a.length; i++) {let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) {d += x & 1; x >>= 1;}} return d;};
 let s = 3; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
 for (let k = 0; k < 200; k++) {
  const a = Array.from({length: 16}, () => Math.floor(rnd() * 16).toString(16)).join('');
  const b = Array.from({length: 16}, () => Math.floor(rnd() * 16).toString(16)).join('');
  assert.equal(hashDistance(a, b), naive(a, b));
  assert.equal(hashDistance(a.toUpperCase(), b), naive(a, b));
 }
 assert.equal(hashDistance('', 'ff'), 64);
 assert.equal(hashDistance('f', 'ff'), 64);
});

test('the smart pick stays fast and repeatable on a big shoot', () => {
 const n = 800;
 let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
 const pool = photos(n, () => rnd() < .35 ? 'port' : 'land').map((p, i) => ({...p, rating: Math.floor(rnd() * 6), taken: 1_000_000 + i * 40_000}));
 const hex = () => Array.from({length: 16}, () => Math.floor(rnd() * 16).toString(16)).join('');
 const features = new Map(pool.map(p => [p.id, {sharp: rnd() * 5, light: .5, clip: 0, color: rnd(), hash: hex()}]));
 const aspect = aspectFor(pool);
 const t = performance.now();
 const a = pickLocal({pool, count: 220, style: 'editorial', features, seed: 5, lang: 'en'}, aspect);
 const ms = performance.now() - t;
 assert.equal(a.ids.length, 220);
 assert.equal(new Set(a.ids).size, 220);
 assert.ok(ms < 2000, `picking 220 of ${n} took ${ms.toFixed(0)} ms`);
 assert.deepEqual(pickLocal({pool, count: 220, style: 'editorial', features, seed: 5, lang: 'en'}, aspect).ids, a.ids);
});
