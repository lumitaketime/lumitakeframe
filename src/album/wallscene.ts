// The room round a photo wall, as a camera standing back from it sees it: painted plaster, a
// gallery or museum floor in perspective, a museum's panelling below a chair rail, sideboards with
// their tops seen from above and things standing on them, the sides of frames standing out from
// the wall, reflections in picture glass, exhibition label cards, and the light: soft pools on the
// wall or exhibition spotlights that leave the rest of the room dim. The camera looks straight at
// the wall, so the wall itself is drawn flat; what stands out from it is the wall's drawing scaled
// about the vanishing point, and slides a little faster than the wall as the camera moves.
// Everything is drawn; parts that do not change are made once and kept.
import type {PhotoWall} from './model.ts';
import {grainTexture, hashOf, luminance, plasterTile, prng, rgbOf, woodTexture} from './frames.ts';
import {depthScale, type Board, type Geo, type Thing} from './walllayout.ts';

type Ctx = CanvasRenderingContext2D;
type Canvas = HTMLCanvasElement;
const css = (c: number[], a = 1) => `rgba(${c.map(x => Math.round(Math.max(0, Math.min(255, x)))).join(',')},${a})`;
const lit = (c: number[], k: number) => c.map(x => k >= 1 ? x + (255 - x) * (k - 1) : x * k);
const shade = (hex: string, k: number) => css(lit(rgbOf(hex), k));
function canvas(w: number, h: number): Canvas {
 const c = document.createElement('canvas');
 c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
 return c;
}
/** Kept drawings, the oldest dropped first. */
class Kept {
 private map = new Map<string, Canvas>();
 private max: number;
 constructor(max: number) {this.max = max;}
 get(key: string, make: () => Canvas): Canvas {
  const hit = this.map.get(key);
  if (hit) {this.map.delete(key); this.map.set(key, hit); return hit;}
  const c = make();
  this.map.set(key, c);
  while (this.map.size > this.max) {const [k, old] = this.map.entries().next().value!; this.map.delete(k); old.width = old.height = 0;}
  return c;
 }
}

// The camera.
/** Where the camera looks from: the vanishing point on the screen and its distance from the wall. */
export interface Camera { vx: number; vy: number; dist: number }
export const cameraOf = (W: number, geo: Geo): Camera => ({vx: W / 2, vy: geo.vp, dist: geo.dist});
const proj = (cam: Camera, x: number, y: number, s: number): [number, number] => [cam.vx + (x - cam.vx) * s, cam.vy + (y - cam.vy) * s];
/** Draws what stands z out from the wall: the wall's drawing, scaled about the vanishing point. */
export function atDepth(ctx: Ctx, cam: Camera, z: number, draw: () => void) {
 if (z <= 0) {draw(); return;}
 const s = depthScale(cam, z);
 ctx.save(); ctx.translate(cam.vx, cam.vy); ctx.scale(s, s); ctx.translate(-cam.vx, -cam.vy);
 draw();
 ctx.restore();
}
/** The outer sides of a frame between z0 and z1 out from the wall, where the camera sees them
 *  past its face: the top of a frame below eye level, the underside of one above it, and the side
 *  facing the middle of the screen. The light comes from above and a little to the left. */
export function frameSides(ctx: Ctx, cam: Camera, x: number, y: number, w: number, h: number, z0: number, z1: number, color: string, alpha = 1) {
 if (z1 <= z0 || alpha <= 0) return;
 const s0 = depthScale(cam, z0), s1 = depthScale(cam, z1), X = x + w, Y = y + h;
 const corners = (s: number) => [proj(cam, x, y, s), proj(cam, X, y, s), proj(cam, X, Y, s), proj(cam, x, Y, s)];
 const b = corners(s0), f = corners(s1), base = rgbOf(color);
 const face = (i: number, j: number, k: number) => {
  ctx.beginPath(); ctx.moveTo(b[i][0], b[i][1]); ctx.lineTo(b[j][0], b[j][1]); ctx.lineTo(f[j][0], f[j][1]); ctx.lineTo(f[i][0], f[i][1]); ctx.closePath();
  ctx.fillStyle = css(lit(base, k)); ctx.fill();
 };
 ctx.save(); ctx.globalAlpha = alpha;
 if (b[0][1] > cam.vy) face(0, 1, 1.1);
 if (b[3][1] < cam.vy) face(3, 2, .42);
 if (b[0][0] > cam.vx) face(0, 3, .78);
 if (b[1][0] < cam.vx) face(1, 2, .55);
 ctx.restore();
}

// Glass and lens.
let glare: Canvas | undefined;
/** Reflections in picture glass of the bright room behind the camera: soft bands fixed to the
 *  screen, so a print carries its glass through them as it passes. Made small and kept. */
