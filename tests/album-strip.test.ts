import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseDefaults, block, leaf, spread as newSpread, type Photo, type Spread} from '../src/album/model.ts';
import {spreadPhotos} from '../src/album/autodesign.ts';
import {applyPair, applySlide, autoLayout, healPairs, isPair, pairAt, pairBlocks, pairVariations, planSlides, planSpreads, socialSpec, splitPair} from '../src/album/social.ts';
import {alignIn, bounds, composed, crossesSeams, distribute, dropBlocks, fitToPhoto, markFree, onStrip, ownerOf, rehome, slideView, snapGuides, snapSpan} from '../src/album/strip.ts';
import {sameLayout} from '../src/album/social.ts';

const spec = socialSpec('4:5'), W = spec.pageW, H = spec.pageH;
function photos(n: number, shape = (i: number) => i % 3 === 2 ? 'port' : 'land'): Photo[] {
 return Array.from({length: n}, (_, i) => {
  const port = shape(i) === 'port';
  return {id: 'p' + i, name: `IMG_${i}.jpg`, width: port ? 4000 : 6000, height: port ? 6000 : 4000, taken: 1_000_000 + i * 60_000, modified: 0,
   rating: 0, favorite: false, tags: [], keywords: [], size: 1, type: 'image/jpeg', stored: false, order: i} as Photo;
 });
}
const aspectFor = (list: Photo[]) => (id: string) => {const p = list.find(x => x.id === id); return p ? p.width / p.height : 1.5;};
const slides = (n: number) => Array.from({length: n}, () => newSpread('single'));

test('a photo crossing the seam is drawn on both slides, cut at the edge', () => {
 const s = slides(3);
 const b = block({x: W * .6, y: 10, w: W * .8, h: 40}, leaf('a'));
 s[0].items.push(b);
 assert.equal(slideView(s, 0, W).length, 1);
 const onNext = slideView(s, 1, W);
 assert.equal(onNext.length, 1);
 assert.ok(Math.abs(onNext[0].x - (W * .6 - W)) < 1e-9, 'moved into the next slide');
 assert.equal(slideView(s, 2, W).length, 0, 'does not reach two slides on');
 assert.equal(s[0].items[0].x, W * .6, 'the stored item is not changed');
 assert.ok(crossesSeams(s, W));
});

test('earlier slides lie underneath later ones on every slide', () => {
 const s = slides(2);
 s[0].items.push(block({x: W * .5, y: 0, w: W, h: 50}, leaf('under')));
 s[1].items.push(block({x: 10, y: 10, w: 30, h: 30}, leaf('over')));
 const view = slideView(s, 1, W).map(i => i.t === 'block' && i.root.t === 'leaf' ? i.root.photo : '');
 assert.deepEqual(view, ['under', 'over']);
 const design = {id: 'd', kind: 'social', name: 'x', spec, spreads: s} as never;
 assert.equal(composed(design, s[1]).items.length, 2);
});

test('moved items go to the slide that holds their centre', () => {
 const s = slides(3);
 const b = block({x: W * .9, y: 0, w: W * .4, h: 30}, leaf('a'));
 const c = block({x: -W * .8, y: 0, w: W * .4, h: 30}, leaf('c'));
 s[0].items.push(b);
 s[2].items.push(c);
 const moved = rehome(s, W);
 assert.deepEqual(moved.sort(), [b.id, c.id].sort());
 assert.equal(s[1].items.length, 2);
 assert.ok(Math.abs(s[1].items[0].x - (W * .9 - W)) < 1e-9);
 assert.equal(ownerOf(-500, 10, 0, 3, W), 0, 'clamped to the first slide');
 assert.equal(ownerOf(5 * W, 10, 2, 3, W), 2, 'clamped to the last slide');
});

test('two-slide templates stay on the strip and cross the seam', () => {
 const list = photos(3, i => i === 1 ? 'land' : 'port'), aspectOf = aspectFor(list), ids = list.map(p => p.id);
 const crosses = (b: {x: number; w: number}) => b.x < W && b.x + b.w > W;
 for (const l of [...pairVariations(1), ...pairVariations(2), ...pairVariations(3)]) {
  const n = l.template === 'pano' ? 1 : l.template === 'bridge' ? 3 : 2;
  const blocks = pairBlocks(l, ids.slice(0, n), spec, aspectOf, baseDefaults());
  assert.equal(blocks.length, n, l.template);
  for (const b of blocks) {
   assert.ok(b.x >= -1e-6 && b.y >= -1e-6 && b.x + b.w <= 2 * W + 1e-6 && b.y + b.h <= H + 1e-6, `${l.template} stays on the two slides`);
  }
  assert.ok(blocks.some(crosses), `${l.template} crosses the seam`);
  if (l.template === 'bridge') assert.ok(crosses(blocks[1]) && !crosses(blocks[0]) && !crosses(blocks[2]), 'only the middle photo straddles');
  if (l.template !== 'pano') for (const [i, b] of blocks.entries()) {
   const a = aspectOf(ids[i]);
   assert.ok(Math.abs(b.w / b.h - a) < .02, `${l.template} keeps photo ${i} whole`);
  }
 }
 const pano = pairBlocks({template: 'pano'}, ['p1'], spec, aspectOf, baseDefaults());
 assert.deepEqual([pano[0].x, pano[0].y, pano[0].w, pano[0].h], [0, 0, 2 * W, H], 'a landscape fills both slides');
});

