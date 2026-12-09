// Picture frames for the photo wall, drawn from the moulding's cross-section. A profile is a list
// of bands from the frame's outer edge in towards the picture, each with a slope; a light above
// and to the left of the wall shades every band on each side, so flat, rounded (bullnose),
// hollow (scoop), stepped and carved mouldings catch the light the way real ones do. Wood grain,
// gold leaf, brushed metal, linen, mat board and wall plaster are generated here; nothing is a
// stored image.
import type {Source} from './render.ts';

export type Finish = 'paint' | 'wood' | 'leaf' | 'metal' | 'linen';
export interface Material { color: string; finish: Finish; gloss: number; grain?: 'oak' | 'walnut' | 'ash' | 'washed' }
/** One band of a profile: its share of the moulding's width, its slope in degrees at the outer
 *  edge (a) and the inner edge (b, the same as a when left out), where a positive slope faces the
 *  frame's outer edge; its material, and whether it is carved into a row of beads. */
export interface Band { w: number; a: number; b?: number; m: number; beads?: boolean }
export interface Mat { color: string; width: number; inner?: string; reveal?: number }
export interface FrameDef {
 id: string; zh: string; en: string;
 /** Moulding width and depth off the wall, as shares of the wall's print unit. */
 width: number; depth: number;
 profile: Band[]; materials: Material[];
 /** The mat that comes with the frame; for a floater it is the gap round the canvas, for a
  *  frameless glass the paper border. */
 mat?: Mat;
 kind?: 'float' | 'box' | 'clip';
}

const M = {
 black: {color: '#1d1d1f', finish: 'paint', gloss: .28},
 matteBlack: {color: '#171717', finish: 'paint', gloss: .07},
 white: {color: '#f1f0ec', finish: 'paint', gloss: .12},
 oak: {color: '#b58a58', finish: 'wood', grain: 'oak', gloss: .1},
 walnut: {color: '#5a3925', finish: 'wood', grain: 'walnut', gloss: .22},
 ash: {color: '#d8c4a0', finish: 'wood', grain: 'ash', gloss: .08},
 washed: {color: '#e3ddd1', finish: 'wood', grain: 'washed', gloss: .05},
 gold: {color: '#c29945', finish: 'leaf', gloss: .85},
 oldGold: {color: '#86662b', finish: 'leaf', gloss: .45},
 brass: {color: '#b7975a', finish: 'metal', gloss: .75},
 silver: {color: '#a8abae', finish: 'metal', gloss: .85},
 linen: {color: '#e4ddcc', finish: 'linen', gloss: 0},
} satisfies Record<string, Material>;

