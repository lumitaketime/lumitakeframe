import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FRAMES, FRAME_SETS, framesOf, frameById, frameParts, lightOf, matOf, pickFrame} from '../src/album/frames.ts';
import {fadeState, fitSlot, hangStrip, slotsFor, swapAlpha, unitOf, wallOffset, type WallSlide} from '../src/album/photowall.ts';
import {photoWall} from '../src/album/model.ts';

test('every frame is complete, and the collections name real frames', () => {
 const ids = new Set(FRAMES.map(f => f.id));
 assert.equal(ids.size, FRAMES.length);
 assert.ok(FRAMES.length >= 12);
 for (const f of FRAMES) {
  if (f.kind === 'clip') {assert.equal(f.profile.length, 0); continue;}
  const sum = f.profile.reduce((s, b) => s + b.w, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `${f.id} profile adds up to ${sum}`);
  for (const b of f.profile) assert.ok(f.materials[b.m], `${f.id} material ${b.m}`);
  assert.ok(f.width > 0 && f.depth > 0);
 }
 for (const set of FRAME_SETS) for (const id of set.frames) assert.ok(ids.has(id), `${set.id}: ${id}`);
 assert.deepEqual(framesOf('oak'), ['oak']);
 assert.deepEqual(framesOf('wood'), FRAME_SETS.find(s => s.id === 'wood')!.frames);
 assert.equal(framesOf('no such frame').length, FRAMES.length);
});

test('light from above brightens the top of a rounded moulding and darkens the bottom', () => {
 const flat = lightOf(0, -1, 0);
 assert.ok(Math.abs(flat.shade - 1) < 1e-9);
 const top = lightOf(0, -1, 40), bottom = lightOf(0, 1, 40), left = lightOf(-1, 0, 40), right = lightOf(1, 0, 40);
 assert.ok(top.shade > 1 && bottom.shade < 1, `top ${top.shade}, bottom ${bottom.shade}`);
 assert.ok(left.shade > right.shade);
 // A mat bevel faces the picture: the top one turns away from the light, the bottom one towards it.
 assert.ok(lightOf(0, -1, -45).shade < lightOf(0, 1, -45).shade);
 assert.ok(top.spec > bottom.spec);
});

test('frames are picked the same way every time, and neighbours differ', () => {
 const list = framesOf('mixed');
 assert.equal(pickFrame(list, 'photo-a'), pickFrame(list, 'photo-a'));
 let prev = '';
 for (let i = 0; i < 50; i++) {const f = pickFrame(list, `p${i}`, prev); assert.notEqual(f, prev); prev = f;}
 assert.equal(pickFrame(['oak'], 'x', 'oak'), 'oak');
});

test('mats follow the setting, except where the frame needs its own', () => {
 assert.ok(matOf(frameById('gallery-black'), 'auto'));
 assert.equal(matOf(frameById('gallery-black'), 'off'), undefined);
 assert.equal(matOf(frameById('white'), 'auto'), undefined);
 assert.ok(matOf(frameById('white'), 'on'));
 for (const id of ['float', 'box', 'clip']) assert.ok(matOf(frameById(id), 'off'), id);
 const def = frameById('box'), parts = frameParts(def, matOf(def, 'auto'), 500, 1);
 assert.ok(parts.dw > 0 && Math.abs(parts.e - (parts.fw + parts.mw + parts.dw)) < 1e-9);
});

const slides = (n: number): WallSlide[] => Array.from({length: n}, (_, i) => ({id: `s${i}`, text: i === 0, aspect: i % 3 === 2 ? 2 / 3 : 1.5}));

