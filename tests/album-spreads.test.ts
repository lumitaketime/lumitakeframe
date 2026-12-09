import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Block, Photo} from '../src/album/model.ts';
import {baseDefaults} from '../src/album/model.ts';
import {ALBUM_PRESETS, bookKinds, geometry} from '../src/album/units.ts';
import {autoDesign, defaultWizard, smartCount, spreadPhotos} from '../src/album/autodesign.ts';
import {layoutFrames, layoutId, layoutItems, layoutName, layoutSlots, planSpreads, spreadChoices, spreadLayouts} from '../src/album/spreads.ts';

const specs = ['30 × 30 cm', '30 × 20 cm', 'A4 直式 Portrait'].map(n => ALBUM_PRESETS.find(s => s.name === n)!);
const photo = (i: number, port = false, extra: Partial<Photo> = {}): Photo => ({id: 'p' + i, name: `IMG_${i}.jpg`, size: 1, modified: 0, type: 'image/jpeg',
 width: port ? 4000 : 6000, height: port ? 6000 : 4000, taken: Date.UTC(2026, 5, 1, 10) + i * 600000, rating: 0, favorite: false, tags: [], keywords: [], stored: false, order: i, ...extra});
const shots = Array.from({length: 30}, (_, i) => photo(i, i % 3 === 1));
const aspects = new Map(shots.map(p => [p.id, p.width / p.height]));
const aspectOf = (id: string) => aspects.get(id) ?? 1.5;

test('every spread layout stays on the paper; outer edges bleed, the fold does not', () => {
 for (const spec of specs) for (const kind of ['spread', 'single'] as const) {
  const g = geometry(spec, kind);
  for (const {l} of [...spreadLayouts(kind, 'minimal'), ...spreadLayouts(kind, 'magazine')]) {
   for (const s of layoutSlots(l, spec, kind)) {
    const r = s.rect;
    assert.ok(r.x >= -.01 && r.y >= -.01 && r.x + r.w <= g.w + .01 && r.y + r.h <= g.h + .01, `${spec.name} ${kind} ${layoutId(l)} off the paper`);
    assert.ok(r.w > 10 && r.h > 10, `${layoutId(l)} too small`);
   }
  }
 }
 const spec = specs[0], g = geometry(spec, 'spread');
 // A full-bleed left page runs into the bleed outside but stops at the fold.
 const [left] = layoutSlots({left: 'bleed', right: 'blank'}, spec, 'spread');
 assert.deepEqual(left.rect, {x: 0, y: 0, w: g.fold!, h: g.h});
 const [pano] = layoutSlots({pair: 'pano'}, spec, 'spread');
 assert.deepEqual(pano.rect, {x: 0, y: 0, w: g.w, h: g.h});
 // Mirrored, the full-bleed page is the right one.
 const [right] = layoutSlots({left: 'bleed', right: 'blank', mirror: true}, spec, 'spread');
 assert.deepEqual(right.rect, {x: g.fold!, y: 0, w: g.w - g.fold!, h: g.h});
});

test('layouts put photos in frames of their shape and show floating photos whole', () => {
 const spec = specs[0];
 const choices = spreadChoices([shots[0]], spec, 'spread', 'minimal', aspectOf);
 assert.ok(choices.length > 5 && choices.every(l => layoutFrames(l) === 1));
 const two = spreadChoices([shots[1], shots[0]], spec, 'spread', 'minimal', aspectOf)[0];
 const items = layoutItems(two, ['p1', 'p0'], spec, 'spread', aspectOf, baseDefaults()) as Block[];
 assert.equal(items.length, 2);
 for (const b of items) {
  const id = b.root.t === 'leaf' ? b.root.photo : '';
  const shape = b.w / b.h;
  assert.ok((aspectOf(id) > 1) === (shape > 1), `${id} sits in a frame of its own shape`);
 }
});

test('the planner places every photo once, in order, and neighbouring spreads differ', () => {
 const spec = specs[0];
 for (const style of ['minimal', 'magazine'] as const) {
  const n = style === 'minimal' ? 18 : 10;
  const plan = planSpreads(shots, bookKinds('left', n * 2), spec, style, aspectOf, 4);
  assert.equal(plan.length, n);
  assert.deepEqual(plan.flatMap(p => p.photos.map(x => x.id)), shots.map(p => p.id));
  for (const p of plan) assert.ok(p.photos.length >= 1 && (style === 'magazine' || p.photos.length <= 3), `${style}: ${p.photos.length} on a spread`);
  const ids = plan.map(p => p.layout ? layoutId({...p.layout, mirror: false}) : '');
  for (let i = 1; i < ids.length; i++) assert.notEqual(ids[i], ids[i - 1], `${style}: spreads ${i} and ${i + 1} look the same`);
 }
 // A panorama gets a full-bleed spread to itself.
 const withPano = [...shots.slice(0, 6), photo(99, false, {role: 'panorama', width: 9000, height: 3000, taken: shots[5].taken! + 1000})];
 aspects.set('p99', 3);
 const plan = planSpreads(withPano, bookKinds('left', 10), spec, 'minimal', aspectOf);
 const pano = plan.find(p => p.photos.some(x => x.id === 'p99'))!;
 assert.equal(pano.photos.length, 1);
 assert.equal(pano.layout?.pair, 'pano');
});