const WHITE_MAT = '#f8f6f0';
export const FRAMES: FrameDef[] = [
 {id: 'gallery-black', zh: '畫廊黑框', en: 'Gallery black', width: .042, depth: .07, materials: [M.black],
  profile: [{w: .1, a: 65, b: 25, m: 0}, {w: .8, a: 0, m: 0}, {w: .1, a: -40, b: -72, m: 0}], mat: {color: WHITE_MAT, width: .17}},
 {id: 'thin-black', zh: '細黑框', en: 'Thin black', width: .024, depth: .05, materials: [M.matteBlack],
  profile: [{w: .2, a: 60, b: 10, m: 0}, {w: .6, a: 0, m: 0}, {w: .2, a: -30, b: -72, m: 0}], mat: {color: '#fbfaf6', width: .12}},
 {id: 'white', zh: '白木框', en: 'White wood', width: .05, depth: .06, materials: [M.white],
  profile: [{w: .14, a: 70, b: 15, m: 0}, {w: .72, a: 0, m: 0}, {w: .14, a: -20, b: -72, m: 0}]},
 {id: 'oak', zh: '橡木框', en: 'Oak', width: .05, depth: .06, materials: [M.oak],
  profile: [{w: .1, a: 60, b: 10, m: 0}, {w: .8, a: 0, m: 0}, {w: .1, a: -30, b: -72, m: 0}], mat: {color: '#f6f3ec', width: .13}},
 {id: 'walnut', zh: '胡桃木圓框', en: 'Walnut round', width: .058, depth: .07, materials: [M.walnut],
  profile: [{w: .88, a: 80, b: -55, m: 0}, {w: .12, a: -60, b: -82, m: 0}]},
 {id: 'ash-scoop', zh: '淺木凹弧框', en: 'Ash scoop', width: .068, depth: .07, materials: [M.ash],
  profile: [{w: .12, a: 75, b: 10, m: 0}, {w: .74, a: -38, b: 38, m: 0}, {w: .14, a: 20, b: -75, m: 0}], mat: {color: '#f4f1ea', width: .11}},
 {id: 'washed', zh: '刷白木框', en: 'Whitewashed', width: .062, depth: .06, materials: [M.washed],
  profile: [{w: .16, a: 55, b: 20, m: 0}, {w: .68, a: -5, m: 0}, {w: .16, a: -40, b: -72, m: 0}]},
 {id: 'gold-classic', zh: '古典金框', en: 'Classic gold', width: .115, depth: .11, materials: [M.gold, M.oldGold, M.linen],
  profile: [{w: .07, a: 75, b: 30, m: 0}, {w: .1, a: 0, m: 1, beads: true}, {w: .09, a: -40, b: 35, m: 0}, {w: .22, a: 65, b: -60, m: 0},
   {w: .06, a: -35, b: 10, m: 1}, {w: .06, a: 60, b: -60, m: 0, beads: true}, {w: .34, a: -6, m: 2}, {w: .06, a: 70, b: -70, m: 0}]},
 {id: 'black-gold', zh: '黑框金邊', en: 'Black, gold lip', width: .062, depth: .08, materials: [M.black, M.gold],
  profile: [{w: .12, a: 60, b: 20, m: 0}, {w: .58, a: -14, m: 0}, {w: .12, a: 55, b: -55, m: 1}, {w: .18, a: -50, b: -72, m: 0}], mat: {color: WHITE_MAT, width: .13}},
 {id: 'brass', zh: '細黃銅框', en: 'Thin brass', width: .017, depth: .04, materials: [M.brass],
  profile: [{w: .3, a: 60, b: 15, m: 0}, {w: .45, a: 0, m: 0}, {w: .25, a: -30, b: -72, m: 0}], mat: {color: '#fbfaf6', width: .14}},
 {id: 'silver', zh: '銀色鋁框', en: 'Silver aluminium', width: .02, depth: .045, materials: [M.silver],
  profile: [{w: .25, a: 50, b: 10, m: 0}, {w: .55, a: 0, m: 0}, {w: .2, a: -40, b: -75, m: 0}], mat: {color: '#28282a', width: .12}},
 {id: 'float', zh: '浮框畫布', en: 'Canvas floater', width: .032, depth: .12, kind: 'float', materials: [M.oak],
  profile: [{w: .2, a: 60, b: 15, m: 0}, {w: .8, a: 0, m: 0}], mat: {color: '#14110e', width: .024}},
 {id: 'box', zh: '白色深盒框', en: 'White shadow box', width: .05, depth: .18, kind: 'box', materials: [M.white],
  profile: [{w: .12, a: 65, b: 15, m: 0}, {w: .88, a: 0, m: 0}], mat: {color: '#fbfaf6', width: .13}},
 {id: 'double-mat', zh: '雙層卡紙', en: 'Double mat', width: .036, depth: .06, materials: [M.black],
  profile: [{w: .15, a: 60, b: 15, m: 0}, {w: .7, a: 0, m: 0}, {w: .15, a: -35, b: -72, m: 0}], mat: {color: '#3a3a3c', width: .15, inner: '#f8f7f3', reveal: .012}},
 {id: 'clip', zh: '無框玻璃', en: 'Frameless glass', width: 0, depth: .02, kind: 'clip', materials: [M.white], profile: [], mat: {color: '#fdfdfb', width: .06}},
];
export const FRAME_SETS: {id: string; zh: string; en: string; frames: string[]}[] = [
 {id: 'mixed', zh: '混搭', en: 'Mixed', frames: FRAMES.map(f => f.id)},
 {id: 'gallery', zh: '畫廊', en: 'Gallery', frames: ['gallery-black', 'thin-black', 'white', 'double-mat', 'box', 'silver']},
 {id: 'wood', zh: '原木', en: 'Wood', frames: ['oak', 'walnut', 'ash-scoop', 'washed', 'float']},
 {id: 'classic', zh: '古典', en: 'Classic', frames: ['gold-classic', 'black-gold', 'brass', 'walnut']},
];
export const frameById = (id: string): FrameDef => FRAMES.find(f => f.id === id) ?? FRAMES[0];
/** The frames a photo wall chooses from: a collection, or one frame. */
export function framesOf(choice: string): string[] {
 return FRAME_SETS.find(s => s.id === choice)?.frames ?? (FRAMES.some(f => f.id === choice) ? [choice] : FRAME_SETS[0].frames);
}
export function hashOf(s: string): number {
 let h = 2166136261;
 for (let i = 0; i < s.length; i++) {h ^= s.charCodeAt(i); h = Math.imul(h, 16777619);}
 return h >>> 0;
}
/** A frame for one print, the same every time for the same print, and not the same as its neighbour's. */
export function pickFrame(list: string[], key: string, prev = ''): string {
 if (!list.length) return FRAMES[0].id;
 const i = hashOf(key) % list.length;
 return list[i] === prev && list.length > 1 ? list[(i + 1) % list.length] : list[i];
}
/** The mat a print gets: 'auto' keeps the frame's own; floaters, shadow boxes and frameless glass always keep theirs. */
export function matOf(def: FrameDef, mode: 'auto' | 'on' | 'off'): Mat | undefined {
 if (def.kind) return def.mat;
 if (mode === 'off') return undefined;
 if (mode === 'on') return def.mat ?? {color: WHITE_MAT, width: .13};
 return def.mat;
}
/** Moulding, mat and shadow-box walls, in wall units, for a print at size factor k (1 for a full-size print). */
export function frameParts(def: FrameDef, mat: Mat | undefined, unit: number, k: number) {
 const fw = def.width * unit * (.75 + .25 * k);
 const mw = mat ? mat.width * unit * (.55 + .45 * k) : 0;
 const dw = def.kind === 'box' ? .035 * unit : 0;
 return {fw, mw, dw, e: fw + mw + dw};
}