test('a pair splits its blocks between the two slides and keeps story order', () => {
 const list = photos(3, () => 'land'), aspectOf = aspectFor(list), ids = list.map(p => p.id);
 const [a, b] = slides(2);
 applyPair(a, b, {template: 'bridge'}, ids, spec, aspectOf, baseDefaults());
 assert.deepEqual([...spreadPhotos(a), ...spreadPhotos(b)], ids);
 assert.equal(a.slide?.pair, 'start');
 assert.equal(b.slide?.pair, 'end');
 assert.equal(b.slide?.template, 'bridge');
 for (const it of b.items) assert.ok(it.x + it.w / 2 >= 0 && it.x + it.w / 2 <= W, 'second slide holds what is centred on it');
 assert.deepEqual(pairAt([a, b], 1)?.ids, ids);
});

test('the planner uses two-slide layouts when asked, and none when off', () => {
 const list = photos(14, i => i % 4 === 3 ? 'port' : 'land'), aspectOf = aspectFor(list);
 const count = (span: 'off' | 'some' | 'more') => {
  let pairs = 0;
  for (let seed = 1; seed <= 6; seed++) {
   const plans = planSlides(list, 9, 'editorial', aspectOf, {seed, span});
   assert.equal(plans.length, 9);
   const ids = plans.flatMap(p => p.photos);
   assert.equal(new Set(ids).size, ids.length);
   plans.forEach((p, i) => {
    if (p.layout.pair === 'start') {pairs++; assert.equal(plans[i + 1]?.layout.pair, 'end'); assert.equal(plans[i + 1].layout.template, p.layout.template);}
    if (p.layout.pair === 'end') {assert.equal(plans[i - 1]?.layout.pair, 'start'); assert.equal(p.photos.length, 0);}
   });
  }
  return pairs;
 };
 assert.equal(count('off'), 0);
 const more = count('more');
 assert.ok(more >= 6, `pairs are common when asked (${more})`);
 assert.ok(count('some') <= more);
 const spreads = planSpreads(planSlides(list, 9, 'editorial', aspectOf, {seed: 2, span: 'more'}), spec, aspectOf, baseDefaults(), '#fff');
 assert.equal(spreads.length, 9);
 assert.ok(crossesSeams(spreads, W));
});

test('a slide laid out on its own takes its partner out of the pair', () => {
 const list = photos(3, () => 'land'), aspectOf = aspectFor(list), ids = list.map(p => p.id);
 const s = slides(3);
 applyPair(s[0], s[1], {template: 'bridge'}, ids, spec, aspectOf, baseDefaults());
 // The second slide gets a photo of its own layout, as the timeline does.
 const second = spreadPhotos(s[1]);
 applySlide(s[1], autoLayout(second, aspectOf, s[1].slide), second, spec, aspectOf, baseDefaults());
 assert.ok(!isPair(s[1].slide?.template));
 healPairs(s, spec, aspectOf, baseDefaults());
 assert.ok(!s[0].slide?.pair && !isPair(s[0].slide?.template));
 assert.ok(!crossesSeams(s, W), 'nothing crosses a seam any more');
 assert.deepEqual([...spreadPhotos(s[0]), ...spreadPhotos(s[1])], ids, 'no photo lost');
});

test('splitting a pair keeps every photo and leaves no crossing', () => {
 const list = photos(1, () => 'land'), aspectOf = aspectFor(list);
 const s: Spread[] = slides(2);
 applyPair(s[0], s[1], {template: 'pano'}, ['p0'], spec, aspectOf, baseDefaults());
 splitPair(s, 1, spec, aspectOf, baseDefaults());
 assert.deepEqual(spreadPhotos(s[0]), ['p0']);
 assert.equal(s[1].slide, undefined);
 assert.ok(!crossesSeams(s, W));
 assert.equal(autoLayout(['p0'], aspectOf, {template: 'pano', pair: 'start'}).template, 'single', 'a pair template is never reused for one slide');
});

test('a photo centred on a seam belongs to the earlier slide, as the two-slide templates place it', () => {
 assert.equal(ownerOf(W - 20, 40, 0, 3, W), 0, 'centre exactly on the seam');
 assert.equal(ownerOf(W - 19, 40, 0, 3, W), 1, 'just past the seam');
 assert.equal(ownerOf(-30, 40, 1, 3, W), 0, 'centre before the slide');
 // A bridge's middle photo stays where applyPair put it after a rehome.
 const s = slides(2);
 applyPair(s[0], s[1], {template: 'bridge'}, ['a', 'b', 'c'], spec, () => 1.5, baseDefaults());
 const before = s.map(x => x.items.map(i => i.id).join());
 assert.deepEqual(rehome(s, W), []);
 assert.deepEqual(s.map(x => x.items.map(i => i.id).join()), before);
});