function glareLayer(W: number, H: number): Canvas {
 const S = 4, w = Math.ceil(W / S), h = Math.ceil(H / S);
 if (glare && glare.width === w && glare.height === h) return glare;
 glare ??= canvas(w, h);
 glare.width = w; glare.height = h;
 const g = glare.getContext('2d')!, L = Math.hypot(W, H);
 g.scale(1 / S, 1 / S);
 const band = (cx: number, width: number, a: number) => {
  g.save(); g.translate(cx, H / 2); g.rotate(-.45);
  const gr = g.createLinearGradient(-width / 2, 0, width / 2, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.3, `rgba(255,255,255,${a})`); gr.addColorStop(.7, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(-width / 2, -L, width, L * 2);
  g.restore();
 };
 band(W * .2, W * .24, .55); band(W * .37, W * .04, .9); band(W * .8, W * .14, .4);
 // Brighter towards the top, where the room's lights are.
 const fall = g.createLinearGradient(0, 0, 0, H);
 fall.addColorStop(0, 'rgba(0,0,0,0)'); fall.addColorStop(1, 'rgba(0,0,0,.5)');
 g.globalCompositeOperation = 'destination-out'; g.fillStyle = fall; g.fillRect(0, 0, W, H);
 return glare;
}
/** The room's reflection in the glass over a print: clipped to the glass, which may be drawn
 *  standing out from the wall; base is the canvas's own transform. */
export function glassGlare(ctx: Ctx, base: DOMMatrix, W: number, H: number, x: number, y: number, w: number, h: number, strength: number) {
 if (strength <= 0 || w <= 0 || h <= 0) return;
 ctx.save();
 ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
 ctx.setTransform(base);
 ctx.globalAlpha = strength;
 ctx.drawImage(glareLayer(W, H), 0, 0, W, H);
 ctx.restore();
}
/** What a camera adds: corners a shade darker, and a fine grain that changes from frame to frame. */
export function lensFinish(ctx: Ctx, W: number, H: number, px: number, t: number) {
 const v = ctx.createRadialGradient(W / 2, H * .47, Math.min(W, H) * .42, W / 2, H * .47, Math.hypot(W, H) * .6);
 v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.2)');
 ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
 const pat = ctx.createPattern(grainTexture(), 'repeat');
 if (!pat) return;
 const n = Math.floor(t * 30);
 pat.setTransform(new DOMMatrix().translate((n * 37 % 128) / px, (n * 71 % 128) / px).scale(1 / px));
 ctx.save(); ctx.globalAlpha = .45; ctx.fillStyle = pat; ctx.fillRect(0, 0, W, H); ctx.restore();
}

// The wall.
const walls = new Kept(3);
/** Painted plaster, lit a little more at the top and falling off to the corners. */
export function wallLayer(W: number, H: number, color: string, px: number): Canvas {
 return walls.get(`${color}|${W}x${H}|${px}`, () => {
  const c = canvas(W * px, H * px), g = c.getContext('2d')!;
  g.scale(px, px);
  g.fillStyle = color; g.fillRect(0, 0, W, H);
  const pat = g.createPattern(plasterTile(color), 'repeat');
  if (pat) {pat.setTransform(new DOMMatrix().scale(1 / px)); g.fillStyle = pat; g.fillRect(0, 0, W, H);}
  const top = g.createLinearGradient(0, 0, 0, H);
  top.addColorStop(0, 'rgba(255,255,255,.07)'); top.addColorStop(.42, 'rgba(255,255,255,0)'); top.addColorStop(1, 'rgba(0,0,0,.13)');
  g.fillStyle = top; g.fillRect(0, 0, W, H);
  const v = g.createRadialGradient(W / 2, H * .45, Math.min(W, H) * .35, W / 2, H * .45, Math.hypot(W, H) * .6);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.16)');
  g.fillStyle = v; g.fillRect(0, 0, W, H);
  return c;
 });
}

/** A museum's panelling below the chair rail, with raised panels that move with the wall. */
function panelling(ctx: Ctx, W: number, H: number, geo: Geo, color: string, offset: number) {
 const rail = geo.rail!, foot = geo.floor! - H * .032, rh = H * .014;
 const base = rgbOf(color), panel = base.map(c => c * .86);
 ctx.fillStyle = css(panel); ctx.fillRect(0, rail, W, foot - rail);
 const period = H * .5, inset = H * .045, top = rail + rh + inset * .8, bottom = foot - inset * .8, bev = H * .008;
 const first = Math.floor((offset - period) / period);
 for (let n = first; n * period - offset < W + period; n++) {
  const x = n * period - offset + inset, w = period - inset * 2;
  // The raised field, then its bevels: lit at the top and left, in shade at the bottom and right.
  ctx.fillStyle = css(panel.map(c => c * 1.03)); ctx.fillRect(x, top, w, bottom - top);
  const edge = (pts: number[], k: number) => {ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); ctx.fillStyle = css(panel.map(c => c * k)); ctx.fill();};
  edge([x, top, x + w, top, x + w - bev, top + bev, x + bev, top + bev], 1.16);
  edge([x, top, x + bev, top + bev, x + bev, bottom - bev, x, bottom], 1.08);
  edge([x + w, top, x + w, bottom, x + w - bev, bottom - bev, x + w - bev, top + bev], .8);
  edge([x, bottom, x + bev, bottom - bev, x + w - bev, bottom - bev, x + w, bottom], .7);
 }
 // The chair rail: a rounded moulding that throws a shadow on the panelling below it.
 const g = ctx.createLinearGradient(0, rail, 0, rail + rh);
 g.addColorStop(0, css(base.map(c => c * 1.12))); g.addColorStop(.35, css(base.map(c => c * 1.02))); g.addColorStop(1, css(base.map(c => c * .62)));
 ctx.fillStyle = g; ctx.fillRect(0, rail, W, rh);
 const sh = ctx.createLinearGradient(0, rail + rh, 0, rail + rh + H * .02);
 sh.addColorStop(0, 'rgba(0,0,0,.28)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
 ctx.fillStyle = sh; ctx.fillRect(0, rail + rh, W, H * .02);
 const above = ctx.createLinearGradient(0, rail - H * .006, 0, rail);
 above.addColorStop(0, 'rgba(0,0,0,0)'); above.addColorStop(1, 'rgba(0,0,0,.12)');
 ctx.fillStyle = above; ctx.fillRect(0, rail - H * .006, W, H * .006);
}