// Lighting: one light above and a little to the left of the wall, seen straight on.
const norm = (v: number[]) => {const l = Math.hypot(...v); return v.map(x => x / l);};
const LIGHT = norm([-.32, -.78, .9]);
const HALF = norm([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);
const AMBIENT = .4;
const FLAT = AMBIENT + (1 - AMBIENT) * LIGHT[2];
/** Brightness of a surface relative to a flat face, and its highlight, on a side of the frame
 *  facing (nx, ny) on the wall, for a slope in degrees (positive faces the outer edge). */
export function lightOf(nx: number, ny: number, deg: number, shininess = 22): {shade: number; spec: number} {
 const r = deg * Math.PI / 180, s = Math.sin(r);
 const N = [nx * s, ny * s, Math.cos(r)];
 const d = Math.max(0, N[0] * LIGHT[0] + N[1] * LIGHT[1] + N[2] * LIGHT[2]);
 const h = Math.max(0, N[0] * HALF[0] + N[1] * HALF[1] + N[2] * HALF[2]);
 return {shade: (AMBIENT + (1 - AMBIENT) * d) / FLAT, spec: h ** shininess};
}

// Colours.
function rgbOf(hex: string): [number, number, number] {
 const v = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
 return [v >> 16 & 255, v >> 8 & 255, v & 255];
}
export function luminance(hex: string): number {
 const [r, g, b] = rgbOf(hex).map(c => {const x = c / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;});
 return .2126 * r + .7152 * g + .0722 * b;
}
const css = (c: number[], a = 1) => `rgba(${c.map(x => Math.round(Math.max(0, Math.min(255, x)))).join(',')},${a})`;
const mix = (c: number[], k: number) => c.map(x => k >= 1 ? x + (255 - x) * Math.min(1, k - 1) : x * k);

// Generated textures, made once each and repeated.
type Canvas = HTMLCanvasElement;
function canvas(w: number, h: number): Canvas {
 const c = document.createElement('canvas');
 c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
 return c;
}
function prng(seed: number) {
 let s = seed || 1;
 return () => {s = Math.imul(s ^ s >>> 15, 1 | s); s ^= s + Math.imul(s ^ s >>> 7, 61 | s); return ((s ^ s >>> 14) >>> 0) / 4294967296;};
}
const TAU = Math.PI * 2;
const tiles = new Map<string, Canvas>();
function makeTile(key: string, w: number, h: number, pixel: (x: number, y: number, rnd: () => number, row: number) => [number, number, number, number?], rows?: (rnd: () => number) => Float32Array): Canvas {
 const hit = tiles.get(key);
 if (hit) return hit;
 const c = canvas(w, h), g = c.getContext('2d')!, img = g.createImageData(w, h), rnd = prng(hashOf(key));
 const r = rows?.(rnd);
 for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const [R, G, B, A = 255] = pixel(x, y, rnd, r ? r[y] : 0), o = (y * w + x) * 4;
  img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = A;
 }
 g.putImageData(img, 0, 0);
 tiles.set(key, c);
 return c;
}
const smoothRows = (n: number, amount: number) => (rnd: () => number) => {
 const raw = Float32Array.from({length: n}, () => rnd() * 2 - 1), out = new Float32Array(n);
 for (let i = 0; i < n; i++) out[i] = (raw[i] * 2 + raw[(i + 1) % n] + raw[(i + n - 1) % n]) / 4 * amount;
 return out;
};
/** Wood grain running along x, nearly straight as in milled moulding: a profile of growth lines
 *  across the board, shifted a little along its length; repeats both ways. */