test('snapping: a moved item lines up with slide edges, centres, margins and other items', () => {
 const g = snapGuides(3, W, H, [{x: 150, y: 20, w: 30, h: 30}]);
 assert.ok(g.xs.includes(W) && g.xs.includes(2 * W), 'seams');
 assert.ok(g.xs.includes(W + W / 2), 'centre of the second slide');
 assert.ok(g.xs.includes(165) && g.ys.includes(35), 'centre of the other item');
 const reach = 2;
 assert.deepEqual(snapSpan(W - 1, 20, g.xs, reach), {v: W, line: W}, 'left edge to the seam');
 assert.deepEqual(snapSpan(W - 10 + .8, 20, g.xs, reach), {v: W - 10, line: W}, 'centre on the seam');
 assert.deepEqual(snapSpan(40, 10, [100], reach), {v: 40}, 'nothing in reach');
});

test('align and distribute', () => {
 const area = {x: 10, y: 10, w: 100, h: 200};
 assert.deepEqual(alignIn({x: 50, y: 60, w: 20, h: 30}, area, 'right'), {x: 90, y: 60});
 assert.deepEqual(alignIn({x: 50, y: 60, w: 20, h: 30}, area, 'middle'), {x: 50, y: 95});
 const rs = [{x: 0, y: 0, w: 10, h: 10}, {x: 100, y: 0, w: 20, h: 10}, {x: 13, y: 0, w: 10, h: 10}];
 assert.deepEqual(distribute(rs, 'x'), [0, 100, 50], 'equal gaps, the ends stay');
 assert.deepEqual(distribute(rs.slice(0, 2), 'x'), [0, 100], 'two items stay put');
 assert.deepEqual(bounds(rs), {x: 0, y: 0, w: 120, h: 10});
 assert.deepEqual(onStrip(2, {x: 5, y: 6, w: 7, h: 8}, W), {x: 2 * W + 5, y: 6, w: 7, h: 8});
});

test('dropped photos get frames shaped like the photos, along the strip from the pointer', () => {
 const aspect = (id: string) => id === 'port' ? 2 / 3 : 1.5;
 const out = dropBlocks(['land', 'port'], W * 1.5, H / 2, 3, W, H, aspect, baseDefaults());
 assert.equal(out.length, 2);
 const [a, b] = out;
 assert.equal(a.slide, 1, 'the first photo goes to the slide under the pointer');
 assert.ok(Math.abs(a.block.x + a.block.w / 2 - W / 2) < 1e-9, 'centred on the pointer, in that slide\'s coordinates');
 assert.ok(Math.abs(a.block.w / a.block.h - 1.5) < 1e-9 && Math.abs(b.block.w / b.block.h - 2 / 3) < 1e-9, 'photo shape');
 assert.ok(b.slide >= a.slide && onStrip(b.slide, b.block, W).x > onStrip(a.slide, a.block, W).x, 'the next one further along');
 const late = dropBlocks(['land'], 3 * W + 50, -20, 3, W, H, aspect, baseDefaults())[0];
 assert.equal(late.slide, 2, 'kept on the strip');
 assert.ok(late.block.y >= 0 && late.block.x + late.block.w <= W + 1e-9);
});

test('a frame fits its photo, keeping centre and area; a hand-arranged slide matches no template', () => {
 const b = block({x: 10, y: 10, w: 60, h: 60}, leaf('a'));
 fitToPhoto(b, () => 1.5);
 assert.ok(Math.abs(b.w / b.h - 1.5) < 1e-9 && Math.abs(b.w * b.h - 3600) < 1e-6);
 assert.ok(Math.abs(b.x + b.w / 2 - 40) < 1e-9 && Math.abs(b.y + b.h / 2 - 40) < 1e-9);
 const s = slides(1)[0];
 applySlide(s, {template: 'single', pos: 'mid', align: 'center'}, ['a'], spec, () => 1.5, baseDefaults());
 assert.ok(sameLayout(s.slide, {template: 'single', pos: 'mid', align: 'center'}));
 markFree(s);
 assert.equal(s.slide?.free, true);
 assert.ok(!sameLayout(s.slide, {template: 'single', pos: 'mid', align: 'center'}), 'the panel no longer marks the template as current');
 applySlide(s, {template: 'single', pos: 'high', align: 'left'}, ['a'], spec, () => 1.5, baseDefaults());
 assert.ok(!s.slide?.free, 'choosing a layout again clears it');
 const empty = slides(1)[0];
 markFree(empty);
 assert.deepEqual(empty.slide, {template: 'single', free: true});
});