/** The floor in perspective: boards running from the foot of the wall towards the camera, their
 *  seams meeting at the vanishing point; boards of different lengths, each a little different in
 *  tone, with grain along them; a sheen from the room's light near the wall, and the skirting. */
function floor(ctx: Ctx, W: number, H: number, geo: Geo, offset: number) {
 const F = geo.floor!, museum = geo.scene === 'museum', vy = geo.vp, cx = W / 2, D = geo.dist;
 const wood = museum ? [72, 50, 36] : [192, 165, 128];
 const r = (H - vy) / (F - vy), p = H * (museum ? .05 : .062);
 // Depth z (pixels at the wall) to the screen: its scale, and where the floor is at that depth.
 const sOf = (z: number) => D / (D - z), yOf = (s: number) => vy + (F - vy) * s, xAt = (x: number, s: number) => cx + (x - cx) * s;
 const zMax = D * (1 - 1 / r), len = geo.metre * 1.4;
 ctx.fillStyle = css(wood); ctx.fillRect(0, F, W, H - F);
 const first = Math.floor((offset + cx - cx / r - p) / p), last = Math.ceil((offset + cx + (W - cx) / r + p) / p);
 const hair = Math.max(.6, H * .0011);
 for (let n = first; n <= last; n++) {
  const x0 = n * p - offset, x1 = x0 + p, rnd = prng(hashOf('board' + n));
  for (let z = -rnd() * len; z < zMax; z += len * (.6 + rnd() * .7)) {
   const za = Math.max(0, z), zb = Math.min(zMax + 1, z + len * (.6 + rnd() * .7));
   if (zb <= za) continue;
   const sa = sOf(za), sb = sOf(zb), ya = yOf(sa), yb = yOf(sb), k = .86 + rnd() * .26;
   ctx.beginPath(); ctx.moveTo(xAt(x0, sa), ya); ctx.lineTo(xAt(x1, sa), ya); ctx.lineTo(xAt(x1, sb), yb); ctx.lineTo(xAt(x0, sb), yb); ctx.closePath();
   ctx.fillStyle = css(wood.map(c => c * k)); ctx.fill();
   // Grain along the board.
   ctx.lineWidth = hair;
   for (let j = 0; j < 4; j++) {
    const gx = x0 + p * (.1 + rnd() * .8), a = .04 + rnd() * .07;
    ctx.strokeStyle = rnd() > .5 ? `rgba(0,0,0,${a})` : `rgba(255,240,220,${a * .7})`;
    ctx.beginPath(); ctx.moveTo(xAt(gx, sa), ya); ctx.lineTo(xAt(gx + (rnd() - .5) * p * .2, sb), yb); ctx.stroke();
   }
   if (za > 0) {ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.moveTo(xAt(x0, sa), ya); ctx.lineTo(xAt(x1, sa), ya); ctx.stroke();}
  }
  ctx.strokeStyle = 'rgba(0,0,0,.26)'; ctx.lineWidth = hair;
  ctx.beginPath(); ctx.moveTo(x0, F); ctx.lineTo(xAt(x0, r), H); ctx.stroke();
 }
 const grain = ctx.createPattern(grainTexture(), 'repeat');
 if (grain) {ctx.save(); ctx.globalAlpha = .5; ctx.fillStyle = grain; ctx.fillRect(0, F, W, H - F); ctx.restore();}
 // The finish reflects the lit wall near the foot of the wall; the floor darkens towards the camera.
 const fall = ctx.createLinearGradient(0, F, 0, H);
 fall.addColorStop(0, museum ? 'rgba(255,236,214,.12)' : 'rgba(255,252,246,.24)'); fall.addColorStop(.3, 'rgba(255,255,255,0)'); fall.addColorStop(1, museum ? 'rgba(0,0,0,.4)' : 'rgba(0,0,0,.22)');
 ctx.fillStyle = fall; ctx.fillRect(0, F, W, H - F);
 const sk = H * (museum ? .032 : .02), skin = museum ? [40, 30, 24] : [240, 238, 232];
 const g = ctx.createLinearGradient(0, F - sk, 0, F);
 g.addColorStop(0, css(skin.map(c => Math.min(255, c * 1.1)))); g.addColorStop(.1, css(skin)); g.addColorStop(1, css(skin.map(c => c * .88)));
 ctx.fillStyle = g; ctx.fillRect(0, F - sk, W, sk);
 const onWall = ctx.createLinearGradient(0, F - sk - H * .01, 0, F - sk);
 onWall.addColorStop(0, 'rgba(0,0,0,0)'); onWall.addColorStop(1, 'rgba(0,0,0,.1)');
 ctx.fillStyle = onWall; ctx.fillRect(0, F - sk - H * .01, W, H * .01);
 const ao = ctx.createLinearGradient(0, F, 0, F + H * .014);
 ao.addColorStop(0, 'rgba(0,0,0,.34)'); ao.addColorStop(1, 'rgba(0,0,0,0)');
 ctx.fillStyle = ao; ctx.fillRect(0, F, W, H * .014);
}

/** The room behind the prints for a scene, slid to offset. */
export function drawRoom(ctx: Ctx, W: number, H: number, geo: Geo, pw: PhotoWall, px: number, offset: number) {
 ctx.drawImage(wallLayer(W, H, pw.color, px), 0, 0, W, H);
 if (geo.rail) panelling(ctx, W, H, geo, pw.color, offset);
 if (geo.floor) floor(ctx, W, H, geo, offset);
}