function woodTile(m: Material): Canvas {
 const W = 512, H = 128, base = rgbOf(m.color), grain = m.grain ?? 'oak';
 const contrast = {oak: .3, walnut: .34, ash: .16, washed: .22}[grain];
 const seed = prng(hashOf(m.color + grain)), ph = Array.from({length: 6}, () => seed() * TAU);
 // Growth lines across the board: soft early wood, sharper late-wood lines of varying strength.
 const line = new Float32Array(H);
 const count = {oak: 9, walnut: 12, ash: 16, washed: 10}[grain];
 for (let i = 0; i < count; i++) {
  const at = (i + seed() * .7) / count * H, width = .8 + seed() * (grain === 'ash' ? 1 : 2.2), strength = .35 + seed() * .65;
  for (let y = 0; y < H; y++) {
   const d = Math.min(Math.abs(y - at), H - Math.abs(y - at));
   line[y] += strength * Math.exp(-(d * d) / (width * width));
  }
 }
 for (let y = 0; y < H; y++) line[y] += (seed() - .5) * .25;
 const dark = grain === 'washed' ? [140, 124, 104] : base.map(c => c * .58);
 const at = (y: number) => {const i = Math.floor(y), f = y - i; return line[((i % H) + H) % H] * (1 - f) + line[(((i + 1) % H) + H) % H] * f;};
 return makeTile(`wood${m.color}${grain}`, W, H, (x, y, rnd, row) => {
  const u = x / W * TAU;
  const shift = 2.2 * Math.sin(u + ph[0]) + 1.1 * Math.sin(2 * u + ph[1]) + .5 * Math.sin(5 * u + ph[2]);
  const k = Math.max(0, Math.min(1, (at(y + shift) * contrast + row + (rnd() - .5) * .05) * (grain === 'washed' ? .9 : 1)));
  return [0, 1, 2].map(i => base[i] + (dark[i] - base[i]) * k) as [number, number, number];
 }, smoothRows(H, .035));
}
function leafTile(m: Material): Canvas {
 const S = 256, base = rgbOf(m.color), seed = prng(hashOf(m.color)), ph = Array.from({length: 6}, () => seed() * TAU);
 return makeTile(`leaf${m.color}`, S, S, (x, y, rnd) => {
  const u = x / S * TAU, v = y / S * TAU;
  let k = 1 + .05 * Math.sin(u * 2 + v + ph[0]) + .04 * Math.sin(u * 3 - v * 2 + ph[1]) + .03 * Math.sin(v * 5 + ph[2]) + (rnd() - .5) * .05;
  // Seams between the squares of leaf.
  if (x % 64 === 0 || y % 64 === 0) k *= .9;
  return base.map(c => c * k) as [number, number, number];
 });
}
function metalTile(m: Material): Canvas {
 const base = rgbOf(m.color);
 return makeTile(`metal${m.color}`, 512, 64, (_x, _y, rnd, row) => base.map(c => c * (1 + row + (rnd() - .5) * .03)) as [number, number, number], smoothRows(64, .07));
}
function linenTile(m: Material): Canvas {
 const base = rgbOf(m.color);
 return makeTile(`linen${m.color}`, 64, 64, (x, y, rnd) => {
  const warp = (y % 4 < 2 ? 1 : -1) * Math.sin(x / 4 * TAU) * .04, weft = (x % 4 < 2 ? 1 : -1) * Math.sin(y / 4 * TAU) * .04;
  return base.map(c => c * (1 + warp + weft + (rnd() - .5) * .06)) as [number, number, number];
 });
}
/** Fine speckle for mat board, paint and canvas, drawn over a fill at low strength. */
function grainTile(): Canvas {
 return makeTile('grain', 128, 128, (_x, _y, rnd) => {const v = rnd(); return v > .5 ? [255, 255, 255, (v - .5) * 26] : [0, 0, 0, (.5 - v) * 26];});
}
/** Painted plaster, clean: the faintest broad unevenness and a fine roller texture; repeats both ways. */
export function plasterTile(color: string): Canvas {
 const S = 512, base = rgbOf(color), seed = prng(hashOf(color)), ph = Array.from({length: 8}, () => seed() * TAU);
 const strength = luminance(color) > .3 ? 1 : 1.5;
 return makeTile(`plaster${color}`, S, S, (x, y, rnd) => {
  const u = x / S * TAU, v = y / S * TAU;
  const broad = .0025 * Math.sin(u + ph[0]) * Math.sin(v + ph[1]) + .0018 * Math.sin(2 * u + v + ph[2]);
  const stipple = .0035 * Math.sin(u * 41 + v * 37 + ph[4]) * Math.sin(u * 29 - v * 53 + ph[5]);
  const k = 1 + (broad + stipple + (rnd() - .5) * .011) * strength;
  return base.map(c => c * k) as [number, number, number];
 });
}
/** Wood grain running along x for furniture, from the frame mouldings' generator. */
export const woodTexture = (color: string, grain: 'oak' | 'walnut' | 'ash' | 'washed') => woodTile({color, finish: 'wood', grain, gloss: .1});
/** Fine speckle, white and black, for paint and paper. */
export const grainTexture = () => grainTile();
export {prng, rgbOf};
function textureOf(m: Material): Canvas | undefined {
 return m.finish === 'wood' ? woodTile(m) : m.finish === 'leaf' ? leafTile(m) : m.finish === 'metal' ? metalTile(m) : m.finish === 'linen' ? linenTile(m) : undefined;
}

