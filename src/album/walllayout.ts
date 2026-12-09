// Where prints go on a photo wall. Pure functions, no drawing: the room's proportions for each scene,
// a row of prints at eye level, staggered groups (salon hanging), home groups over a sideboard with
// frames leaning on it, and the fixed places where the fade motion swaps prints.
import type {PhotoWall} from './model.ts';
import {frameById, frameParts, framesOf, hashOf, matOf, pickFrame} from './frames.ts';

export type Scene = NonNullable<PhotoWall['scene']>;
/** What the layout needs to know about a slide. */
export interface WallSlide { id: string; text: boolean; aspect: number }
/** A print or a line of lettering: the picture's rectangle, the frame's extent e round it on every
 *  side; stand marks a print leaning on the sideboard; label where its label card starts. */
export interface Hung { slide: number; text: boolean; x: number; y: number; w: number; h: number; frame: string; k: number; e: number; u?: number; stand?: boolean; label?: boolean; z?: number }
/** A sideboard: its span, the y of its top's back edge, pixels per unit of H (smaller when a
 *  home group is shrunk to fit a narrow screen), and how far its top reaches out from the wall
 *  (pixels at the wall). */
export interface Board { x: number; w: number; seed: number; back: number; scale: number; depth: number }
/** A thing standing on a sideboard at y, s high, z out from the wall. */
export interface Thing { kind: 'vase' | 'books' | 'bowl'; x: number; y: number; s: number; seed: number; z: number }
export interface Hanging { items: Hung[]; boards: Board[]; things: Thing[]; width: number; unit: number }

/** The room's proportions on a W × H screen, as fractions of H unless noted. */
export interface Geo {
 scene: Scene;
 /** Centre line of a row of prints, and the long side of a full-size print (pixels). */
 eye: number; unit: number;
 /** The band staggered groups are hung in (pixels from the top). */
 top: number; bottom: number;
 /** Where the wall meets the floor, and the chair rail above the panelling (pixels). */
 floor?: number; rail?: number;
 /** The sideboard's top: its back edge against the wall and its front edge (pixels). */
 back?: number; front?: number;
 /** Space between prints in a row; whether a row may stack two small prints. */
 gap: number; pairs: boolean;
 /** The camera: the height of the vanishing point (pixels from the top), its distance from the
  *  wall, and the pixels a metre of wall takes, for what stands out from the wall. */
 vp: number; dist: number; metre: number;
}
export function geoOf(W: number, H: number, pw: PhotoWall): Geo {
 const scene = pw.scene ?? 'wall', dist = H * 1.5;
 if (scene === 'gallery') {const unit = Math.min(H * .46, W * .5); return {scene, eye: H * .44, unit, top: H * .07, bottom: H * .79, floor: H * .865, gap: unit * .5, pairs: false, vp: H * .44, dist, metre: H / 3.5};}
 if (scene === 'museum') {const unit = Math.min(H * .4, W * .5); return {scene, eye: H * .39, unit, top: H * .05, bottom: H * .66, floor: H * .875, rail: H * .7, gap: unit * .42, pairs: false, vp: H * .39, dist, metre: H / 3.6};}
 if (scene === 'home') {const unit = Math.min(H * .44, W * .5); return {scene, eye: H * .36, unit, top: H * .055, bottom: H * .7, back: H * .776, front: H * .806, gap: unit * .26, pairs: true, vp: H * .47, dist, metre: H / 1.9};}
 const unit = Math.min(H * .52, W * .55);
 return {scene, eye: H * .48, unit, top: H * .08, bottom: H * .88, gap: unit * .24, pairs: true, vp: H * .5, dist, metre: H / 2.4};
}
/** How much larger something z pixels out from the wall looks than the wall behind it. */
export const depthScale = (geo: Pick<Geo, 'dist'>, z: number) => geo.dist / (geo.dist - Math.min(z, geo.dist * .8));
/** A home group's sideboard, things and leaning prints, z out from the wall, for a group drawn
 *  at scale pixels per unit of H (a metre is scale / 1.9). */
