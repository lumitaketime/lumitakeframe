// Photo walls are rendered rooms (tools/wallrender): each room is a few sections of wall with
// frames already hung, photographed so any two sections join. This plans a show on them: which
// section each group of photos goes into and which frame each photo takes, where the camera is at
// each moment while it slides along the wall, and, for the fade motion, which frame each photo
// fades into. Pure, so it is tested without a browser; ./photowall.ts draws it.

/** A print's window as the room's photograph shows it, in section pixels: top left, top right,
 *  bottom right, bottom left; its size on the wall in metres; and its label card, if it has one. */
export interface WallPrint { quad: [number, number][]; size: [number, number]; kind: 'hang' | 'lean'; card?: [number, number][] }
export interface WallSection {
 id: string;
 /** How its frames hang: in one level row, or staggered and grouped; neither (one frame, or a
  *  title) fits both. */
 hang?: 'line' | 'salon';
 /** A little against choosing it, so another turn through the room picks other sections among
  *  those that fit about as well. Set by arranged(), not stored. */
 bias?: number;
 /** The room with every print black, except the glass's reflection over them. */
 plate: string;
 prints: WallPrint[];
 /** The light falling on the prints, as a picture cropped to them, placed at x, y. */
 light?: {file: string; x: number; y: number};
 /** The label cards, as a picture with feathered edges, placed at x, y. */
 cards?: {file: string; x: number; y: number};
 /** Where lettering goes on a section kept for title slides: x, y, w, h. */
 title?: [number, number, number, number];
}
export interface WallRoom {
 /** A section's width and height in its pictures' pixels; each picture has margin more on both
  *  sides, where it fades into the next section. */
 width: number; height: number; margin: number;
 /** Pixels per metre on the wall. */
 metre: number;
 ink: string; lettering: 'serif' | 'caps';
 sections: WallSection[];
}
export interface WallRooms { version: number; rooms: Record<string, WallRoom> }

/** How the frames are arranged: every section of the room, only those hung in one level row, or
 *  only the staggered ones. */
export type WallArrange = 'mixed' | 'line' | 'salon';
/** A room's looks, rendered as rooms of their own: the home in a modern or a Japanese style, the
 *  gallery in white or warm white, the museum in classic wall colours. The first is the default. */
export interface WallLook { id: string; room: string; zh: string; en: string; swatch: string }
export const WALL_LOOKS: Record<'wall' | 'home' | 'gallery' | 'museum', WallLook[]> = {
 wall: [],
 home: [
  {id: 'modern', room: 'home', zh: '現代', en: 'Modern', swatch: '#5d4535'},
  {id: 'japan', room: 'japan', zh: '日系', en: 'Japanese', swatch: '#d8bf98'},
 ],
 gallery: [
  {id: 'white', room: 'gallery', zh: '純白', en: 'White', swatch: '#eceae6'},
  {id: 'warm', room: 'gallery-warm', zh: '暖白', en: 'Warm white', swatch: '#e9dfcc'},
 ],
 museum: [
  {id: 'red', room: 'museum', zh: '酒紅', en: 'Claret', swatch: '#6a2622'},
  {id: 'blue', room: 'museum-blue', zh: '深藍', en: 'Navy', swatch: '#1f2c4a'},
  {id: 'green', room: 'museum-green', zh: '墨綠', en: 'Green', swatch: '#1f3d2d'},
  {id: 'grey', room: 'museum-grey', zh: '石墨灰', en: 'Graphite', swatch: '#44474c'},
 ],
};
/** The rendered room for a scene and look: an unknown look is the scene's first. */
export function roomKey(scene: keyof typeof WALL_LOOKS, look?: string): string {
 const looks = WALL_LOOKS[scene];
 return (looks.find(l => l.id === look) ?? looks[0])?.room ?? scene;
}

