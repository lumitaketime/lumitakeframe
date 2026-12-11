import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {arranged, bandOf, cameraOf, CLOSE_MAX, fadeFrames, roomKey, WALL_LOOKS, matchFrames, panAt, planFade, planSlide, shapeCost, stopsOf, viewAt, type PlanSlide, type WallPrint, type WallRoom, type WallRooms} from '../src/album/wallplan.ts';
import {makerName, shotFrom} from '../src/album/images.ts';
import {exposureText} from '../src/album/photowall.ts';

// A small room like the rendered ones: 1000 x 560 sections with 40 pixels of margin each side.
const M = 40;
const win = (cx: number, cy: number, w: number, h: number, card = false): WallPrint => ({
 quad: [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]],
 size: [w / 400, h / 400], kind: 'hang', ...(card ? {card: [[cx + w / 2 + 20, cy], [cx + w / 2 + 70, cy], [cx + w / 2 + 70, cy + 30], [cx + w / 2 + 20, cy + 30]]} : {}),
});
const ROOM: WallRoom = {
 width: 1000, height: 560, margin: M, metre: 400, ink: '#333', lettering: 'serif',
 sections: [
  {id: 'three', plate: 'a.webp', light: {file: 'a-l.webp', x: 100, y: 100}, prints: [win(M + 200, 280, 180, 120), win(M + 500, 280, 120, 180), win(M + 800, 280, 180, 120)]},
  {id: 'one', plate: 'b.webp', light: {file: 'b-l.webp', x: 100, y: 100}, prints: [win(M + 500, 280, 300, 200, true)]},
  {id: 'title', plate: 'c.webp', prints: [], title: [M + 300, 200, 400, 160]},
  {id: 'pair', plate: 'd.webp', light: {file: 'd-l.webp', x: 100, y: 100}, prints: [win(M + 330, 280, 140, 200), win(M + 670, 280, 140, 200)]},
 ],
};
const L = 1.5, P = 2 / 3;
const show = (aspects: (number | 't')[]): {slides: PlanSlide[]; starts: number[]; total: number} =>
 ({slides: aspects.map(a => a === 't' ? {text: true, aspect: 1} : {text: false, aspect: a}), starts: aspects.map((_, i) => i * 3), total: aspects.length * 3});

test('a photo goes into the frame its shape fits, and ties keep the show in order left to right', () => {
 assert.ok(shapeCost(1.5, 1.5) === 0 && shapeCost(1.5, 2 / 3) > shapeCost(1.5, 1.2));
 const m = matchFrames([P, L, L], [L, P, L], [100, 200, 300]);
 assert.deepEqual(m.frames, [1, 0, 2]);
 assert.equal(m.cost, 0);
 // Two photos, three frames: the two that fit, in order.
 assert.deepEqual(matchFrames([L, L], [L, P, L], [100, 200, 300]).frames, [0, 2]);
 // More than can be tried every way still puts each photo in its own frame.
 const many = matchFrames(Array(8).fill(L), Array(8).fill(L), [...Array(8).keys()]);
 assert.equal(new Set(many.frames).size, 8);
});

test('sliding along the wall, every slide is placed, each section fits its photos, and titles get lettering', () => {
 const s = show(['t', L, P, L, P, P, L, L, L, 't', L, P]);
 const placed = planSlide(ROOM, s.slides, s.starts, s.total);
 const seen = new Set(placed.flatMap(p => [...p.slides, ...(p.title !== undefined ? [p.title] : [])]));
 for (let i = 0; i < s.slides.length; i++) assert.ok(seen.has(i), `slide ${i} is on the wall`);
 for (const p of placed) {
  const sec = ROOM.sections[p.section];
  if (p.title !== undefined) {assert.ok(sec.title); assert.ok(s.slides[p.title].text); continue;}
  assert.equal(p.slides.length, sec.prints.length);
  assert.ok(p.slides.every(i => i >= 0 && !s.slides[i].text), 'every frame has a photo');
  assert.equal(new Set(p.slides).size, p.slides.length, 'no photo twice in one section');
 }
 // L P L fills the section of three exactly, in order.
 assert.equal(placed[1].section, 0);
 assert.deepEqual(placed[1].slides, [1, 2, 3]);
 // In the order of the show, back to back, and never the same section twice running.
 for (let k = 1; k < placed.length; k++) {
  assert.ok(placed[k].t0 >= placed[k - 1].t1 - 1e-9);
  assert.notEqual(placed[k].section, placed[k - 1].section);
 }
 assert.equal(placed[0].t0, 0);
 assert.equal(placed.at(-1)!.t1, s.total);
});