const HOME_METRE = 1 / 1.9;
export const boardDepth = (scale: number) => .44 * HOME_METRE * scale;
export const standZ = (scale: number) => .045 * HOME_METRE * scale;
export function thingZ(kind: Thing['kind'], seed: number, scale: number): number {
 const r = (seed % 1000) / 1000, [a, b] = kind === 'vase' ? [.15, .27] : kind === 'books' ? [.1, .2] : [.18, .29];
 return (a + (b - a) * r) * HOME_METRE * scale;
}
/** How the prints hang: home always in groups over sideboards. */
export const hangOf = (pw: PhotoWall): 'line' | 'salon' | 'home' => (pw.scene ?? 'wall') === 'home' ? 'home' : pw.hang ?? 'line';
/** Labels sit beside prints in a row. */
export const labelsOn = (pw: PhotoWall) => !!pw.label?.on && hangOf(pw) === 'line';
/** A label card's width and the space before it, for a screen H tall. */
/** A label card's width and its gap from the print: sized from the screen's short side. */
export const labelSpace = (W: number, H: number) => {const s = Math.min(W, H); return {w: s * .17, gap: s * .032, s};};

const jitter = (id: string, salt: string) => (hashOf(id + salt) % 1000) / 1000 - .5;
function extent(frame: string, pw: PhotoWall, unit: number, k: number) {
 const def = frameById(frame);
 return frameParts(def, matOf(def, pw.mat), unit, k).e;
}
/** Picture size for an aspect ratio with the given long side; panoramas get a little more width. */
function sizeFor(aspect: number, long: number): {w: number; h: number} {
 if (aspect >= 1) {const w = long * Math.min(1.6, Math.max(1, aspect / 1.5)); return {w, h: w / aspect};}
 return {w: long * aspect, h: long};
}

/** Hangs the slides in a row along the wall, centred on eye level: mostly single prints, with
 *  now and then two landscape prints one above the other, as on a gallery wall. */
export function hangStrip(slides: WallSlide[], W: number, H: number, pw: PhotoWall, geo = geoOf(W, H, pw)): Hanging {
 const {unit, gap, eye} = geo, list = framesOf(pw.frames), lab = labelsOn(pw) ? labelSpace(W, H) : undefined;
 const items: Hung[] = [];
 let x = 0, prev = '', stacked = false;
 for (let i = 0; i < slides.length; i++) {
  const s = slides[i], n = slides[i + 1];
  if (s.text) {
   const w = unit * 1.05, h = unit * .5;
   items.push({slide: i, text: true, x, y: eye - h / 2, w, h, frame: '', k: 1, e: 0});
   x += w + gap; stacked = false;
   continue;
  }
  const pair = geo.pairs && !!n && !n.text && !stacked && s.aspect >= 1.15 && s.aspect <= 1.9 && n.aspect >= 1.15 && n.aspect <= 1.9 && hashOf(s.id) % 3 === 0;
  if (pair) {
   const k = .6, f1 = pickFrame(list, s.id, prev), f2 = pickFrame(list, n.id, f1);
   const a = sizeFor(s.aspect, unit * k), b = sizeFor(n.aspect, unit * k);
   const e1 = extent(f1, pw, unit, k), e2 = extent(f2, pw, unit, k);
   const colW = Math.max(a.w + e1 * 2, b.w + e2 * 2), between = unit * .13;
   const total = a.h + e1 * 2 + between + b.h + e2 * 2;
   const top = eye - total / 2, extra = lab ? lab.gap + lab.w : 0;
   items.push({slide: i, text: false, x: x + (colW - a.w) / 2, y: top + e1, w: a.w, h: a.h, frame: f1, k, e: e1, label: !!lab});
   items.push({slide: i + 1, text: false, x: x + (colW - b.w) / 2, y: top + e1 * 2 + a.h + between + e2, w: b.w, h: b.h, frame: f2, k, e: e2, label: !!lab});
   x += colW + extra + gap; prev = f2; stacked = true; i++;
   continue;
  }
  const k = 1 - (hashOf(s.id + 'k') % 3) * .06, frame = pickFrame(list, s.id, prev);
  const {w, h} = sizeFor(s.aspect, unit * k), e = extent(frame, pw, unit, k);
  const lift = geo.scene === 'wall' ? jitter(s.id, 'y') * unit * .06 : 0;
  items.push({slide: i, text: false, x: x + e, y: eye - h / 2 + lift, w, h, frame, k, e, label: !!lab});
  x += w + e * 2 + (lab ? lab.gap + lab.w : 0) + gap; prev = frame; stacked = false;
 }
 return {items, width: Math.max(0, x - gap), unit, boards: [], things: []};
}

