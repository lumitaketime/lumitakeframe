import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FRAMES, FRAME_SETS, framesOf, frameById, frameParts, lightOf, matOf, pickFrame} from '../src/album/frames.ts';
import {HOME, HOME_BACK, SALON, depthScale, fadeState, fitBox, fitSlot, geoOf, hangGroups, hangStrip, hangWall, slotsFor, spotsFor, swapAlpha, wallOffset, type Box, type Hung, type WallSlide} from '../src/album/walllayout.ts';
import {photoWall, wallLabel, type PhotoWall} from '../src/album/model.ts';
import {makerName, shotFrom} from '../src/album/images.ts';
import {exposureText} from '../src/album/photowall.ts';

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
  assert.ok(hang.unit === Math.min(H * .52, W * .55));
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

const overlaps = (a: {x: number; y: number; w: number; h: number}, b: {x: number; y: number; w: number; h: number}, m = 1e-6) => a.x < b.x + b.w - m && b.x < a.x + a.w - m && a.y < b.y + b.h - m && b.y < a.y + a.h - m;
const outer = (it: Hung) => ({x: it.x - it.e, y: it.y - it.e, w: it.w + it.e * 2, h: it.h + it.e * 2});

test('group templates keep their boxes apart, and leaning prints and things on the sideboard clear of prints above', () => {
 for (const t of [...SALON, ...HOME]) {
  for (let i = 0; i < t.slots.length; i++) for (let j = i + 1; j < t.slots.length; j++) {
   const a = t.slots[i], b = t.slots[j];
   if (a.stand && b.stand) continue; // leaning prints may stand one in front of another
   assert.ok(!overlaps(a, b), `template ${t.w}: boxes ${i} and ${j} overlap`);
  }
  for (const b of t.slots) {
   assert.ok(b.x >= -1e-9 && b.x + b.w <= t.w + 1e-9, `template ${t.w}: box inside its width`);
   if (b.stand) {
    assert.ok(t.board && b.x >= t.board[0] - 1e-9 && b.x + b.w <= t.board[1] + 1e-9, 'a leaning print stands on the sideboard');
    assert.ok(Math.abs(b.y + b.h - HOME_BACK) < 1e-9);
   } else if (t.board) assert.ok(b.y + b.h <= .7 + 1e-9, 'hung prints stay above the sideboard');
  }
  for (const th of t.things ?? []) {
   assert.ok(t.board && th.x >= t.board[0] && th.x <= t.board[1], 'things stand on the sideboard');
   const half = th.kind === 'vase' ? th.s * .4 : th.s * 1.3, box = {x: th.x - half, y: HOME_BACK - th.s, w: half * 2, h: th.s};
   for (const b of t.slots) assert.ok(!overlaps(box, b), `template ${t.w}: a ${th.kind} at ${th.x} runs into a print`);
  }
 }
});

test('staggered and home walls hang every slide once, without overlaps, within the room', () => {
 const list: WallSlide[] = Array.from({length: 31}, (_, i) => ({id: `s${i}`, text: i === 0 || i === 17, aspect: [1.5, .667, 1, 1.78, .8][i % 5]}));
 for (const scene of ['wall', 'home', 'gallery', 'museum'] as const) for (const [W, H] of [[1920, 1080], [1080, 1080], [1080, 1920]]) {
  const pw: PhotoWall = {...photoWall(), scene, hang: 'salon'}, geo = geoOf(W, H, pw), hang = scene === 'home' ? hangWall(list, W, H, pw) : hangGroups(list, W, H, pw);
  assert.deepEqual(hang.items.map(it => it.slide).sort((a, b) => a - b), list.map((_, i) => i), `${scene} ${W}x${H}: every slide once`);
  const boxes = hang.items.map(outer);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
   if (hang.items[i].stand && hang.items[j].stand) continue;
   assert.ok(!overlaps(boxes[i], boxes[j]), `${scene} ${W}x${H}: ${hang.items[i].slide} and ${hang.items[j].slide} overlap`);
  }
  for (const [n, it] of hang.items.entries()) {
   const b = boxes[n];
   assert.ok(b.y >= 0 && b.y + b.h <= H + 1e-6, `${scene}: inside the screen`);
   if (geo.floor) assert.ok(b.y + b.h <= geo.floor, `${scene}: above the floor`);
   if (it.stand) assert.ok(Math.abs(b.y + b.h - geo.back!) < 1, 'a leaning print stands on the sideboard');
   if (!it.text) assert.ok(Math.abs(it.w / it.h - list[it.slide].aspect) < 1e-6, 'keeps the picture\'s shape');
  }
  if (scene === 'home') {
   assert.ok(hang.boards.length > 0 && hang.items.some(it => it.stand), 'home walls have sideboards with prints leaning on them');
   for (const it of hang.items.filter(it => it.stand)) assert.ok(hang.boards.some(b => it.x >= b.x && it.x + it.w <= b.x + b.w), 'over a sideboard');
  }
  assert.ok(new Set(hang.items.filter(it => !it.text).map(it => Math.round(it.y))).size > 2, `${scene}: staggered, not one line`);
 }
});