/** A rectangle blurred by r, for soft shade: drawn with the canvas's own shadow, far off to the
 *  side, so only the blurred shadow lands. */
function softRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color: string) {
 const m = ctx.getTransform(), far = 1e5;
 ctx.save();
 ctx.shadowColor = color; ctx.shadowBlur = r * Math.hypot(m.a, m.b); ctx.shadowOffsetX = far * m.a; ctx.shadowOffsetY = far * m.b;
 ctx.fillStyle = '#000'; ctx.fillRect(x - far, y, w, h);
 ctx.restore();
}

// Sideboards.
const FINISH = {walnut: ['#5b3b27', 'walnut'], oak: ['#b9915f', 'oak'], white: ['#ecebe6', ''], black: ['#222224', '']} as const;
type Finish = keyof typeof FINISH;
const boards = new Kept(8);
function woodFill(g: Ctx, finish: Finish, k: number, scale: number, seed: number, x: number, y: number, w: number, h: number, squash = 1) {
 const [color, grain] = FINISH[finish];
 g.fillStyle = shade(color, 1); g.fillRect(x, y, w, h);
 if (grain) {
  const pat = g.createPattern(woodTexture(color, grain), 'repeat');
  if (pat) {pat.setTransform(new DOMMatrix().translate(x - seed % 512, y).scale(scale / 900, scale / 900 * squash)); g.save(); g.globalAlpha = .9; g.fillStyle = pat; g.fillRect(x, y, w, h); g.restore();}
 } else {
  const pat = g.createPattern(grainTexture(), 'repeat');
  if (pat) {g.save(); g.globalAlpha = .6; g.fillStyle = pat; g.fillRect(x, y, w, h); g.restore();}
 }
 if (k !== 1) {g.fillStyle = k > 1 ? `rgba(255,255,255,${Math.min(.6, (k - 1) * .8)})` : `rgba(0,0,0,${Math.min(.8, (1 - k) * .8)})`; g.fillRect(x, y, w, h);}
}
/** A sideboard's front, from under its top down past the bottom of the screen: a row of drawers
 *  with pulls, doors below, in shadow under the top. Drawn once and kept. */
function frontSprite(b: Board, H: number, finish: Finish, px: number): Canvas {
 const s = b.scale, w = b.w, height = H - b.back;
 return boards.get(`${w.toFixed(1)}|${b.back.toFixed(1)}|${s}|${H}|${finish}|${b.seed}|${px.toFixed(3)}`, () => {
  const out = canvas(w * px, height * px), g = out.getContext('2d')!;
  g.scale(px, px);
  woodFill(g, finish, .93, s, b.seed, 0, 0, w, height);
  const under = g.createLinearGradient(0, 0, 0, s * .03);
  under.addColorStop(0, 'rgba(0,0,0,.42)'); under.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = under; g.fillRect(0, 0, w, s * .03);
  const down = g.createLinearGradient(0, 0, 0, height);
  down.addColorStop(0, 'rgba(0,0,0,0)'); down.addColorStop(1, 'rgba(0,0,0,.32)');
  g.fillStyle = down; g.fillRect(0, 0, w, height);
  // Gaps round drawers and doors: dark, with the lit edge of the board below.
  const lw = Math.max(.8 / px, s * .0022);
  const seam = (ax: number, ay: number, bx: number, by: number) => {
   g.lineWidth = lw; g.strokeStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
   g.strokeStyle = 'rgba(255,255,255,.1)'; g.beginPath(); g.moveTo(ax + lw, ay + lw); g.lineTo(bx + lw, by + lw); g.stroke();
  };
  const top = s * .012, drawer = s * .066, doors = Math.max(2, Math.min(6, Math.round(w / (s * .27))));
  seam(s * .008, top + drawer, w - s * .008, top + drawer);
  for (let i = 1; i < doors; i++) {const x = w * i / doors; seam(x, top, x, height);}
  // Pulls: brass bars on wood, black on white, brushed steel on black; each throws a small shadow.
  const metal = finish === 'white' ? [40, 40, 42] : finish === 'black' ? [170, 172, 176] : [184, 150, 88];
  for (let i = 0; i < doors; i++) {
   const cx = w * (i + .5) / doors, cy = top + drawer / 2, pw = s * .06, ph = s * .0075;
   g.save();
   g.filter = `blur(${s * .003 * px}px)`; g.fillStyle = 'rgba(0,0,0,.45)';
   g.fillRect(cx - pw / 2 + s * .002, cy - ph / 2 + s * .004, pw, ph);
   g.restore();
   const m = g.createLinearGradient(0, cy - ph / 2, 0, cy + ph / 2);
   m.addColorStop(0, css(metal.map(c => Math.min(255, c * 1.45)))); m.addColorStop(.4, css(metal)); m.addColorStop(1, css(metal.map(c => c * .55)));
   g.fillStyle = m; g.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
   g.fillStyle = css(metal.map(c => c * .5)); g.fillRect(cx - pw / 2, cy - ph / 2, s * .0035, ph); g.fillRect(cx + pw / 2 - s * .0035, cy - ph / 2, s * .0035, ph);
  }
  return out;
 });
}
/** Sideboards against the wall, slid to offset, as the camera sees them: shade on the wall where
 *  the top meets it and beside the sideboard, away from the light; the top seen from above; the
 *  top's front edge; the front; and an end, where the camera sees past the front. */