test('a section with frames to spare takes photos from earlier in the show for them', () => {
 const room: WallRoom = {...ROOM, sections: [ROOM.sections[0]]};
 const s = show([L, P, L, L]);
 const placed = planSlide(room, s.slides, s.starts, s.total);
 assert.equal(placed.length, 2);
 assert.ok(placed[1].slides.includes(3));
 assert.ok(placed[1].slides.every(i => i >= 0));
});

test('the camera moves steadily from section to section, or from column to column on a tall screen', () => {
 const s = show([L, P, L, L, L, P, P, L, P, L]);
 const placed = planSlide(ROOM, s.slides, s.starts, s.total);
 const wide = stopsOf(ROOM, placed, 1000);
 assert.equal(wide.length, placed.length);
 wide.forEach((st, k) => assert.equal(st.x, k * ROOM.width + ROOM.width / 2));
 let last = -Infinity;
 for (let t = 0; t <= s.total; t += .05) {
  const x = panAt(wide, t);
  assert.ok(x >= last - 1e-9, 'never back');
  assert.ok(Math.abs(x - last) < 60 || last === -Infinity, 'no jump');
  last = x;
 }
 assert.equal(panAt(wide, 0), wide[0].x);
 assert.equal(panAt(wide, s.total), wide.at(-1)!.x);
 const tall = stopsOf(ROOM, placed, 320);
 assert.ok(tall.length > wide.length, 'a tall screen stops at each column of frames');
 for (let k = 1; k < tall.length; k++) assert.ok(tall[k].x > tall[k - 1].x && tall[k].t > tall[k - 1].t);
 // Chain x is 0 where the first section starts, so a stop lands on a column of frames: in the
 // section's own picture pixels (a margin wider) it is the middle of frames there.
 for (const st of tall) {
  const n = placed.findIndex(p => st.t >= p.t0 && st.t <= p.t1), sec = ROOM.sections[placed[n].section];
  const X = st.x - n * ROOM.width + M, cs = sec.prints.map(q => q.quad.reduce((a, [x]) => a + x, 0) / 4);
  if (sec.title) assert.equal(X, sec.title[0] + sec.title[2] / 2);
  else assert.ok(cs.some(c => Math.abs(c - X) < 1e-6) || cs.some(a => cs.some(b => Math.abs((a + b) / 2 - X) < 1e-6)), `stop at ${X} is on frames`);
 }
});

test('in the fade motion the camera stays on a section and photos change one frame at a time', () => {
 const s = show([L, P, L, L, P, L, L]);
 const views = planFade(ROOM, s.slides, s.starts, s.total, 1000);
 assert.equal(views.length, 1);
 const v = views[0];
 assert.equal(v.x, M + ROOM.width / 2, 'a wide screen stands at the middle of the section');
 assert.equal(v.events.length, s.slides.length, 'every photo fades in once');
 assert.ok(v.placed.slides.every(i => i >= 0), 'every frame shows a photo from the start');
 for (const e of v.events) assert.ok(v.slots.includes(e.slot));
 // A portrait photo goes into the portrait frame when there is one.
 const sec = ROOM.sections[v.placed.section];
 for (const e of v.events) if (s.slides[e.slide].aspect < 1 && sec.prints.some(p => p.size[0] < p.size[1])) assert.ok(sec.prints[e.slot].size[0] < sec.prints[e.slot].size[1]);
 // Mid-change, a frame shows both photos; after it, only the new one.
 const e = v.events[3], mid = fadeFrames(v, e.t + .4, .8)[e.slot], after = fadeFrames(v, e.t + 1, .8)[e.slot];
 assert.equal(mid.cur, e.slide); assert.ok(mid.prev >= 0 && mid.a > 0 && mid.a < 1);
 assert.deepEqual(after, {cur: e.slide, prev: -1, a: 1});
 // The first photo is there as soon as the view is.
 assert.equal(fadeFrames(v, 0, .8)[v.events[0].slot].cur, v.events[0].slide);
});