test('the camera stands back from the wall: what stands out from it looks larger, and things stand on the sideboard', () => {
 const list: WallSlide[] = Array.from({length: 24}, (_, i) => ({id: `c${i}`, text: i === 9, aspect: [1.5, .667, 1][i % 3]}));
 for (const [W, H] of [[1920, 1080], [1080, 1920]]) {
  const pw: PhotoWall = {...photoWall(), scene: 'home'}, geo = geoOf(W, H, pw), hang = hangWall(list, W, H, pw);
  assert.equal(depthScale(geo, 0), 1, 'the wall itself is drawn as it is');
  assert.ok(depthScale(geo, H * .1) > depthScale(geo, H * .05) && depthScale(geo, H * .05) > 1, 'nearer is larger');
  assert.ok(geo.vp < geo.back!, 'the camera looks down on the sideboard top');
  for (const b of hang.boards) {
   assert.ok(b.depth > H * .15 && b.depth < H * .35, `a sideboard about 45 cm deep (${(b.depth / H).toFixed(2)} H)`);
   const sd = depthScale(geo, b.depth);
   assert.ok(sd > 1.1 && sd < 1.4, 'its front slides a little faster than the wall');
  }
  for (const th of hang.things) {
   const b = hang.boards.find(b => th.x >= b.x && th.x <= b.x + b.w);
   assert.ok(b && th.z > 0 && th.z < b.depth * .75, `${th.kind} stands on the sideboard, clear of its front edge`);
  }
  for (const it of hang.items.filter(it => it.stand)) assert.ok(it.z! > 0 && it.z! < H * .05, 'a leaning print\'s foot is just out from the wall');
  for (const sp of spotsFor(W, H, pw).spots) if (sp.box.stand) assert.ok(sp.z! > 0);
 }
});

test('a picture fitted in a group box is pushed towards the group', () => {
 const b: Box = {x: 0, y: 0, w: 100, h: 50, ax: 1, ay: -1};
 const p = fitBox(b, .5, 5);
 assert.ok(Math.abs(p.h - 40) < 1e-9 && Math.abs(p.w - 20) < 1e-9);
 assert.ok(Math.abs(p.x + p.w + 5 - 100) < 1e-9, 'flush right');
 assert.ok(Math.abs(p.y - 5) < 1e-9, 'flush top');
});

test('rows leave room for labels, and the fade places fit the screen for every scene', () => {
 const list: WallSlide[] = Array.from({length: 8}, (_, i) => ({id: `p${i}`, text: false, aspect: 1.5}));
 const pw: PhotoWall = {...photoWall(), scene: 'gallery', label: {...wallLabel(), on: true}};
 const hang = hangStrip(list, 1920, 1080, pw), plain = hangStrip(list, 1920, 1080, {...pw, label: undefined});
 assert.ok(hang.items.every(it => it.label) && plain.items.every(it => !it.label));
 assert.ok(hang.width > plain.width + 7 * 1080 * .17, 'labels widen the row');
 for (const scene of ['wall', 'home', 'gallery', 'museum'] as const) for (const hangKind of ['line', 'salon'] as const) for (const [W, H] of [[1920, 1080], [1440, 1080], [1080, 1080], [1080, 1920]]) {
  const set = spotsFor(W, H, {...photoWall(), scene, hang: hangKind, label: {...wallLabel(), on: true}});
  assert.ok(set.spots.length >= 1);
  for (const {box} of set.spots) assert.ok(box.x >= -1 && box.x + box.w <= W + 1 && box.y >= -1 && box.y + box.h <= H + 1, `${scene} ${hangKind} ${W}x${H}: inside the screen`);
  if (scene === 'home') assert.equal(set.boards.length, 1);
 }
});

test('camera names and exposures read as photographers write them', () => {
 assert.equal(makerName('NIKON CORPORATION'), 'Nikon');
 assert.equal(makerName('OLYMPUS IMAGING CORP.'), 'Olympus');
 assert.equal(shotFrom({Make: 'NIKON CORPORATION', Model: 'NIKON Z 6_2'}).camera, 'Nikon Z 6_2');
 assert.equal(shotFrom({Make: 'Canon', Model: 'Canon EOS R5'}).camera, 'Canon EOS R5');
 assert.equal(shotFrom({Make: 'SONY', Model: 'ILCE-7M4'}).camera, 'Sony ILCE-7M4');
 const s = shotFrom({Make: 'FUJIFILM', Model: 'X-T5', LensModel: 'XF33mmF1.4 R LM WR', FocalLength: 33, FNumber: 1.4, ExposureTime: 1 / 250, ISO: 160});
 assert.deepEqual(s, {camera: 'Fujifilm X-T5', lens: 'XF33mmF1.4 R LM WR', focal: 33, f: 1.4, exposure: 1 / 250, iso: 160});
 assert.equal(exposureText(s), '33mm  f/1.4  1/250s  ISO 160');
 assert.equal(exposureText({exposure: 2, f: 8}), 'f/8  2s');
 assert.deepEqual(shotFrom({}), {});
});