// Geometry.
interface Rect { x: number; y: number; w: number; h: number }
const inset = (r: Rect, d: number): Rect => ({x: r.x + d, y: r.y + d, w: r.w - d * 2, h: r.h - d * 2});
/** The four sides, each with the direction it faces on the wall. */
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
/** The mitred strip of a side between insets d0 and d1 from the rectangle's edge. */
function strip(r: Rect, d0: number, d1: number, side: number): [number, number][] {
 const {x, y, w, h} = r, X = x + w, Y = y + h;
 switch (side) {
  case 0: return [[x + d0, y + d0], [X - d0, y + d0], [X - d1, y + d1], [x + d1, y + d1]];
  case 1: return [[X - d0, y + d0], [X - d0, Y - d0], [X - d1, Y - d1], [X - d1, y + d1]];
  case 2: return [[X - d0, Y - d0], [x + d0, Y - d0], [x + d1, Y - d1], [X - d1, Y - d1]];
  default: return [[x + d0, Y - d0], [x + d0, y + d0], [x + d1, y + d1], [x + d1, Y - d1]];
 }
}
function path(g: CanvasRenderingContext2D, pts: [number, number][]) {
 g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
 for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
 g.closePath();
}
/** A gradient across a side, from inset d0 to inset d1. */
function across(g: CanvasRenderingContext2D, r: Rect, d0: number, d1: number, side: number): CanvasGradient {
 const {x, y, w, h} = r;
 switch (side) {
  case 0: return g.createLinearGradient(0, y + d0, 0, y + d1);
  case 1: return g.createLinearGradient(x + w - d0, 0, x + w - d1, 0);
  case 2: return g.createLinearGradient(0, y + h - d0, 0, y + h - d1);
  default: return g.createLinearGradient(x + d0, 0, x + d1, 0);
 }
}
/** Fills with a material's texture, its grain running along the side. */
function fillMaterial(g: CanvasRenderingContext2D, m: Material, side: number, unit: number, px: number, salt: number) {
 const tex = textureOf(m);
 if (!tex) {g.fillStyle = m.color; g.fill(); return;}
 const pat = g.createPattern(tex, 'repeat');
 if (!pat) {g.fillStyle = m.color; g.fill(); return;}
 const sc = unit / 640;
 let mx = new DOMMatrix().translate(salt * 97 % 512, salt * 31 % 128);
 if (side === 1 || side === 3) mx = new DOMMatrix().rotate(90).translate(salt * 53 % 512, salt * 17 % 128);
 pat.setTransform(mx.scale(sc));
 g.fillStyle = pat; g.fill();
}