test('the fade motion fades to lettering for a title and back, and keeps a tall screen on frames it can show', () => {
 const s = show([L, L, P, 't', P, L]);
 const views = planFade(ROOM, s.slides, s.starts, s.total, 1000);
 assert.equal(views.length, 3);
 assert.equal(views[1].placed.title, 3);
 assert.deepEqual(viewAt(views, 1, .8), {cur: 0, prev: -1, a: 1});
 const at = viewAt(views, 9.4, .8);
 assert.equal(at.cur, 1); assert.equal(at.prev, 0); assert.ok(at.a > 0 && at.a < 1);
 const tall = planFade(ROOM, s.slides, s.starts, s.total, 320);
 for (const v of tall) {
  const sec = ROOM.sections[v.placed.section];
  for (const w of v.slots) assert.ok(sec.prints[w].quad.every(([x]) => Math.abs(x - v.x) <= 160));
 }
});

test('the rendered rooms are complete and every section can join any other', () => {
 const path = new URL('../public/walls/rooms.json', import.meta.url);
 if (!existsSync(path)) return;
 const rooms = JSON.parse(readFileSync(path, 'utf8')) as WallRooms;
 // Every room and every look of one, each with sections for both ways of hanging.
 const names = ['wall', ...Object.values(WALL_LOOKS).flatMap(ls => ls.map(l => l.room))];
 assert.ok(names.includes('japan') && names.includes('museum-blue'));
 for (const name of names) {
  const room = rooms.rooms[name];
  assert.ok(room, name);
  assert.ok(room.sections.some(s => s.prints.length) && room.sections.some(s => s.title), `${name} has framed and title sections`);
  for (const hang of ['line', 'salon'] as const) assert.ok(room.sections.filter(s => s.hang === hang).length >= 2, `${name} has ${hang} sections`);
  for (const s of room.sections) {
   for (const f of [s.plate, s.light?.file, s.cards?.file]) if (f) assert.ok(existsSync(new URL(`../public/walls/${f}`, import.meta.url)), f);
   for (const p of s.prints) {
    assert.ok(p.size[0] > 0 && p.size[1] > 0);
    if (s.light) for (const [x, y] of p.quad) assert.ok(x >= s.light.x && y >= s.light.y, `${name}/${s.id}: print inside its light`);
    // Where sections fade into each other there is only plain wall.
    for (const [x] of [...p.quad, ...(p.card ?? [])]) assert.ok(x > room.margin * 2 && x < room.width, `${name}/${s.id}: clear of the joins`);
   }
  }
 }
});

test('hanging in a row or staggered keeps to those sections, and a reshuffle takes another turn through the room', () => {
 const room: WallRoom = {...ROOM, sections: ROOM.sections.map(s => ({...s, hang: s.id === 'three' || s.id === 'pair' ? 'line' : undefined}))};
 room.sections.push({id: 'salon', hang: 'salon', plate: 'e.webp', prints: [win(M + 300, 200, 180, 120), win(M + 600, 340, 120, 180), win(M + 800, 220, 120, 120)]});
 const ids = (r: WallRoom) => r.sections.map(s => s.id);
 assert.equal(arranged(room, 'mixed'), room);
 assert.deepEqual(ids(arranged(room, 'line')), ['three', 'one', 'title', 'pair']);
 assert.deepEqual(ids(arranged(room, 'salon')), ['one', 'title', 'salon']);
 // A room with no sections for an arrangement hangs as it can.
 assert.equal(arranged(ROOM, 'salon').sections.length, ROOM.sections.length);
 // A plan only uses the arrangement's sections.
 const s = show([L, P, L, L, P, L, 't', L, L, P, P]);
 const line = arranged(room, 'line');
 for (const p of planSlide(line, s.slides, s.starts, s.total)) assert.notEqual(line.sections[p.section].id, 'salon');
 // The same seed, the same turn; another seed reorders the sections and still places every slide.
 assert.deepEqual(ids(arranged(room, 'mixed', 7)), ids(arranged(room, 'mixed', 7)));
 const turns = new Set([1, 2, 3, 4, 5, 6].map(seed => ids(arranged(room, 'mixed', seed)).join()));
 assert.ok(turns.size > 2);
 for (const seed of [1, 2, 3]) {
  const r = arranged(room, 'mixed', seed), placed = planSlide(r, s.slides, s.starts, s.total);
  const shown = new Set(placed.flatMap(p => [...p.slides, ...(p.title !== undefined ? [p.title] : [])]));
  for (let i = 0; i < s.slides.length; i++) assert.ok(shown.has(i), `seed ${seed}: slide ${i} placed`);
 }
});

