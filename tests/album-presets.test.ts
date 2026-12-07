import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseDefaults, spread as newSpread, type Rect} from '../src/album/model.ts';
import {spreadPhotos} from '../src/album/autodesign.ts';
import {applyPair, applySlide, framePhotos, socialSpec} from '../src/album/social.ts';
import {assignShapes, bestPreset, getPreset, planPresets, PRESETS, presetBlocks, presetChoices, presetSlots, shapeOf, symmetric} from '../src/album/presets.ts';

const aspects: Record<string, number> = {L1: 1.5, L2: 1.5, L3: 1.33, P1: 2 / 3, P2: 2 / 3, P3: .8, S1: 1};
const aspectOf = (id: string) => aspects[id] ?? 1.5;
const overlap = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > .01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > .01;
const near = (a: number, b: number, tol = .05) => Math.abs(a - b) < tol;

test('a preset on its own reference shape is exactly the reference', () => {
 // 'land' was measured on a 1080 × 1350 page: at 108 × 135 every number is a tenth.
 const [s] = presetSlots(getPreset('land')!, 108, 135);
 assert.ok(near(s.rect.x, 7.5) && near(s.rect.y, 35.9) && near(s.rect.w, 93.5) && near(s.rect.h, 62.2), JSON.stringify(s.rect));
});

test('every preset stays on its pages at every ratio, and frames that were apart stay apart', () => {
 for (const r of ['4:5', '3:4', '1:1'] as const) {
  const {pageW: W, pageH: H} = socialSpec(r);
  for (const p of PRESETS) for (const mirror of [false, true]) {
   const slots = presetSlots(p, W, H, mirror);
   assert.equal(slots.length, p.frames.length);
   for (const s of slots) {
    const b = s.rect;
    assert.ok(b.x >= -.01 && b.y >= -.01 && b.x + b.w <= W * p.slides + .01 && b.y + b.h <= H + .01, `${r} ${p.id} off the page`);
    assert.ok(b.w > 5 && b.h > 5, `${r} ${p.id} too small`);
   }
   // Overlaps in the reference are deliberate; scaling must not add new ones.
   const ref = p.frames.map(f => mirror ? {...f, x: p.ref[0] * p.slides - f.x - f.w} : f);
   const order = [...ref.keys()].map(i => ({i, slide: p.slides === 1 || ref[i].x + ref[i].w / 2 <= p.ref[0] ? 0 : 1})).sort((a, b) => a.slide - b.slide || a.i - b.i).map(o => o.i);
   for (let a = 0; a < slots.length; a++) for (let b = a + 1; b < slots.length; b++) {
    if (!overlap(ref[order[a]], ref[order[b]])) assert.ok(!overlap(slots[a].rect, slots[b].rect), `${r} ${p.id}${mirror ? '~' : ''}: frames ${a} and ${b} now overlap`);
   }
  }
 }
});

test('bleeding frames keep bleeding on every shape', () => {
 for (const r of ['4:5', '3:4', '1:1'] as const) {
  const {pageW: W, pageH: H} = socialSpec(r);
  assert.deepEqual(presetSlots(getPreset('bleed')!, W, H)[0].rect, {x: 0, y: 0, w: W, h: H});
  assert.deepEqual(presetSlots(getPreset('pano')!, W, H)[0].rect, {x: 0, y: 0, w: 2 * W, h: H});
  const [, right] = presetSlots(getPreset('portbleed')!, W, H);
  assert.ok(near(right.rect.x + right.rect.w, 2 * W) && near(right.rect.y, 0) && near(right.rect.h, H), `${r} portbleed`);
  const halves = presetSlots(getPreset('stackbleed')!, W, H);
  assert.ok(near(halves[0].rect.y + halves[0].rect.h, halves[1].rect.y) && near(halves[1].rect.y + halves[1].rect.h, H), `${r} halves meet`);
  const full = presetSlots(getPreset('fullheight')!, W, H)[0].rect;
  assert.ok(near(full.y, 0) && near(full.h, H), `${r} full height`);
 }
});

test('frames belong to the slide holding their centre, first slide first', () => {
 const W = 108, H = 135;
 // A band centred on the seam belongs to the first slide.
 assert.deepEqual(presetSlots(getPreset('wide')!, W, H).map(s => s.slide), [0]);
 assert.deepEqual(presetSlots(getPreset('collage5')!, W, H).map(s => s.slide), [0, 0, 1, 1, 1]);
 // Mirrored, the slides swap and the fill order still runs from the first slide.
 const m = presetSlots(getPreset('portland')!, W, H, true);
 assert.deepEqual(m.map(s => s.slide), [0, 1]);
 assert.equal(shapeOf(m[0].rect.w / m[0].rect.h), 'land');
 assert.ok(symmetric(getPreset('bleed')!) && symmetric(getPreset('duo')!) && !symmetric(getPreset('stagger')!));
});

test('photos go to frames of their shape and keep their order otherwise', () => {
 assert.deepEqual(assignShapes(['port', 'land'], ['land', 'port']).map, [1, 0]);
 assert.deepEqual(assignShapes(['land', 'land'], ['land', 'land']).map, [0, 1]);
 assert.equal(assignShapes(['port'], ['land']).cost, .8);
 // Fewer photos than frames: the earlier frames fill, the rest stay empty.
 assert.deepEqual(assignShapes(['port', 'port', 'port'], ['port']).map, [0, -1, -1]);
});