// Groups. A template is drawn up in units of H (home) or of the hanging band's height (salon):
// boxes hold a framed print, which is fitted inside and pushed towards the group's middle (ax, ay);
// a standing box rests on the sideboard. Boxes never overlap; standing prints and things on the
// sideboard stay clear of the prints hung above them.
export interface Box { x: number; y: number; w: number; h: number; ax: number; ay: number; stand?: boolean }
export interface Template { w: number; slots: Box[]; board?: [number, number]; things?: {kind: Thing['kind']; x: number; s: number}[] }
const B = (x: number, y: number, w: number, h: number, ax = 0, ay = 0): Box => ({x, y, w, h, ax, ay});
/** A print leaning on the sideboard, its foot on the sideboard's back edge (home only). */
const ST = (x: number, w: number, h: number): Box => ({x, y: HOME_BACK - h, w, h, ax: 0, ay: 1, stand: true});
const T = (kind: Thing['kind'], x: number, s: number) => ({kind, x, s});
export const HOME_BACK = .776;

export const SALON: Template[] = [
 {w: 1.52, slots: [B(0, .06, .94, .88, 1, 0), B(.98, .06, .54, .42, -1, 1), B(.98, .52, .54, .42, -1, -1)]},
 {w: 1.28, slots: [B(0, .06, .62, .42, 1, 1), B(.66, .06, .62, .42, -1, 1), B(0, .52, .62, .42, 1, -1), B(.66, .52, .62, .42, -1, -1)]},
 {w: 2.08, slots: [B(0, .04, .64, .64), B(.7, .28, .66, .68), B(1.42, .1, .66, .6)]},
 {w: 1.96, slots: [B(0, .14, .5, .34, 1, 1), B(0, .52, .5, .34, 1, -1), B(.54, 0, .88, 1), B(1.46, .1, .5, .38, -1, 1), B(1.46, .52, .5, .38, -1, -1)]},
 {w: 1.52, slots: [B(0, .06, .54, .42, 1, 1), B(0, .52, .54, .42, 1, -1), B(.58, .06, .94, .88, -1, 0)]},
 {w: 1.86, slots: [B(0, .02, .58, .5, 1, 1), B(0, .56, .58, .36, 1, -1), B(.62, .2, .7, .62), B(1.36, .38, .5, .5, -1, -1)]},
 {w: 1.5, slots: [B(0, .1, .73, .8, 1, 0), B(.77, .1, .73, .8, -1, 0)]},
 {w: 1.06, slots: [B(0, .04, 1.06, .92)]},
 // Narrow groups, for screens taller than wide.
 {w: .62, slots: [B(0, .04, .62, .44, 0, 1), B(0, .52, .62, .44, 0, -1)]},
 {w: .5, slots: [B(0, .06, .5, .88)]},
];
export const HOME: Template[] = [
 // A large print leaning at the left with a smaller one in front; two hung above the right.
 {w: 1.62, board: [.1, 1.38], slots: [ST(.16, .32, .42), ST(.4, .22, .17), B(.7, .06, .52, .34, 0, 1), B(.7, .44, .52, .22, 0, -1)], things: [T('vase', 1.3, .15)]},
 // A wide print centred over the sideboard, small frames leaning at either end.
 {w: 1.7, board: [.2, 1.5], slots: [B(.42, .08, .86, .52), ST(.24, .17, .23), ST(1.3, .18, .14)], things: [T('books', .7, .1), T('vase', 1.05, .12)]},
 // Three in a row, the middle one higher; one leaning below it.
 {w: 1.8, board: [.25, 1.55], slots: [B(.25, .14, .38, .46, 1, 0), B(.71, .1, .38, .46), B(1.17, .14, .38, .46, -1, 0), ST(.8, .2, .15)], things: [T('bowl', .42, .1), T('vase', 1.4, .13)]},
 // Four in a grid over the left, a tall print leaning at the right with a small one hung above it.
 {w: 1.66, board: [.1, 1.46], slots: [B(.16, .08, .4, .27, 1, 1), B(.6, .08, .4, .27, -1, 1), B(.16, .39, .4, .27, 1, -1), B(.6, .39, .4, .27, -1, -1), B(1.05, .1, .34, .22, 0, 1), ST(1.08, .28, .38)], things: [T('books', .3, .09)]},
 // A salon group over a long low sideboard.
 {w: 1.9, board: [.15, 1.75], slots: [B(.3, .16, .32, .42, 1, 0), B(.66, .06, .58, .4, 0, 1), B(.66, .5, .28, .2, 1, -1), B(.98, .5, .26, .2, -1, -1), B(1.28, .12, .3, .44, -1, 0)], things: [T('vase', .2, .14), T('books', 1.64, .08)]},
 // Narrow and square screens.
 {w: .58, board: [.03, .55], slots: [B(.06, .1, .46, .5), ST(.3, .18, .14)], things: [T('vase', .1, .12)]},
 {w: 1.0, board: [.08, .92], slots: [B(.14, .08, .38, .5, 1, 0), B(.56, .14, .32, .26, -1, 1), B(.56, .44, .32, .2, -1, -1)], things: [T('books', .26, .09), T('vase', .8, .1)]},
];
/** A group's boxes in pixels: home templates are in units of H, salon ones in units of the band. */
function placeBoxes(t: Template, geo: Geo, H: number, x0: number): {boxes: Box[]; scale: number} {
 const home = geo.scene === 'home', s = home ? H : geo.bottom - geo.top, y0 = home ? 0 : geo.top;
 return {scale: s, boxes: t.slots.map(b => ({...b, x: x0 + b.x * s, y: y0 + b.y * s, w: b.w * s, h: b.h * s}))};
}
/** The largest picture of an aspect ratio whose frame fits in a box, pushed towards (ax, ay). */
export function fitBox(b: Box, aspect: number, e: number): {x: number; y: number; w: number; h: number} {
 const w = Math.max(4, Math.min(b.w - e * 2, (b.h - e * 2) * aspect)), h = w / aspect;
 const fx = b.w - w - e * 2, fy = b.h - h - e * 2;
 return {x: b.x + e + fx * (b.ax + 1) / 2, y: b.y + e + fy * (b.ay + 1) / 2, w, h};
}
/** A print in a box: its frame, picked for the slide, and its size class k from the box. */
function printIn(b: Box, s: WallSlide, index: number, list: string[], prev: string, pw: PhotoWall, unit: number): Hung {
 const frame = pickFrame(list, s.id, prev);
 return {slide: index, text: false, ...framing(b, s.aspect, frame, pw, unit), frame, ...(b.stand ? {stand: true} : {})};
}
/** A print's size class, frame scale and place in a box. A small print gets a slimmer frame and
 *  mat, as a desk frame has, so the moulding never takes more than about a sixth of the box. */