export function drawBoards(ctx: Ctx, W: number, H: number, list: Board[], pw: PhotoWall, px: number, offset: number, cam: Camera) {
 const finish = pw.furniture ?? 'walnut', color = FINISH[finish][0], base = rgbOf(color);
 for (const b of list) {
  const x = b.x - offset, X = x + b.w, d = b.depth, s = b.scale, back = b.back;
  const slab = s * .018, over = s * .008, sd = depthScale(cam, d), sb = depthScale(cam, d - over);
  const [fx0, yf] = proj(cam, x, back, sd), [fx1] = proj(cam, X, back, sd);
  if (Math.max(X, fx1) < -s * .1 || Math.min(x, fx0) > W + s * .1) continue;
  // On the wall: soft shade where the top meets it, and down beside each end, more on the right,
  // away from the light. What falls behind the sideboard is covered by it.
  softRect(ctx, x, back - s * .004, b.w, s * .008, s * .022, 'rgba(0,0,0,.42)');
  softRect(ctx, X - s * .004, back, s * .008, H - back + s * .1, s * .03, 'rgba(0,0,0,.38)');
  softRect(ctx, x - s * .004, back, s * .008, H - back + s * .1, s * .03, 'rgba(0,0,0,.22)');
  // The ends: the top's end out to its front edge, and the body's end, set back under the top.
  const end = (bx: number, ex: number, k: number) => {
   const [fbx] = proj(cam, bx, back, sd), [fex] = proj(cam, ex, back, sb), y1 = back + slab;
   const [, ys] = proj(cam, bx, y1, sd), [, yb] = proj(cam, ex, y1, sb);
   ctx.save();
   ctx.beginPath();
   ctx.moveTo(bx, back); ctx.lineTo(fbx, yf); ctx.lineTo(fbx, ys); ctx.lineTo(bx, y1); ctx.closePath();
   ctx.moveTo(ex, y1); ctx.lineTo(fex, yb); ctx.lineTo(fex, H + 1); ctx.lineTo(ex, H + 1); ctx.closePath();
   ctx.clip();
   const x0 = Math.min(bx, ex, fbx, fex), w = Math.max(bx, ex, fbx, fex) - x0;
   woodFill(ctx, finish, k, s, b.seed + 3, x0, back, w, H - back);
   // Darker towards the floor, and where the end meets the wall.
   const down = ctx.createLinearGradient(0, back, 0, H);
   down.addColorStop(0, 'rgba(0,0,0,0)'); down.addColorStop(1, 'rgba(0,0,0,.3)');
   ctx.fillStyle = down; ctx.fillRect(x0, back, w, H - back);
   const wall = ctx.createLinearGradient(ex, 0, fex, 0);
   wall.addColorStop(0, 'rgba(0,0,0,.25)'); wall.addColorStop(.25, 'rgba(0,0,0,0)');
   ctx.fillStyle = wall; ctx.fillRect(x0, back, w, H - back);
   ctx.restore();
  };
  if (x > cam.vx) end(x, x + over, .72);
  if (X < cam.vx) end(X, X - over, .52);
  // The top, seen from above: shade against the wall, the lit wall reflected in its finish.
  ctx.save();
  ctx.beginPath(); ctx.moveTo(x, back); ctx.lineTo(X, back); ctx.lineTo(fx1, yf); ctx.lineTo(fx0, yf); ctx.closePath(); ctx.clip();
  woodFill(ctx, finish, 1.04, s, b.seed, Math.min(x, fx0), back, Math.max(X, fx1) - Math.min(x, fx0), yf - back, (yf - back) / d);
  const sheen = ctx.createLinearGradient(0, back, 0, yf);
  sheen.addColorStop(0, 'rgba(0,0,0,.32)'); sheen.addColorStop(.1, 'rgba(0,0,0,.06)'); sheen.addColorStop(.3, 'rgba(255,255,255,.1)'); sheen.addColorStop(.7, 'rgba(255,255,255,.03)'); sheen.addColorStop(1, 'rgba(0,0,0,.04)');
  ctx.fillStyle = sheen; ctx.fillRect(Math.min(x, fx0), back, Math.max(X, fx1) - Math.min(x, fx0), yf - back);
  ctx.restore();
  // The top's front edge, catching the light along its upper arris.
  atDepth(ctx, cam, d, () => {
   woodFill(ctx, finish, 1.08, s, b.seed + 7, x, back, b.w, slab);
   ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(x, back, b.w, Math.max(.6 / px, s * .0016));
   ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x, back + slab - Math.max(.6 / px, s * .0014), b.w, Math.max(.6 / px, s * .0014));
  });
  atDepth(ctx, cam, d - over, () => ctx.drawImage(frontSprite({...b, w: b.w - over * 2}, H, finish, px * sb), x + over, back + slab, b.w - over * 2, H - back));
 }
}