test('the wall hangs every slide once, left to right, without overlaps, within the screen', () => {
 for (const [W, H] of [[1920, 1080], [1440, 1080], [1080, 1080], [1080, 1920]]) {
  const list = slides(30), hang = hangStrip(list, W, H, photoWall());
  assert.deepEqual(hang.items.map(it => it.slide).sort((a, b) => a - b), list.map((_, i) => i));
  assert.ok(hang.items[0].text);
  const outer = hang.items.map(it => ({l: it.x - it.e, r: it.x + it.w + it.e, t: it.y - it.e, b: it.y + it.h + it.e, it}));
  for (const o of outer) {
   assert.ok(o.t >= 0 && o.b <= H, `${W}x${H}: print ${o.it.slide} from ${o.t} to ${o.b}`);
   if (!o.it.text) assert.ok(Math.abs(o.it.w / o.it.h - list[o.it.slide].aspect) < 1e-6, 'keeps the picture\'s shape');
  }
  for (let i = 0; i < outer.length; i++) for (let j = i + 1; j < outer.length; j++) {
   const a = outer[i], b = outer[j];
   const overlap = a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
   assert.ok(!overlap, `${W}x${H}: ${a.it.slide} and ${b.it.slide} overlap`);
  }
  assert.ok(hang.width >= Math.max(...outer.map(o => o.r)) - 1e-6);
  assert.ok(hang.unit === unitOf(W, H));
 }
 // Some pairs of landscape prints hang one above the other.
 const hang = hangStrip(Array.from({length: 40}, (_, i) => ({id: `l${i}`, text: false, aspect: 1.5})), 1920, 1080, photoWall());
 const columns = new Set(hang.items.map(it => Math.round(it.x + it.w / 2)));
 assert.ok(columns.size < hang.items.length, 'some prints share a column');
});

test('the wall slides at an even pace from before the first print to after the last', () => {
 const W = 1920, width = 9000, total = 60;
 assert.equal(wallOffset(width, W, 0, total), -W * .3);
 assert.equal(wallOffset(width, W, total, total), width - W * .7);
 let prev = -Infinity;
 for (let t = 0; t <= total; t += 1.5) {const x = wallOffset(width, W, t, total); assert.ok(x > prev); prev = x;}
 const a = wallOffset(width, W, 10, total) - wallOffset(width, W, 5, total), b = wallOffset(width, W, 50, total) - wallOffset(width, W, 45, total);
 assert.ok(Math.abs(a - b) < 1e-6);
 // A short show still moves.
 assert.ok(wallOffset(500, W, total, total) > wallOffset(500, W, 0, total));
});

test('in the fade motion each place on the wall swaps its print in turn', () => {
 const starts = [0, 4, 8, 12, 16, 20, 24];
 const at0 = fadeState(7, 3, starts, 0, 1);
 assert.deepEqual(at0.map(s => s.cur), [0, -1, -1]);
 const at13 = fadeState(7, 3, starts, 12.5, 1);
 assert.deepEqual(at13.map(s => s.cur), [3, 1, 2]);
 assert.equal(at13[0].prev, 0);
 assert.equal(at13[0].a, .5);
 assert.equal(at13[1].prev, -1);
 const end = fadeState(7, 3, starts, 30, 1);
 assert.deepEqual(end.map(s => s.cur), [6, 4, 5]);
 assert.deepEqual(swapAlpha(0), {old: 1, new: 0});
 assert.deepEqual(swapAlpha(1), {old: 0, new: 1});
 const mid = swapAlpha(.5);
 assert.ok(mid.old < .3 && mid.new < .3, 'a moment of bare wall between prints');
 for (const [W, H, n] of [[1920, 1080, 3], [1440, 1080, 3], [1080, 1080, 4], [1080, 1920, 2]] as const) {
  const slots = slotsFor(W, H);
  assert.equal(slots.length, n);
  for (const s of slots) for (const aspect of [1.5, .667, 1, 3]) {
   const e = 40, {w, h} = fitSlot(s, aspect, e);
   assert.ok(w + e * 2 <= s.bw + 1e-6 && h + e * 2 <= s.bh + 1e-6);
   assert.ok(s.cx - s.bw / 2 >= 0 && s.cx + s.bw / 2 <= W && s.cy - s.bh / 2 >= 0 && s.cy + s.bh / 2 <= H);
  }
 }
});