export function framing(b: Box, aspect: number, frame: string, pw: PhotoWall, unit: number) {
 const k = kOfBox(b, unit), e0 = extent(frame, pw, unit, k), most = Math.min(b.w, b.h) * .16;
 const u = e0 > most ? Math.max(.35, most / e0) : 1, e = e0 * u;
 return {...fitBox(b, aspect, e), k, e, ...(u < 1 ? {u} : {})};
}
/** Pairs photos with boxes by shape: the widest photo to the widest box, and so on. */
function byShape(boxes: Box[], photos: number[], slides: WallSlide[]): [Box, number][] {
 const bs = boxes.map((b, i) => [b.w / b.h, i] as const).sort((a, b) => a[0] - b[0]);
 const ps = photos.slice().sort((a, b) => slides[a].aspect - slides[b].aspect);
 return bs.map(([, i], j) => [boxes[i], ps[j]] as [Box, number]).filter(([, p]) => p !== undefined);
}
/** Hangs the slides as a run of groups along the wall: staggered groups, or home groups over
 *  sideboards with prints leaning on them. Title slides get a group of their own. */
export function hangGroups(slides: WallSlide[], W: number, H: number, pw: PhotoWall, geo = geoOf(W, H, pw)): Hanging {
 const home = geo.scene === 'home', pool = home ? HOME : SALON, list = framesOf(pw.frames), unit = geo.unit;
 const items: Hung[] = [], boards: Board[] = [], things: Thing[] = [];
 const space = H * (home ? .12 : .2);
 let x = 0, i = 0, last = -1, prev = '';
 while (i < slides.length) {
  if (slides[i].text) {
   const w = unit * 1.1, h = unit * .5, cy = home ? geo.eye : (geo.top + geo.bottom) / 2;
   if (home) {
    const seed = hashOf(slides[i].id + 'v');
    boards.push({x: x + w * .1, w: w * .8, seed: hashOf(slides[i].id), back: geo.back!, scale: H, depth: boardDepth(H)});
    things.push({kind: 'vase', x: x + w * .78, y: geo.back!, s: H * .13, seed, z: thingZ('vase', seed, H)});
   }
   items.push({slide: i, text: true, x, y: cy - h / 2, w, h, frame: '', k: 1, e: 0});
   x += w + space; i++;
   continue;
  }
  let run = 0;
  while (i + run < slides.length && !slides[i + run].text) run++;
  // Wide groups for wide screens; the last group takes what is left.
  const fits = pool.map((t, j) => ({t, j})).filter(({t}) => t.slots.length <= run && t.w * (home ? 1 : (geo.bottom - geo.top) / H) <= Math.max(1.2, W / H * 1.25));
  const cands = fits.length ? fits : pool.map((t, j) => ({t, j})).filter(({t}) => t.slots.length <= run).sort((a, b) => a.t.w - b.t.w).slice(0, 1);
  const pick = cands.length > 1 ? cands.filter(c => c.j !== last) : cands;
  const {t, j} = pick[hashOf(slides[i].id + 'g') % pick.length] ?? {t: pool[pool.length - 1], j: pool.length - 1};
  const {boxes, scale} = placeBoxes(t, geo, H, x);
  const used = Math.min(run, boxes.length), ids = Array.from({length: used}, (_, n) => i + n);
  const pairs = byShape(boxes.slice(0, used), ids, slides);
  // Hung prints first, leaning ones in the order given (later ones stand in front).
  for (const [b, si] of pairs.filter(([b]) => !b.stand)) {const it = printIn(b, slides[si], si, list, prev, pw, unit); items.push(it); prev = it.frame;}
  for (const b of boxes.slice(0, used).filter(b => b.stand)) {const si = pairs.find(([bb]) => bb === b)?.[1]; if (si !== undefined) {const it = printIn(b, slides[si], si, list, prev, pw, unit); items.push({...it, z: standZ(scale)}); prev = it.frame;}}
  if (t.board) boards.push({x: x + t.board[0] * scale, w: (t.board[1] - t.board[0]) * scale, seed: hashOf(slides[i].id + 'b'), back: geo.back!, scale: H, depth: boardDepth(scale)});
  for (const th of t.things ?? []) {const seed = hashOf(slides[i].id + th.kind + th.x); things.push({kind: th.kind, x: x + th.x * scale, y: geo.back!, s: th.s * scale, seed, z: thingZ(th.kind, seed, scale)});}
  x += t.w * scale + space; i += used; last = j;
 }
 return {items, boards, things, width: Math.max(0, x - space), unit};
}
/** The layout for a slide motion: a row, staggered groups or home groups. */
export function hangWall(slides: WallSlide[], W: number, H: number, pw: PhotoWall): Hanging {
 const geo = geoOf(W, H, pw);
 return hangOf(pw) === 'line' ? hangStrip(slides, W, H, pw, geo) : hangGroups(slides, W, H, pw, geo);
}