test('preset blocks: empty frames wait, floating frames take the photo shape, cropping presets do not', () => {
 const d = baseDefaults();
 const duo = presetBlocks(getPreset('duo')!, false, ['P1'], 108, 135, aspectOf, d);
 assert.deepEqual(duo.map(b => b.block.root.t === 'leaf' && b.block.root.photo), ['P1', '']);
 // 'duo' crops: both frames keep the same shape.
 assert.ok(near(duo[0].block.w, duo[1].block.w) && near(duo[0].block.h, duo[1].block.h));
 // 'port' floats: a 2:3 portrait shows whole.
 const [port] = presetBlocks(getPreset('port')!, false, ['P1'], 108, 135, aspectOf, d);
 assert.ok(near(port.block.w / port.block.h, 2 / 3, .005));
 // A landscape forced into a portrait frame is cropped, not shrunk.
 const [forced] = presetBlocks(getPreset('port')!, false, ['L1'], 108, 135, aspectOf, d);
 assert.ok(forced.block.w / forced.block.h < 1);
 // Two-slide presets give each block in its own slide's coordinates.
 const pair = presetBlocks(getPreset('portland')!, false, ['P1', 'L1'], 108, 135, aspectOf, d);
 assert.deepEqual(pair.map(b => b.slide), [0, 1]);
 assert.ok(pair[1].block.x < 0, 'the band reaches back across the seam');
});

test('choices put matching shapes first, and the best preset is kept while it fits', () => {
 const page: [number, number] = [108, 135];
 const one = presetChoices([2 / 3], 1, 'editorial', page);
 assert.ok(one.length > 4);
 const first = getPreset(one[0].preset)!;
 assert.equal(shapeOf(presetSlots(first, 108, 135)[0].rect.w / presetSlots(first, 108, 135)[0].rect.h), 'port');
 assert.ok(presetChoices([], 2, 'editorial', page).length >= 10, 'an empty pair can take any two-slide layout');
 assert.equal(bestPreset([1.5, 1.5], 1, 'editorial', page, {template: 'single', preset: 'duo'})?.preset, 'duo');
 assert.notEqual(bestPreset([1.5], 1, 'editorial', page, {template: 'single', preset: 'duo'})?.preset, 'duo');
});

test('the planner uses presets, fills every frame and respects the span setting', () => {
 const ids = ['L1', 'P1', 'L2', 'P2', 'L3', 'P3', 'L1x', 'P1x', 'L2x', 'P2x', 'L3x'];
 const shape = (id: string) => id.startsWith('P') ? 2 / 3 : 1.5;
 for (const style of ['editorial', 'bold', 'collage'] as const) for (const span of ['off', 'some', 'more'] as const) {
  const plans = planPresets(ids.map(id => ({id})), 8, style, shape, {seed: 5, keepFirst: true, keepLast: true, span});
  assert.equal(plans.length, 8, `${style} ${span}`);
  for (let i = 0; i < plans.length; i++) {
   const p = plans[i], pre = getPreset(p.layout.preset)!;
   assert.ok(pre, `${style} ${span}: slide ${i} has a preset`);
   if (p.layout.pair === 'end') {assert.equal(plans[i - 1].layout.pair, 'start'); continue;}
   assert.equal(p.photos.length, pre.frames.length, `${style} ${span} ${pre.id}`);
   if (span === 'off') assert.equal(pre.slides, 1);
  }
  assert.equal(plans[0].photos[0], 'L1', 'the cover leads');
  assert.equal(plans[0].photos.length, 1, 'the cover stands alone');
 }
 // Asking for more two-slide layouts gives at least as many.
 const pairs = (span: 'some' | 'more') => planPresets(ids.map(id => ({id})), 8, 'editorial', shape, {seed: 5, span}).filter(p => p.layout.pair === 'start').length;
 assert.ok(pairs('more') >= pairs('some') && pairs('more') >= 1);
});

test('re-laying a preset keeps each frame’s photo, empty frames included', () => {
 const spec = socialSpec('4:5'), d = baseDefaults();
 const sp = newSpread('single');
 applySlide(sp, {template: 'single', preset: 'stack'}, ['L1'], spec, aspectOf, d);
 assert.deepEqual(framePhotos(sp), ['L1', '']);
 assert.deepEqual(spreadPhotos(sp), ['L1'], 'empty frames hold no photo');
 // The photo was put in the second frame by hand; laying out at another size keeps it there.
 (sp.items[0] as {root: {photo: string}}).root.photo = '';
 (sp.items[1] as {root: {photo: string}}).root.photo = 'L2';
 applySlide(sp, sp.slide!, framePhotos(sp), socialSpec('1:1'), aspectOf, d, true);
 assert.deepEqual(framePhotos(sp), ['', 'L2']);
 // A two-slide preset with no photos gives two slides of empty frames.
 const a = newSpread('single'), b = newSpread('single');
 applyPair(a, b, {template: 'bridge', preset: 'collage5'}, [], spec, aspectOf, d);
 assert.equal(framePhotos(a).length + framePhotos(b).length, 5);
 assert.deepEqual([a.slide?.pair, b.slide?.pair, a.slide?.preset], ['start', 'end', 'collage5']);
});