// Things on a sideboard.
const things = new Kept(24);
const VASE = ['#e9e5dc', '#cdbfa6', '#9aa58f', '#b77a5b', '#3c3b3a', '#d8d2c4', '#6f7f8a'];
const BOOK = ['#2e3e55', '#b08a3e', '#7b7f80', '#e7e0cf', '#3b4d3c', '#8a3b32', '#d9cdb4'];
/** How flat the camera sees a level circle on the sideboard: it looks down on it a little. */
const TILT = .2;
/** A turned shape's outline at height v (0 at the foot, 1 at the lip), as a share of its widest. */
const PROFILES: ((v: number) => number)[] = [
 v => v < .78 ? .62 + .38 * Math.sin(Math.min(1, v / .72) * Math.PI * .92) * (1 - Math.max(0, v - .5) * 1.4) : .3 + (v - .78) * .5,
 v => .78 + .12 * Math.sin(v * Math.PI) - v * .08,
 v => v < .82 ? .7 + .3 * Math.sin(v / .82 * Math.PI) : .52 + (v - .82) * .4,
];
function thingSprite(t: Thing, px: number): {c: Canvas; w: number; h: number} {
 const s = t.s, w = t.kind === 'books' ? s * 2.6 : t.kind === 'bowl' ? s * 2.4 : s * .8, h = t.kind === 'bowl' ? s * .45 : t.kind === 'books' ? s * .6 : s;
 const pad = s * .4;
 const c = things.get(`${t.kind}|${s.toFixed(1)}|${t.seed}|${px.toFixed(3)}`, () => {
  const out = canvas((w + pad * 2) * px, (h + pad * 2) * px), g = out.getContext('2d')!;
  g.scale(px, px); g.translate(pad, pad);
  const rnd = prng(t.seed || 1);
  // Its shadow on the sideboard's top, thrown a little to the right.
  g.save(); g.fillStyle = 'rgba(0,0,0,.32)'; g.filter = `blur(${s * .028 * px}px)`;
  g.beginPath(); g.ellipse(w / 2 + s * .05, h - s * .01, w * .5, w * .5 * TILT, 0, 0, Math.PI * 2); g.fill(); g.restore();
  if (t.kind === 'vase') {
   const col = rgbOf(VASE[Math.floor(rnd() * VASE.length)]), prof = PROFILES[Math.floor(rnd() * PROFILES.length)], glossy = rnd() > .45;
   const cx = w / 2, R = w * .48, foot = prof(0) * R, top = h * .03, lipR = prof(1) * R;
   // The outline: down one side, round the foot as the camera sees it, up the other.
   const y0 = h - foot * TILT, N = 28, at = (i: number) => {const v = i / N; return {r: prof(v) * R, y: y0 - v * (y0 - top)};};
   g.beginPath();
   for (let i = N; i >= 0; i--) {const p = at(i); if (i === N) g.moveTo(cx + p.r, p.y); else g.lineTo(cx + p.r, p.y);}
   g.ellipse(cx, y0, foot, foot * TILT, 0, 0, Math.PI);
   for (let i = 0; i <= N; i++) {const p = at(i); g.lineTo(cx - p.r, p.y);}
   g.ellipse(cx, top, lipR, lipR * TILT, 0, Math.PI, 0);
   g.closePath();
   g.save(); g.clip();
   // Round, lit from the upper left; a little darker near the foot.
   const gr = g.createLinearGradient(cx - R, 0, cx + R, 0);
   for (const [u, k] of [[0, .5], [.1, .78], [.27, 1.08], [.42, 1], [.66, .78], [.86, .58], [1, .48]] as const) gr.addColorStop(u, css(lit(col, k)));
   g.fillStyle = gr; g.fillRect(0, 0, w, h);
   const v = g.createLinearGradient(0, top, 0, h);
   v.addColorStop(0, 'rgba(255,255,255,.06)'); v.addColorStop(.75, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.28)');
   g.fillStyle = v; g.fillRect(0, 0, w, h);
   if (glossy) {
    const hx = cx - R * .42, sp = g.createLinearGradient(hx - R * .08, 0, hx + R * .08, 0);
    sp.addColorStop(0, 'rgba(255,255,255,0)'); sp.addColorStop(.5, 'rgba(255,255,255,.38)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sp; g.fillRect(hx - R * .08, top + h * .12, R * .16, h * .62);
   } else {
    const pat = g.createPattern(grainTexture(), 'repeat');
    if (pat) {pat.setTransform(new DOMMatrix().scale(1 / px)); g.globalAlpha = .9; g.fillStyle = pat; g.fillRect(0, 0, w, h); g.globalAlpha = 1;}
   }
   g.restore();
   // The opening, and the lip round it.
   g.beginPath(); g.ellipse(cx, top, lipR, lipR * TILT, 0, 0, Math.PI * 2);
   g.fillStyle = css(lit(col, .62)); g.fill();
   g.beginPath(); g.ellipse(cx, top + lipR * TILT * .15, lipR * .8, lipR * TILT * .75, 0, 0, Math.PI * 2);
   const inside = g.createLinearGradient(0, top - lipR * TILT, 0, top + lipR * TILT);
   inside.addColorStop(0, css(lit(col, .18))); inside.addColorStop(1, css(lit(col, .42)));
   g.fillStyle = inside; g.fill();
  } else if (t.kind === 'bowl') {
   const col = rgbOf(VASE[Math.floor(rnd() * VASE.length)]), cx = w / 2, R = w / 2, rim = R * TILT + h * .02;
   g.beginPath(); g.moveTo(cx - R, rim); g.bezierCurveTo(cx - R * .96, h * .82, cx - R * .5, h, cx, h); g.bezierCurveTo(cx + R * .5, h, cx + R * .96, h * .82, cx + R, rim); g.closePath();
   const gr = g.createLinearGradient(cx - R, 0, cx + R, 0);
   for (const [u, k] of [[0, .55], [.15, .85], [.3, 1.06], [.55, .9], [.85, .62], [1, .5]] as const) gr.addColorStop(u, css(lit(col, k)));
   g.fillStyle = gr; g.fill();
   g.beginPath(); g.ellipse(cx, rim, R, R * TILT, 0, 0, Math.PI * 2);
   g.fillStyle = css(lit(col, 1.1)); g.fill();
   g.beginPath(); g.ellipse(cx, rim + R * TILT * .08, R * .93, R * TILT * .86, 0, 0, Math.PI * 2);
   const inside = g.createLinearGradient(cx - R, 0, cx + R, 0);
   inside.addColorStop(0, css(lit(col, .55))); inside.addColorStop(.6, css(lit(col, .8))); inside.addColorStop(1, css(lit(col, 1.02)));
   g.fillStyle = inside; g.fill();
  } else {
   // Two or three books lying flat, spines out, the top one's cover seen from above.
   const n = 2 + Math.floor(rnd() * 2), books: {x: number; y: number; w: number; h: number; col: number[]}[] = [];
   let y = h;
   for (let i = 0; i < n; i++) {
    const bh = h / 3.4 * (.75 + rnd() * .4), bw = w * (.74 + rnd() * .24), bx = (w - bw) / 2 + (rnd() - .5) * w * .08;
    y -= bh;
    books.push({x: bx, y, w: bw, h: bh, col: rgbOf(BOOK[Math.floor(rnd() * BOOK.length)])});
   }
   for (const bk of books) {
    const gr = g.createLinearGradient(0, bk.y, 0, bk.y + bk.h);
    gr.addColorStop(0, css(lit(bk.col, .8))); gr.addColorStop(.18, css(lit(bk.col, 1.12))); gr.addColorStop(.55, css(bk.col)); gr.addColorStop(1, css(lit(bk.col, .62)));
    g.fillStyle = gr; g.fillRect(bk.x, bk.y, bk.w, bk.h);
    // Bands near the ends of the spine and a title.
    g.fillStyle = css(lit(bk.col, 1.4), .5);
    g.fillRect(bk.x + bk.w * .06, bk.y + bk.h * .2, bk.w * .012, bk.h * .6); g.fillRect(bk.x + bk.w * .93, bk.y + bk.h * .2, bk.w * .012, bk.h * .6);
    g.fillStyle = css(lit(bk.col, 1.5), .45); g.fillRect(bk.x + bk.w * .3, bk.y + bk.h * .4, bk.w * .28, bk.h * .2);
   }
   const tb = books[books.length - 1], ch = tb.h * 1.2;
   g.beginPath(); g.moveTo(tb.x, tb.y); g.lineTo(tb.x + tb.w, tb.y); g.lineTo(tb.x + tb.w - tb.w * .02, tb.y - ch); g.lineTo(tb.x + tb.w * .02, tb.y - ch); g.closePath();
   const cover = g.createLinearGradient(0, tb.y - ch, 0, tb.y);
   cover.addColorStop(0, css(lit(tb.col, .9))); cover.addColorStop(1, css(lit(tb.col, 1.22)));
   g.fillStyle = cover; g.fill();
   const pat = g.createPattern(grainTexture(), 'repeat');
   if (pat) {pat.setTransform(new DOMMatrix().scale(1 / px)); g.globalAlpha = .8; g.fillStyle = pat; g.fill(); g.globalAlpha = 1;}
  }
  return out;
 });
 return {c, w, h};
}
/** A thing on a sideboard, slid to offset, standing t.z out from the wall. */
export function drawThing(ctx: Ctx, cam: Camera, t: Thing, offset: number, px: number, W: number) {
 const x = t.x - offset, k = depthScale(cam, t.z), sx = cam.vx + (x - cam.vx) * k;
 if (sx > W + t.s * 3 || sx < -t.s * 3) return;
 atDepth(ctx, cam, t.z, () => {
  const {c, w, h} = thingSprite(t, px * k), pad = t.s * .4;
  ctx.drawImage(c, x - w / 2 - pad, t.y - h - pad + t.s * .01, w + pad * 2, h + pad * 2);
 });
}

// Labels.
const labels = new Kept(40);
export interface LabelText { title: string; lines: string[] }
/** An exhibition label: a small card on the wall with a title and a few lines; a line too long for
 *  the card wraps at its double spaces (focal length, aperture, shutter, ISO). Drawn once and kept. */
export function labelCard(text: LabelText, H: number, museum: boolean, px: number): {c: Canvas; w: number; h: number; pad: number} {
 const w = H * .17, padIn = H * .013, tf = H * .0155, bf = H * .0124, lh = 1.5, pad = H * .01;
 const sans = '-apple-system, "Helvetica Neue", "PingFang TC", Arial, sans-serif', serif = 'Georgia, "Noto Serif TC", "Songti TC", serif';
 const titleFont = museum ? `italic 400 ${tf * 1.05}px ${serif}` : `600 ${tf}px ${sans}`, bodyFont = `400 ${bf}px ${museum ? serif : sans}`;
 const c = labels.get(`${text.title}|${text.lines.join('|')}|${H}|${museum}|${px}`, () => {
  const m = canvas(1, 1).getContext('2d')!, max = w - padIn * 2;
  m.font = bodyFont;
  const lines = text.lines.flatMap(line => {
   if (m.measureText(line).width <= max) return [line];
   const out: string[] = [];
   for (const part of line.split('  ')) {
    const last = out.length ? out[out.length - 1] : '';
    if (last && m.measureText(`${last}  ${part}`).width <= max) out[out.length - 1] = `${last}  ${part}`; else out.push(part);
   }
   return out;
  });
  const h = padIn * 2 + (text.title ? tf * lh : 0) + lines.length * bf * lh - (text.title || lines.length ? (lh - 1) * bf * .5 : 0);
  const out = canvas((w + pad * 2) * px, (h + pad * 2) * px), g = out.getContext('2d')!;
  g.scale(px, px); g.translate(pad, pad);
  g.save();
  g.shadowColor = 'rgba(0,0,0,.22)'; g.shadowBlur = H * .004 * px; g.shadowOffsetY = H * .0015 * px;
  g.fillStyle = museum ? '#efe9dc' : '#fbfaf6'; g.fillRect(0, 0, w, h);
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,.06)'; g.lineWidth = 1 / px; g.strokeRect(.5 / px, .5 / px, w - 1 / px, h - 1 / px);
  const fit = (s: string) => {
   if (g.measureText(s).width <= max) return s;
   let t = s;
   while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
   return t + '…';
  };
  let y = padIn;
  g.textBaseline = 'top'; g.textAlign = 'left';
  if (text.title) {
   g.font = titleFont; g.fillStyle = '#26241f'; g.fillText(fit(text.title), padIn, y);
   y += tf * lh;
  }
  g.font = bodyFont; g.fillStyle = '#5d5a53';
  for (const line of lines) {g.fillText(fit(line), padIn, y); y += bf * lh;}
  return out;
 });
 return {c, w, h: c.height / px - pad * 2, pad};
}