/** Where the wall has slid to at time t: from a little before the first print to a little after
 *  the last one, at an even pace over the whole show. */
export function wallOffset(width: number, W: number, t: number, total: number): number {
 const x0 = -W * .3, x1 = Math.max(x0 + W * .3, width - W * .7);
 const u = total > 0 ? Math.min(1, Math.max(0, t / total)) : 0;
 return x0 + (x1 - x0) * u;
}

/** Places on the wall where prints are swapped, for the fade motion. */
export interface Slot { cx: number; cy: number; bw: number; bh: number }
export function slotsFor(W: number, H: number): Slot[] {
 const r = W / H;
 if (r >= 1.5) return [{cx: W * .2, cy: H * .49, bw: W * .25, bh: H * .58}, {cx: W * .5, cy: H * .47, bw: W * .28, bh: H * .68}, {cx: W * .8, cy: H * .49, bw: W * .25, bh: H * .58}];
 if (r >= 1.2) return [{cx: W * .19, cy: H * .49, bw: W * .29, bh: H * .52}, {cx: W * .5, cy: H * .47, bw: W * .3, bh: H * .62}, {cx: W * .81, cy: H * .49, bw: W * .29, bh: H * .52}];
 if (r > .8) return [{cx: W * .29, cy: H * .3, bw: W * .4, bh: H * .38}, {cx: W * .71, cy: H * .3, bw: W * .4, bh: H * .38}, {cx: W * .29, cy: H * .71, bw: W * .4, bh: H * .38}, {cx: W * .71, cy: H * .71, bw: W * .4, bh: H * .38}];
 return [{cx: W * .5, cy: H * .29, bw: W * .8, bh: H * .36}, {cx: W * .5, cy: H * .71, bw: W * .8, bh: H * .36}];
}
/** A place for a swapped print: a box, room for its label beside it, and for a print leaning on
 *  a sideboard, how far its foot stands out from the wall. */