test('auto design: minimal albums hold one to three photos a spread and keep a chosen order', () => {
 const spec = specs[0];
 const r = autoDesign(shots, spec, {...defaultWizard(), style: 'minimal'}, aspectOf);
 assert.equal(r.used, shots.length);
 for (const s of r.spreads) {const n = s.items.filter(i => i.t === 'block').length; assert.ok(n >= 1 && n <= 3);}
 const chosen = [shots[7], shots[2], shots[3]];
 const own = autoDesign(shots, spec, {...defaultWizard(), style: 'minimal'}, aspectOf, baseDefaults(), undefined, chosen);
 assert.deepEqual(own.spreads.flatMap(s => spreadPhotos(s)).filter(id => chosen.some(p => p.id === id)).length, 3);
 assert.ok(spreadPhotos(own.spreads[0]).includes('p7'), 'the opening photo is on the first spread');
 assert.equal(smartCount(10, 'minimal'), 10);
 assert.ok(smartCount(300, 'minimal') < smartCount(300, 'magazine'));
});

test('white space: tight layouts grow, airy ones shrink, bleeds stay, and nothing leaves the page', () => {
 const spec = specs[0], g = geometry(spec, 'spread'), W = spec.pageW, H = spec.pageH, min = Math.min(W, H) * .035;
 const area = (rs: {rect: {w: number; h: number}}[]) => rs.reduce((a, s) => a + s.rect.w * s.rect.h, 0);
 for (const {l} of [...spreadLayouts('spread', 'minimal'), ...spreadLayouts('spread', 'magazine')]) {
  const base = layoutSlots(l, spec, 'spread'), tight = layoutSlots(l, spec, 'spread', -1), airy = layoutSlots(l, spec, 'spread', 1);
  assert.ok(area(tight) >= area(base) - 1e-6 && area(airy) <= area(base) + 1e-6, `${layoutId(l)} grows when tight, shrinks when airy`);
  base.forEach((s, i) => {
   if (s.edge) {assert.deepEqual(tight[i].rect, s.rect); assert.deepEqual(airy[i].rect, s.rect); return;}
   for (const r of [tight[i].rect, airy[i].rect]) {
    assert.ok(r.x >= -.01 && r.y >= -.01 && r.x + r.w <= g.w + .01 && r.y + r.h <= g.h + .01, `${layoutId(l)} stays on the paper`);
    // A frame on one page stays on that page.
    if (!l.pair) assert.equal(r.x + r.w / 2 < g.fold!, s.rect.x + s.rect.w / 2 < g.fold!, `${layoutId(l)} stays on its page`);
   }
   // Tight frames keep a margin from the page edge and from bleeding frames.
   const t = tight[i].rect;
   if (t.w > s.rect.w + 1e-6) {
    assert.ok(t.y >= g.bleed + min - .01 && t.y + t.h <= g.bleed + H - min + .01, `${layoutId(l)} tight keeps a margin`);
    for (const e of tight.filter(x => x.edge)) assert.ok(t.x >= e.rect.x + e.rect.w || t.x + t.w <= e.rect.x || t.y >= e.rect.y + e.rect.h || t.y + t.h <= e.rect.y, `${layoutId(l)} tight stays off the bleed`);
   }
  });
 }
 // One photo centred on a page: airy keeps it centred and gives it a wider margin.
 const [mid] = layoutSlots({left: 'square', right: 'blank'}, spec, 'spread'), [wide] = layoutSlots({left: 'square', right: 'blank'}, spec, 'spread', 1);
 assert.ok(Math.abs((mid.rect.x + mid.rect.w / 2) - (wide.rect.x + wide.rect.w / 2)) < W * .01 && wide.rect.w < mid.rect.w * .85);
});

test('full bleed across the fold can lean left or right, so the fold misses the middle of the photo', () => {
 const spec = specs[1], g = geometry(spec, 'spread');
 const [left] = layoutSlots({pair: 'bleedspan'}, spec, 'spread'), [right] = layoutSlots({pair: 'bleedspan', mirror: true}, spec, 'spread');
 assert.deepEqual({x: left.rect.x, y: left.rect.y, h: left.rect.h}, {x: 0, y: 0, h: g.h});
 assert.ok(Math.abs(right.rect.x + right.rect.w - g.w) < .01);
 for (const s of [left, right]) {
  const at = (g.fold! - s.rect.x) / s.rect.w;
  assert.ok(at > .6 || at < .4, `the fold falls at ${at.toFixed(2)} of the photo`);
  assert.ok(s.rect.w > g.w * .6 && s.rect.w < g.w * .8);
 }
 // Each lean has its own name.
 assert.equal(layoutName({pair: 'bleedspan'}, 'zh'), '滿版跨頁靠左');
 assert.equal(layoutName({pair: 'bleedspan', mirror: true}, 'zh'), '滿版跨頁靠右');
 // The planner uses it for a single photo on a spread.
 assert.ok(spreadChoices([shots[0]], spec, 'spread', 'minimal', aspectOf).some(l => l.pair === 'bleedspan'));
});