// Light.
/** A pool of warm light from a ceiling spot above a print. */
export function spotlight(ctx: Ctx, cx: number, top: number, w: number, h: number, strength: number) {
 const R = Math.max(w, h) * .95, cy = top + h * .32;
 ctx.save();
 ctx.translate(cx, cy); ctx.scale(1, 1.18);
 const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
 g.addColorStop(0, `rgba(255,246,228,${strength})`); g.addColorStop(.55, `rgba(255,246,228,${strength * .42})`); g.addColorStop(1, 'rgba(255,246,228,0)');
 ctx.fillStyle = g; ctx.fillRect(-R, -R, R * 2, R * 2);
 ctx.restore();
}
export interface Pool { cx: number; top: number; w: number; h: number }
/** Soft lights are drawn small and scaled up. */
const LIGHT_SCALE = 8, MASK_SCALE = 4;
let lightLayer: Canvas | undefined, maskLayer: Canvas | undefined;
export function softLights(ctx: Ctx, W: number, H: number, pools: Pool[], strength: number, blend: GlobalCompositeOperation = 'source-over') {
 if (!pools.length) return;
 const lw = Math.ceil(W / LIGHT_SCALE), lh = Math.ceil(H / LIGHT_SCALE);
 lightLayer ??= document.createElement('canvas');
 if (lightLayer.width !== lw || lightLayer.height !== lh) {lightLayer.width = lw; lightLayer.height = lh;}
 const g = lightLayer.getContext('2d')!;
 g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, lw, lh);
 g.scale(1 / LIGHT_SCALE, 1 / LIGHT_SCALE);
 for (const s of pools) spotlight(g, s.cx, s.top, s.w, s.h, strength);
 ctx.save(); ctx.imageSmoothingQuality = 'low'; ctx.globalCompositeOperation = blend;
 ctx.drawImage(lightLayer, 0, 0, lw * LIGHT_SCALE, lh * LIGHT_SCALE);
 ctx.restore();
}
/** Exhibition lighting: the room falls into shade and each print (and its label) stands in a
 *  pool of light from a spot above. Drawn over everything, at a quarter size, as a mask. */