export interface Spot { box: Box; label: boolean; z?: number }
/** The fade motion's places for the scene: a row at eye level (room left for labels), or one group
 *  sized to the screen, centred, with its sideboard and things. */
export function spotsFor(W: number, H: number, pw: PhotoWall): {spots: Spot[]; boards: Board[]; things: Thing[]} {
 const geo = geoOf(W, H, pw), hang = hangOf(pw);
 if (hang === 'line') {
  const lab = labelsOn(pw) ? labelSpace(W, H) : undefined, lift = geo.scene === 'wall' ? 0 : geo.eye - H * .48;
  const bandH = (geo.floor ?? geo.rail ?? H) - H * .06;
  const spots = slotsFor(W, H).map(s => {
   const bh = Math.min(s.bh, bandH * .86, (s.cy + lift - H * .04) * 2), bw = s.bw - (lab ? lab.w + lab.gap : 0);
   const cx = s.cx - (lab ? (lab.w + lab.gap) / 2 : 0);
   return {box: {x: cx - bw / 2, y: s.cy + lift - bh / 2, w: bw, h: bh, ax: 0, ay: 0}, label: !!lab};
  });
  return {spots, boards: [], things: []};
 }
 const home = hang === 'home', pool = home ? HOME : SALON, band = home ? H : geo.bottom - geo.top;
 const room = W * .94 / band;
 const t = pool.filter(t => t.w <= room).sort((a, b) => b.slots.length - a.slots.length || b.w - a.w)[0] ?? pool.slice().sort((a, b) => a.w - b.w)[0];
 const k = Math.min(1, room / t.w), x0 = (W - t.w * band * k) / 2;
 const geoK = home ? geo : {...geo, bottom: geo.top + (geo.bottom - geo.top) * k};
 const {boxes, scale} = placeBoxes(t, geoK, home ? H * k : H, x0);
 // A home group shrunk to fit a narrow screen keeps its sideboard at the bottom.
 const dy = home ? H * (1 - k) : (geo.bottom - geo.top) * (1 - k) / 2;
 const shift = (b: Box): Box => ({...b, y: b.y + dy});
 return {
  spots: boxes.map(b => ({box: shift(b), label: false, ...(b.stand ? {z: standZ(scale)} : {})})),
  boards: t.board ? [{x: x0 + t.board[0] * scale, w: (t.board[1] - t.board[0]) * scale, seed: 7, back: HOME_BACK * scale + dy, scale, depth: boardDepth(scale)}] : [],
  things: (t.things ?? []).map((th, n) => ({kind: th.kind, x: x0 + th.x * scale, y: HOME_BACK * scale + dy, s: th.s * scale, seed: 11 + n * 337, z: thingZ(th.kind, 11 + n * 337, scale)})),
 };
}
/** For each slot: the slide showing now, the one it replaced, and how far the swap has gone (0–1).
 *  Slide i hangs in slot i mod K from its start time. */
export function fadeState(n: number, K: number, starts: number[], t: number, fade: number): {cur: number; prev: number; a: number}[] {
 const out = [];
 for (let j = 0; j < K; j++) {
  let cur = -1;
  for (let i = j; i < n; i += K) {if ((starts[i] ?? Infinity) <= t + 1e-9) cur = i; else break;}
  const a = cur < 0 ? 0 : fade > 0 ? Math.min(1, Math.max(0, (t - starts[cur]) / fade)) : 1;
  out.push({cur, prev: cur >= K ? cur - K : -1, a});
 }
 return out;
}
/** The old print fades out, then the new one fades in, with a moment of bare wall between. */
export const swapAlpha = (a: number) => ({old: Math.max(0, Math.min(1, 1 - a * 1.6)), new: Math.max(0, Math.min(1, (a - .375) * 1.6))});
/** The largest picture of an aspect ratio whose frame fits in a slot. */
export function fitSlot(slot: Slot, aspect: number, e: number): {w: number; h: number} {
 const w = Math.max(10, Math.min(slot.bw - e * 2, (slot.bh - e * 2) * aspect));
 return {w, h: w / aspect};
}
/** A print's size class in a fade box. */
const kOfBox = (b: Box, unit: number) => Math.min(1.15, Math.max(.3, Math.max(b.w, b.h) / unit));