test('each room look is a rendered room of its own; an unknown look is the first', () => {
 assert.equal(roomKey('wall'), 'wall');
 assert.equal(roomKey('home'), 'home');
 assert.equal(roomKey('home', 'japan'), 'japan');
 assert.equal(roomKey('gallery', 'warm'), 'gallery-warm');
 assert.equal(roomKey('museum', 'green'), 'museum-green');
 assert.equal(roomKey('museum', 'nope'), 'museum');
 assert.deepEqual(WALL_LOOKS.museum.map(l => l.id), ['red', 'blue', 'green', 'grey']);
});

test('close up, the camera enlarges the room around its frames and keeps every frame whole', () => {
 // At exhibition distance the room fills the screen's height.
 assert.deepEqual(cameraOf(ROOM, 'gallery', 1920, 1080), {s: 1080 / 560, top: 0, zoom: 1});
 assert.deepEqual(bandOf(ROOM), [180, 380]);
 const rooms: [string, WallRoom][] = [['test', ROOM]];
 const path = new URL('../public/walls/rooms.json', import.meta.url);
 if (existsSync(path)) rooms.push(...Object.entries((JSON.parse(readFileSync(path, 'utf8')) as WallRooms).rooms));
 for (const [name, room] of rooms) for (const [W, H] of [[1920, 1080], [3840, 2160], [1080, 1920], [1080, 1350]]) {
  const cam = cameraOf(room, 'close', W, H), [y0, y1] = bandOf(room), seen = H / cam.s;
  assert.ok(cam.zoom >= 1 && cam.zoom <= CLOSE_MAX, `${name} ${W}x${H}: zoom ${cam.zoom}`);
  assert.ok(Math.abs(cam.s - cam.zoom * H / room.height) < 1e-9);
  // Every frame, card and lettering top to bottom, inside the room's picture.
  assert.ok(cam.top <= y0 + 1e-6 && cam.top + seen >= y1 - 1e-6, `${name} ${W}x${H}: band ${y0}-${y1} in ${cam.top}-${cam.top + seen}`);
  assert.ok(cam.top >= 0 && cam.top + seen <= room.height + 1e-6);
  // The widest frame fits across.
  for (const sec of room.sections) for (const p of sec.prints) assert.ok(Math.max(...p.quad.map(q => q[0])) - Math.min(...p.quad.map(q => q[0])) <= W / cam.s, `${name}: frame fits across`);
  if (W > H && name !== 'test') assert.ok(cam.zoom > 1.25, `${name} ${W}x${H}: close is clearly closer (${cam.zoom.toFixed(2)})`);
 }
 // Closer in, the camera stops at more places along the wall.
 const placed = planSlide(ROOM, [{text: false, aspect: 1.5}, {text: false, aspect: .67}, {text: false, aspect: 1.5}, {text: false, aspect: 1.5}], [0, 3, 6, 9], 12);
 const far = stopsOf(ROOM, placed, 1920 / cameraOf(ROOM, 'gallery', 1920, 1080).s), near = stopsOf(ROOM, placed, 1920 / cameraOf(ROOM, 'close', 1920, 1080).s);
 assert.ok(near.length >= far.length);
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