/** Shades one band of a moulding on one side: darker and lighter washes and the highlight. */
function shadeBand(g: CanvasRenderingContext2D, F: Rect, d0: number, d1: number, side: number, band: Band, m: Material) {
 const [nx, ny] = SIDES[side];
 const a = band.a, b = band.b ?? band.a, steps = a === b ? 1 : 12;
 const dark = across(g, F, d0, d1, side), light = across(g, F, d0, d1, side), shine = across(g, F, d0, d1, side);
 const tint = m.finish === 'leaf' ? [255, 238, 196] : m.finish === 'metal' ? [255, 252, 246] : [255, 255, 255];
 const shin = m.finish === 'metal' || m.finish === 'leaf' ? 30 : 16;
 for (let i = 0; i <= steps; i++) {
  const u = steps === 1 ? (i ? 1 : 0) : i / steps, deg = a + (b - a) * u;
  const {shade, spec} = lightOf(nx, ny, deg, shin);
  dark.addColorStop(u, css([0, 0, 0], shade < 1 ? Math.min(.85, (1 - shade) * .95) : 0));
  light.addColorStop(u, css([255, 255, 255], shade > 1 ? Math.min(.5, (shade - 1) * .55) : 0));
  shine.addColorStop(u, css(tint, Math.min(.85, spec * m.gloss * .9)));
 }
 g.fillStyle = dark; g.fill();
 g.fillStyle = light; g.fill();
 if (m.gloss > 0) {g.fillStyle = shine; g.fill();}
}
/** A carved row of beads along a band, each lit from the upper left. */
function beads(g: CanvasRenderingContext2D, F: Rect, d0: number, d1: number, side: number, m: Material) {
 const r = (d1 - d0) / 2 * .92, mid = (d0 + d1) / 2;
 if (r < .6) return;
 const base = rgbOf(m.color);
 const horizontal = side === 0 || side === 2;
 const len = horizontal ? F.w - mid * 2 : F.h - mid * 2, n = Math.max(1, Math.floor(len / (r * 2.1)));
 const step = len / n;
 for (let i = 0; i < n; i++) {
  const along = mid + step * (i + .5);
  const cx = horizontal ? F.x + along : side === 1 ? F.x + F.w - mid : F.x + mid;
  const cy = horizontal ? (side === 0 ? F.y + mid : F.y + F.h - mid) : F.y + along;
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.beginPath(); g.arc(cx + r * .12, cy + r * .2, r, 0, TAU); g.fill();
  const grad = g.createRadialGradient(cx - r * .32, cy - r * .4, r * .05, cx, cy, r);
  grad.addColorStop(0, css(mix(base, 1.55))); grad.addColorStop(.35, css(mix(base, 1.05))); grad.addColorStop(1, css(mix(base, .5)));
  g.fillStyle = grad;
  g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
 }
}
function moulding(g: CanvasRenderingContext2D, F: Rect, fw: number, def: FrameDef, unit: number, px: number) {
 const total = def.profile.reduce((s, b) => s + b.w, 0) || 1;
 for (let side = 0; side < 4; side++) {
  let d = 0;
  for (const band of def.profile) {
   const d1 = d + band.w / total * fw, m = def.materials[band.m] ?? def.materials[0];
   g.save();
   // Each band overlaps the next by a hair so no wall shows through at the joins.
   path(g, strip(F, d, Math.min(fw, d1 + .35 / px), side)); g.clip();
   fillMaterial(g, m, side, unit, px, side + 1);
   shadeBand(g, F, d, d1 + .35 / px, side, band, m);
   if (band.beads) beads(g, F, d, d1, side, m);
   g.restore();
   d = d1;
  }
 }
 // Mitre joints, and the outer and inner edges.
 g.lineWidth = Math.max(.5 / px, unit * .0012);
 g.strokeStyle = 'rgba(0,0,0,.3)';
 const I = inset(F, fw);
 g.beginPath();
 g.moveTo(F.x, F.y); g.lineTo(I.x, I.y); g.moveTo(F.x + F.w, F.y); g.lineTo(I.x + I.w, I.y);
 g.moveTo(F.x + F.w, F.y + F.h); g.lineTo(I.x + I.w, I.y + I.h); g.moveTo(F.x, F.y + F.h); g.lineTo(I.x, I.y + I.h);
 g.stroke();
 g.strokeStyle = 'rgba(0,0,0,.35)';
 g.strokeRect(F.x + g.lineWidth / 2, F.y + g.lineWidth / 2, F.w - g.lineWidth, F.h - g.lineWidth);
 g.strokeStyle = 'rgba(0,0,0,.45)';
 g.strokeRect(I.x, I.y, I.w, I.h);
}
function speckle(g: CanvasRenderingContext2D, r: Rect, px: number, strength: number) {
 const pat = g.createPattern(grainTile(), 'repeat');
 if (!pat) return;
 pat.setTransform(new DOMMatrix().scale(1 / px));
 g.save(); g.globalAlpha = strength; g.fillStyle = pat; g.fillRect(r.x, r.y, r.w, r.h); g.restore();
}
/** A 45° bevel round an opening, cut through to a white core. */
function bevel(g: CanvasRenderingContext2D, P: Rect, bw: number, core = '#fbf9f3') {
 const O = inset(P, -bw);
 for (let side = 0; side < 4; side++) {
  g.save();
  path(g, strip(O, 0, bw, side)); g.clip();
  g.fillStyle = core; g.fill();
  shadeBand(g, O, 0, bw, side, {w: 1, a: -45, m: 0}, {color: core, finish: 'paint', gloss: 0});
  g.restore();
 }
}
function matBoard(g: CanvasRenderingContext2D, I: Rect, P: Rect, mat: Mat, unit: number, px: number) {
 g.fillStyle = mat.color; g.fillRect(I.x, I.y, I.w, I.h);
 speckle(g, I, px, luminance(mat.color) > .4 ? .55 : .35);
 const bw = Math.max(1.2 / px, unit * .0055);
 if (mat.inner && mat.reveal) {
  const R = inset(P, -mat.reveal * unit);
  g.fillStyle = mat.inner; g.fillRect(R.x, R.y, R.w, R.h);
  bevel(g, R, bw);
  g.fillStyle = mat.inner; g.fillRect(R.x, R.y, R.w, R.h);
  speckle(g, R, px, .5);
 }
 bevel(g, P, bw);
}
/** Shadows the moulding casts on what lies inside it, mostly from the top. */
function innerShadow(g: CanvasRenderingContext2D, I: Rect, size: number, strength = 1) {
 const sides: [number, number][] = [[0, .34], [3, .2], [1, .06], [2, .04]];
 for (const [side, a] of sides) {
  const gr = across(g, I, 0, size * (side === 0 ? 1 : .6), side);
  gr.addColorStop(0, `rgba(0,0,0,${a * strength})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(I.x, I.y, I.w, I.h);
 }
}
/** A faint reflection across the glass. */
function glass(g: CanvasRenderingContext2D, I: Rect) {
 const gr = g.createLinearGradient(I.x, I.y, I.x + I.w, I.y + I.h);
 gr.addColorStop(0, 'rgba(255,255,255,.075)'); gr.addColorStop(.32, 'rgba(255,255,255,0)');
 gr.addColorStop(.56, 'rgba(255,255,255,0)'); gr.addColorStop(.6, 'rgba(255,255,255,.04)'); gr.addColorStop(.7, 'rgba(255,255,255,0)');
 g.fillStyle = gr; g.fillRect(I.x, I.y, I.w, I.h);
}
function picture(g: CanvasRenderingContext2D, img: Source | undefined, P: Rect) {
 if (img) g.drawImage(img, P.x, P.y, P.w, P.h);
 else {g.fillStyle = '#cdc8c0'; g.fillRect(P.x, P.y, P.w, P.h);}
}
function clipsAndGlass(g: CanvasRenderingContext2D, F: Rect, unit: number, px: number) {
 glass(g, F);
 const lw = Math.max(1 / px, unit * .0015);
 g.lineWidth = lw;
 g.strokeStyle = 'rgba(140,175,160,.35)'; g.strokeRect(F.x + lw / 2, F.y + lw / 2, F.w - lw, F.h - lw);
 g.strokeStyle = 'rgba(255,255,255,.7)';
 g.beginPath(); g.moveTo(F.x + lw, F.y + F.h - lw); g.lineTo(F.x + lw, F.y + lw); g.lineTo(F.x + F.w - lw, F.y + lw); g.stroke();
 const cw = unit * .05, ch = unit * .03;
 for (const [fx, top] of [[.2, true], [.8, true], [.2, false], [.8, false]] as const) {
  const x = F.x + F.w * fx - cw / 2, y = top ? F.y - ch * .45 : F.y + F.h - ch * .55;
  g.save();
  g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = unit * .006 * px; g.shadowOffsetY = unit * .003 * px;
  const gr = g.createLinearGradient(0, y, 0, y + ch);
  gr.addColorStop(0, '#f4f5f6'); gr.addColorStop(.45, '#a3a6a9'); gr.addColorStop(1, '#d9dbdd');
  g.fillStyle = gr; g.fillRect(x, y, cw, ch);
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = lw; g.strokeRect(x, y, cw, ch);
 }
}

export interface FramedPrint { canvas: Canvas; pad: number; ow: number; oh: number }
/** Draws a framed print of a w × h picture, with its shadow on the wall, at px canvas pixels per
 *  wall unit. The result is placed with its outer frame at (x - e - pad, y - e - pad). */
export function renderPrint(img: Source | undefined, w: number, h: number, def: FrameDef, mat: Mat | undefined, unit: number, k: number, px: number): FramedPrint {
 const {fw, mw, dw, e} = frameParts(def, mat, unit, k);
 const ow = w + e * 2, oh = h + e * 2, depth = def.depth * unit;
 const blur = unit * .022 + depth * .5, offY = unit * .007 + depth * .34, offX = depth * .06;
 const pad = Math.max(blur * 1.5 + offY, unit * .1) + 2 / px;
 const c = canvas((ow + pad * 2) * px, (oh + pad * 2) * px), g = c.getContext('2d')!;
 g.scale(px, px); g.translate(pad, pad);
 g.imageSmoothingQuality = 'high';
 const F: Rect = {x: 0, y: 0, w: ow, h: oh};
 // The print's shadow on the wall: a broad soft one and a tight one where it meets the wall.
 const body = def.kind === 'clip' ? mat?.color ?? '#fff' : def.materials[0].color;
 g.save();
 g.fillStyle = body;
 g.shadowColor = 'rgba(0,0,0,.13)'; g.shadowBlur = unit * .07 * px; g.shadowOffsetX = 0; g.shadowOffsetY = unit * .03 * px;
 g.fillRect(F.x, F.y, F.w, F.h);
 g.shadowColor = 'rgba(0,0,0,.34)'; g.shadowBlur = blur * px; g.shadowOffsetX = offX * px; g.shadowOffsetY = offY * px;
 g.fillRect(F.x, F.y, F.w, F.h);
 g.shadowColor = 'rgba(0,0,0,.3)'; g.shadowBlur = unit * .005 * px; g.shadowOffsetX = 0; g.shadowOffsetY = unit * .002 * px;
 g.fillRect(F.x, F.y, F.w, F.h);
 g.restore();
 const P: Rect = {x: e, y: e, w, h};
 if (def.kind === 'clip') {
  g.fillStyle = body; g.fillRect(F.x, F.y, F.w, F.h);
  speckle(g, F, px, .5);
  picture(g, img, P);
  clipsAndGlass(g, F, unit, px);
  falloff(g, F);
  return {canvas: c, pad, ow, oh};
 }
 moulding(g, F, fw, def, unit, px);
 const I = inset(F, fw);
 g.save();
 g.beginPath(); g.rect(I.x, I.y, I.w, I.h); g.clip();
 if (def.kind === 'float') {
  // The canvas floats in the frame over a dark gap.
  const gap = g.createLinearGradient(0, I.y, 0, I.y + I.h);
  gap.addColorStop(0, '#0b0908'); gap.addColorStop(1, mat?.color ?? '#1a1612');
  g.fillStyle = gap; g.fillRect(I.x, I.y, I.w, I.h);
  g.save();
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = unit * .012 * px; g.shadowOffsetX = unit * .003 * px; g.shadowOffsetY = unit * .006 * px;
  g.fillStyle = '#ddd'; g.fillRect(P.x, P.y, P.w, P.h);
  g.restore();
  picture(g, img, P);
  const weave = g.createPattern(linenTile({color: '#808080', finish: 'linen', gloss: 0}), 'repeat');
  if (weave) {weave.setTransform(new DOMMatrix().scale(1 / px)); g.save(); g.globalAlpha = .12; g.globalCompositeOperation = 'overlay'; g.fillStyle = weave; g.fillRect(P.x, P.y, P.w, P.h); g.restore();}
  g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(P.x, P.y, P.w, Math.max(1 / px, unit * .0018));
  innerShadow(g, I, unit * .02, .8);
 } else {
  if (def.kind === 'box') {
   // The inside walls of a deep box, lit from above.
   for (let side = 0; side < 4; side++) {
    g.save();
    path(g, strip(I, 0, dw, side)); g.clip();
    g.fillStyle = def.materials[0].color; g.fill();
    shadeBand(g, I, 0, dw, side, {w: 1, a: -84, m: 0}, def.materials[0]);
    g.restore();
   }
  }
  const J = inset(I, dw);
  if (mat) matBoard(g, J, P, mat, unit, px);
  if (def.kind === 'box') {
   // The print floats on the mat, a little in front of it.
   g.save();
   g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = unit * .014 * px; g.shadowOffsetX = unit * .003 * px; g.shadowOffsetY = unit * .008 * px;
   g.fillStyle = '#fff'; g.fillRect(P.x, P.y, P.w, P.h);
   g.restore();
  }
  picture(g, img, P);
  if (mw) innerShadow(g, J, unit * (.01 + def.depth * .12), def.kind === 'box' ? 1.3 : 1);
  innerShadow(g, I, unit * (.008 + def.depth * .1), def.kind === 'box' ? 1.4 : 1);
  glass(g, I);
 }
 g.restore();
 falloff(g, F);
 return {canvas: c, pad, ow, oh};
}
/** The light from above falls off down the print. */
function falloff(g: CanvasRenderingContext2D, F: Rect) {
 const gr = g.createLinearGradient(F.x, F.y, F.x + F.w * .25, F.y + F.h);
 gr.addColorStop(0, 'rgba(255,255,255,.05)'); gr.addColorStop(.45, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,.09)');
 g.fillStyle = gr; g.fillRect(F.x, F.y, F.w, F.h);
}

/** A small picture of a frame on the wall, for choosing frames. The picture inside is drawn here
 *  (a sky and hills), never a photo. */
const swatches = new Map<string, string>();
export function frameSwatch(def: FrameDef, mode: 'auto' | 'on' | 'off', wall: string, cssW = 112, cssH = 88): string {
 const key = `${def.id}|${mode}|${wall}|${cssW}x${cssH}`;
 const hit = swatches.get(key);
 if (hit) return hit;
 const px = 2, unit = 84, c = canvas(cssW * px, cssH * px), g = c.getContext('2d')!;
 g.scale(px, px);
 g.fillStyle = wall; g.fillRect(0, 0, cssW, cssH);
 const pat = g.createPattern(plasterTile(wall), 'repeat');
 if (pat) {pat.setTransform(new DOMMatrix().scale(1 / px)); g.fillStyle = pat; g.fillRect(0, 0, cssW, cssH);}
 const pic = canvas(240, 180), p = pic.getContext('2d')!;
 const sky = p.createLinearGradient(0, 0, 0, 180);
 sky.addColorStop(0, '#9fb9cf'); sky.addColorStop(1, '#ece3d2');
 p.fillStyle = sky; p.fillRect(0, 0, 240, 180);
 p.fillStyle = '#f6e7c4'; p.beginPath(); p.arc(170, 62, 18, 0, TAU); p.fill();
 p.fillStyle = '#7f9a7b'; p.beginPath(); p.moveTo(0, 130); p.quadraticCurveTo(70, 88, 140, 122); p.quadraticCurveTo(190, 140, 240, 112); p.lineTo(240, 180); p.lineTo(0, 180); p.fill();
 p.fillStyle = '#5d7860'; p.beginPath(); p.moveTo(0, 158); p.quadraticCurveTo(110, 128, 240, 160); p.lineTo(240, 180); p.lineTo(0, 180); p.fill();
 const mat = matOf(def, mode), w = unit * .6, h = unit * .45;
 const {e} = frameParts(def, mat, unit, 1);
 const scale = Math.min(1, (cssW - 10) / (w + e * 2), (cssH - 10) / (h + e * 2));
 const print = renderPrint(pic, w, h, def, mat, unit, 1, px * scale);
 g.save();
 g.translate(cssW / 2, cssH / 2); g.scale(scale, scale);
 g.drawImage(print.canvas, -print.ow / 2 - print.pad, -print.oh / 2 - print.pad, print.ow + print.pad * 2, print.oh + print.pad * 2);
 g.restore();
 const url = c.toDataURL('image/png');
 swatches.set(key, url);
 if (swatches.size > 80) swatches.delete(swatches.keys().next().value!);
 print.canvas.width = print.canvas.height = 0;
 return url;
}