export function spotLights(ctx: Ctx, W: number, H: number, pools: Pool[], wall: string) {
 const lw = Math.ceil(W / MASK_SCALE), lh = Math.ceil(H / MASK_SCALE);
 maskLayer ??= document.createElement('canvas');
 if (maskLayer.width !== lw || maskLayer.height !== lh) {maskLayer.width = lw; maskLayer.height = lh;}
 const g = maskLayer.getContext('2d')!, dark = luminance(wall) > .3 ? .22 : .36;
 g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, lw, lh);
 g.globalCompositeOperation = 'source-over';
 const room = g.createLinearGradient(0, 0, 0, lh);
 room.addColorStop(0, `rgba(8,6,4,${dark + .1})`); room.addColorStop(.5, `rgba(8,6,4,${dark})`); room.addColorStop(1, `rgba(8,6,4,${dark + .06})`);
 g.fillStyle = room; g.fillRect(0, 0, lw, lh);
 g.scale(1 / MASK_SCALE, 1 / MASK_SCALE);
 g.globalCompositeOperation = 'destination-out';
 for (const p of pools) {
  const rx = p.w * .74 + H * .04, ry = p.h * .74 + H * .07, cy = p.top + p.h * .42;
  g.save(); g.translate(p.cx, cy); g.scale(rx / ry, 1);
  const gr = g.createRadialGradient(0, -ry * .1, 0, 0, 0, ry);
  gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(.45, 'rgba(0,0,0,.94)'); gr.addColorStop(.7, 'rgba(0,0,0,.6)'); gr.addColorStop(.88, 'rgba(0,0,0,.2)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(-ry, -ry, ry * 2, ry * 2);
  g.restore();
 }
 g.globalCompositeOperation = 'source-over';
 ctx.save(); ctx.imageSmoothingQuality = 'medium';
 ctx.drawImage(maskLayer, 0, 0, lw * MASK_SCALE, lh * MASK_SCALE);
 ctx.restore();
 // A warm tint where the spots fall, drawn small and blended in one pass.
 softLights(ctx, W, H, pools, .18, 'soft-light');
}