/** A small seeded random number generator (mulberry32). */
function random(seed: number) {
 let a = seed >>> 0;
 return () => {
  a = (a + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
 };
}
/** The room's sections for an arrangement, the others left out (all of them when that would leave
 *  no frames). A seed other than 0 shuffles them and weighs each a little differently, so the plan
 *  takes another turn through the room: among sections that fit about as well, other ones win. */
export function arranged(room: WallRoom, arrange: WallArrange | undefined, seed = 0): WallRoom {
 let sections = arrange && arrange !== 'mixed' ? room.sections.filter(s => !s.hang || s.hang === arrange) : room.sections;
 if (!sections.some(s => s.prints.length)) sections = room.sections;
 if (seed) {
  const r = random(seed);
  sections = sections.map(s => ({s, k: r()})).sort((a, b) => a.k - b.k).map(({s}) => ({...s, bias: r() * .15}));
 }
 return sections === room.sections ? room : {...room, sections};
}

/** What the plan needs to know about each slide. */
export interface PlanSlide { text: boolean; aspect: number }
/** A section put on the wall: the slide in each of its frames (-1: none), or a title slide. */
export interface Placed { section: number; slides: number[]; title?: number; t0: number; t1: number }
/** A frame's photo now, the one it is replacing, and how far the change has gone (0–1). */
export interface Shown { cur: number; prev: number; a: number }

const ORDER_LIMIT = 6;
/** How badly a photo of one shape fills a window of another: the share cropped away, roughly. */
export const shapeCost = (photo: number, window: number) => Math.abs(Math.log(photo / window));
const aspectOf = (p: WallPrint) => p.size[0] / p.size[1];
const photoSections = (room: WallRoom) => room.sections.flatMap((s, i) => s.prints.length ? [i] : []);
const titleSections = (room: WallRoom) => room.sections.flatMap((s, i) => s.title ? [i] : []);

function permutations(n: number): number[][] {
 const out: number[][] = [];
 const go = (rest: number[], acc: number[]) => {
  if (!rest.length) {out.push(acc); return;}
  rest.forEach((r, i) => go([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, r]));
 };
 go([...Array(n).keys()], []);
 return out;
}
const perms = new Map<number, number[][]>();
const permsOf = (n: number) => perms.get(n) ?? (perms.set(n, permutations(n)), perms.get(n)!);

/** The best frame for each photo: photos[j] goes into window out[j]. Shapes first; between equals,
 *  photos keep their order from left to right. */
export function matchFrames(photos: number[], windows: number[], xs: number[]): {frames: number[]; cost: number} {
 const n = photos.length, k = windows.length;
 if (!n) return {frames: [], cost: 0};
 const byX = [...windows.keys()].sort((a, b) => xs[a] - xs[b]);
 if (k > ORDER_LIMIT || n > ORDER_LIMIT) {
  // Too many to try every way: greedily, the most unusual shapes first.
  const free = new Set(windows.keys()), frames = new Array<number>(n);
  let cost = 0;
  for (const j of [...photos.keys()].sort((a, b) => Math.abs(Math.log(photos[b])) - Math.abs(Math.log(photos[a])))) {
   let best = -1, bc = Infinity;
   for (const w of byX) if (free.has(w)) {const c = shapeCost(photos[j], windows[w]); if (c < bc - 1e-9) {bc = c; best = w;}}
   free.delete(best); frames[j] = best; cost += bc;
  }
  return {frames, cost: cost / n};
 }
 let best: number[] = [], bc = Infinity, shape = 0;
 // Each way of choosing an ordered n of the k windows.
 for (const p of permsOf(k)) {
  let c = 0;
  for (let j = 0; j < n; j++) c += shapeCost(photos[j], windows[p[j]]);
  // A little for each photo out of left-to-right order, so a tie keeps the order of the show.
  let o = 0;
  for (let j = 1; j < n; j++) if (xs[p[j]] < xs[p[j - 1]]) o += .01;
  if (c + o < bc - 1e-9) {bc = c + o; shape = c; best = p.slice(0, n);}
 }
 return {frames: best, cost: shape / n};
}
const centreX = (q: [number, number][]) => (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;

/** Slide motion: the wall, section by section. Each title slide gets a section kept for lettering;
 *  each run of photos fills the next section whose frames best fit their shapes, not one of the
 *  last two used. When a section has more frames than photos are left, the spare frames take
 *  photos from earlier in the show. */
export function planSlide(room: WallRoom, slides: PlanSlide[], starts: number[], total: number): Placed[] {
 const out: Placed[] = [], photos = photoSections(room), titles = titleSections(room);
 const end = (i: number) => starts[i + 1] ?? total;
 const all = slides.flatMap((s, i) => s.text ? [] : [i]);
 let i = 0, nTitle = 0;
 while (i < slides.length) {
  if (slides[i].text) {
   if (titles.length) out.push({section: titles[nTitle++ % titles.length], slides: [], title: i, t0: starts[i], t1: end(i)});
   i++; continue;
  }
  let run = 0;
  while (i + run < slides.length && !slides[i + run].text) run++;
  const recent = out.slice(-2).map(p => p.section);
  let pool = photos.filter(s => !recent.includes(s));
  if (!pool.length) pool = photos;
  let best: {section: number; frames: number[]; take: number; score: number} | undefined;
  for (const [order, s] of pool.entries()) {
   const prints = room.sections[s].prints, take = Math.min(prints.length, run);
   const group = slides.slice(i, i + take).map(x => x.aspect);
   const m = matchFrames(group, prints.map(aspectOf), prints.map(p => centreX(p.quad)));
   // Spare frames are a last resort; then the best fit; then the section that comes next in turn.
   const score = m.cost + (prints.length - take) * .5 + (room.sections[s].bias ?? 0) + order * 1e-3;
   if (!best || score < best.score) best = {section: s, frames: m.frames, take, score};
  }
  if (!best) break;
  const prints = room.sections[best.section].prints, filled = new Array<number>(prints.length).fill(-1);
  best.frames.forEach((w, j) => {filled[w] = i + j;});
  // Spare frames: the earlier photos that fit them best, each used once.
  const used = new Set(filled);
  filled.forEach((v, w) => {
   if (v >= 0) return;
   const pick = all.filter(x => !used.has(x)).sort((a, b) => shapeCost(slides[a].aspect, aspectOf(prints[w])) - shapeCost(slides[b].aspect, aspectOf(prints[w])) || a - b)[0];
   if (pick !== undefined) {filled[w] = pick; used.add(pick);}
  });
  out.push({section: best.section, slides: filled, t0: starts[i], t1: end(i + best.take - 1)});
  i += best.take;
 }
 return out;
}

/** Where the camera stops: an x on the chain of placed sections (in section pixels, 0 at the
 *  first section's start, past its margin) and when. When the screen shows most of a section, it
 *  stops at each section's middle; when it shows less (a tall video), at each column of frames. */
export function stopsOf(room: WallRoom, placed: Placed[], view: number): {x: number; t: number}[] {
 const W = room.width, M = room.margin, out: {x: number; t: number}[] = [];
 placed.forEach((p, n) => {
  // xs are in the section's picture pixels, which start a margin before the section.
  const s = room.sections[p.section], base = n * W - M;
  let xs: number[];
  if (view >= W * .8) xs = [M + W / 2];
  else if (s.title) xs = [s.title[0] + s.title[2] / 2];
  else {
   // Columns: windows whose middles are close together are seen at once.
   const cs = s.prints.map(q => centreX(q.quad)).sort((a, b) => a - b), cols: number[][] = [];
   for (const c of cs) {const last = cols.at(-1); if (last && c - last[0] < view * .45) last.push(c); else cols.push([c]);}
   xs = cols.map(c => (c[0] + c.at(-1)!) / 2);
  }
  xs.forEach((x, j) => out.push({x: base + x, t: p.t0 + (p.t1 - p.t0) * (j + .5) / xs.length}));
 });
 return out;
}

/** How far from the wall the camera stands: where a visitor stands at an exhibition, with the room
 *  filling the screen top to bottom, or close to the frames. */
export type WallDistance = 'gallery' | 'close';
/** The band of the room that holds the frames, their label cards and the lettering, top to bottom,
 *  in its picture pixels. */
export function bandOf(room: WallRoom): [number, number] {
 let top = room.height, bottom = 0;
 const take = (y: number) => {top = Math.min(top, y); bottom = Math.max(bottom, y);};
 for (const s of room.sections) {
  for (const p of s.prints) {for (const [, y] of p.quad) take(y); for (const [, y] of p.card ?? []) take(y);}
  if (s.title) {take(s.title[1]); take(s.title[1] + s.title[3]);}
 }
 return top < bottom ? [top, bottom] : [0, room.height];
}
/** The most a close view enlarges the room, against the exhibition distance. */
export const CLOSE_MAX = 1.5;
/** The camera on a W×H screen: the room's scale and the room pixel at the screen's top. Close in, the
 *  room is enlarged around its band of frames as far as the band still fits top to bottom, with a
 *  little wall above and below, and the widest frame still fits across. */
export function cameraOf(room: WallRoom, distance: WallDistance | undefined, W: number, H: number): {s: number; top: number; zoom: number} {
 const base = H / room.height;
 if (distance !== 'close') return {s: base, top: 0, zoom: 1};
 const [y0, y1] = bandOf(room), pad = room.height * .03;
 const widest = Math.max(1, ...room.sections.flatMap(s => s.prints.map(p => Math.max(...p.quad.map(q => q[0])) - Math.min(...p.quad.map(q => q[0])))));
 const zoom = Math.max(1, Math.min(CLOSE_MAX, room.height / (y1 - y0 + pad * 2), W / base / (widest * 1.12)));
 const seen = room.height / zoom, top = Math.min(room.height - seen, Math.max(0, (y0 + y1) / 2 - seen / 2));
 return {s: base * zoom, top, zoom};
}

/** The camera's x at time t, through the stops with no jolt: a monotone cubic, still before the
 *  first stop and after the last. */
export function panAt(stops: {x: number; t: number}[], t: number): number {
 const n = stops.length;
 if (!n) return 0;
 if (t <= stops[0].t || n === 1) return stops[0].x;
 if (t >= stops[n - 1].t) return stops[n - 1].x;
 let k = 0;
 while (k < n - 2 && t > stops[k + 1].t) k++;
 const slope = (i: number) => (stops[i + 1].x - stops[i].x) / Math.max(1e-6, stops[i + 1].t - stops[i].t);
 const tangent = (i: number) => {
  if (i === 0 || i === n - 1) return 0;
  const a = slope(i - 1), b = slope(i);
  return a * b <= 0 ? 0 : 2 * a * b / (a + b);
 };
 const a = stops[k], b = stops[k + 1], h = b.t - a.t, u = (t - a.t) / h;
 const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
 return h00 * a.x + h10 * h * tangent(k) + h01 * b.x + h11 * h * tangent(k + 1);
}

/** Fade motion: the camera stays still on one section while its photos change one at a time, each
 *  new photo fading into the frame that fits it best among those not changed lately. Title slides
 *  fade to a section kept for lettering and back. */
export interface FadeView { placed: Placed; x: number; slots: number[]; events: {slide: number; slot: number; t: number}[] }
export function planFade(room: WallRoom, slides: PlanSlide[], starts: number[], total: number, view: number): FadeView[] {
 const out: FadeView[] = [], photos = photoSections(room), titles = titleSections(room), W = room.width, mid = room.margin + W / 2;
 const end = (i: number) => starts[i + 1] ?? total;
 let i = 0, nTitle = 0;
 while (i < slides.length) {
  if (slides[i].text) {
   if (titles.length) {
    const s = room.sections[titles[nTitle++ % titles.length]];
    out.push({placed: {section: titles[(nTitle - 1) % titles.length], slides: [], title: i, t0: starts[i], t1: end(i)}, x: s.title ? s.title[0] + s.title[2] / 2 : mid, slots: [], events: []});
   }
   i++; continue;
  }
  let run = 0;
  while (i + run < slides.length && !slides[i + run].text) run++;
  const ids = [...Array(run).keys()].map(j => i + j);
  // The section, and where the camera stands on it, whose frames on screen best fit the photos.
  let best: {section: number; x: number; slots: number[]; score: number} | undefined;
  for (const [order, s] of photos.entries()) {
   const prints = room.sections[s].prints;
   const centres = view >= W * .8 ? [mid] : prints.map(p => centreX(p.quad));
   for (const x of centres) {
    const slots = prints.flatMap((p, w) => p.quad.every(([px]) => px >= x - view / 2 && px <= x + view / 2) ? [w] : []);
    if (!slots.length) continue;
    const fit = ids.reduce((c, j) => c + Math.min(...slots.map(w => shapeCost(slides[j].aspect, aspectOf(prints[w])))), 0) / run;
    // More frames on screen are livelier, but not more than there are photos to change.
    const score = fit + Math.abs(Math.min(slots.length, 5) - Math.min(run, 5)) * .12 + (room.sections[s].bias ?? 0) + order * 1e-3;
    if (!best || score < best.score) best = {section: s, x, slots, score};
   }
  }
  if (!best) {i += run; continue;}
  const b = best, prints = room.sections[b.section].prints, K = b.slots.length;
  const events: FadeView['events'] = [], last = new Map<number, number>();
  ids.forEach((j, n) => {
   // Not one of the frames changed in the last half-round, unless there is only one.
   const lately = new Set(events.slice(-Math.floor(K / 2)).map(e => e.slot));
   const open = b.slots.filter(w => K === 1 || !lately.has(w));
   const slot = open.reduce((a, b) => shapeCost(slides[j].aspect, aspectOf(prints[b])) < shapeCost(slides[j].aspect, aspectOf(prints[a])) - 1e-9 ? b : a);
   events.push({slide: j, slot, t: starts[j]}); last.set(slot, n);
  });
  // Before the first change each frame shows the last photo the run gives it, so the run can loop;
  // frames the run never reaches, and the frames off screen, take its photos in turn.
  const slots = prints.map((_, w) => {const n = last.get(w); return n !== undefined ? ids[n] : -1;});
  let fill = 0;
  slots.forEach((v, w) => {if (v < 0) slots[w] = ids[fill++ % run];});
  out.push({placed: {section: b.section, slides: slots, t0: starts[i], t1: end(i + run - 1)}, x: b.x, slots: b.slots, events});
  i += run;
 }
 return out;
}

/** The fade motion's frames at time t, within a view: each frame's photo, the one before and how
 *  far the change has gone. The first change happens as the view appears, so it shows at once. */
export function fadeFrames(v: FadeView, t: number, fade: number): Shown[] {
 const shown: Shown[] = v.placed.slides.map(cur => ({cur, prev: -1, a: 1}));
 v.events.forEach((e, n) => {
  if (e.t > t + 1e-9) return;
  const s = shown[e.slot];
  const a = n === 0 || fade <= 0 ? 1 : Math.min(1, (t - e.t) / fade);
  shown[e.slot] = {cur: e.slide, prev: a < 1 ? s.cur : -1, a};
 });
 return shown;
}

/** Which view is on screen at t, and the one fading out under it with how far the change has gone. */
export function viewAt(views: {placed: Placed}[], t: number, fade: number): {cur: number; prev: number; a: number} {
 if (!views.length) return {cur: -1, prev: -1, a: 1};
 let cur = 0;
 while (cur < views.length - 1 && views[cur + 1].placed.t0 <= t + 1e-9) cur++;
 const a = cur === 0 || fade <= 0 ? 1 : Math.min(1, (t - views[cur].placed.t0) / fade);
 return {cur, prev: a < 1 ? cur - 1 : -1, a};
}
