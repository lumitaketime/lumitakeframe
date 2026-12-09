// The room round a photo wall: painted plaster, a gallery or museum floor seen in perspective, a
// museum's panelling below a chair rail, sideboards with things standing on them, exhibition label
// cards, and the light: soft pools on the wall or exhibition spotlights that leave the rest of the
// room dim. Everything is drawn; parts that do not change are made once and kept.
import type {PhotoWall} from './model.ts';
import {grainTexture, hashOf, luminance, plasterTile, prng, rgbOf, woodTexture} from './frames.ts';
import type {Board, Geo, Thing} from './walllayout.ts';

type Ctx = CanvasRenderingContext2D;
type Canvas = HTMLCanvasElement;
const css = (c: number[], a = 1) => `rgba(${c.map(x => Math.round(Math.max(0, Math.min(255, x)))).join(',')},${a})`;
const shade = (hex: string, k: number) => css(rgbOf(hex).map(x => k >= 1 ? x + (255 - x) * (k - 1) : x * k));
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

/** The floor in perspective: planks running towards the viewer from the foot of the wall, their
 *  seams meeting at eye level; the skirting board along the wall. */
function floor(ctx: Ctx, W: number, H: number, geo: Geo, offset: number) {
 const F = geo.floor!, museum = geo.scene === 'museum';
 const wood = museum ? [74, 52, 37] : [196, 170, 134];
 const horizon = geo.eye, cx = W / 2, r = (H - horizon) / (F - horizon), p = H * (museum ? .062 : .075);
 const atBottom = (x: number) => cx + (x - cx) * r;
 ctx.fillStyle = css(wood); ctx.fillRect(0, F, W, H - F);
 const first = Math.floor((offset + cx - (cx / r) - p) / p), last = Math.ceil((offset + cx + (W - cx) / r + p) / p);
 ctx.lineWidth = Math.max(.6, H * .0012);
 for (let n = first; n <= last; n++) {
  const x0 = n * p - offset, x1 = x0 + p, rnd = prng(hashOf('plank' + n));
  const k = .9 + rnd() * .2;
  ctx.beginPath(); ctx.moveTo(x0, F); ctx.lineTo(x1, F); ctx.lineTo(atBottom(x1), H); ctx.lineTo(atBottom(x0), H); ctx.closePath();
  ctx.fillStyle = css(wood.map(c => c * k)); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.moveTo(x0, F); ctx.lineTo(atBottom(x0), H); ctx.stroke();
  // Where one board ends and the next begins.
  for (let j = 0; j < 2; j++) {
   const d = rnd(), y = F + (H - F) * d * d, t = (y - F) / (H - F), a = x0 + (atBottom(x0) - x0) * t, b = x1 + (atBottom(x1) - x1) * t;
   ctx.strokeStyle = 'rgba(0,0,0,.16)'; ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(b, y); ctx.stroke();
  }
 }
 const grain = ctx.createPattern(grainTexture(), 'repeat');
 if (grain) {ctx.save(); ctx.globalAlpha = .5; ctx.fillStyle = grain; ctx.fillRect(0, F, W, H - F); ctx.restore();}
 // Light on the floor from the room, a sheen near the wall, and the shade under the skirting.
 const fall = ctx.createLinearGradient(0, F, 0, H);
 fall.addColorStop(0, museum ? 'rgba(255,240,220,.08)' : 'rgba(255,255,255,.14)'); fall.addColorStop(.35, 'rgba(0,0,0,0)'); fall.addColorStop(1, museum ? 'rgba(0,0,0,.35)' : 'rgba(0,0,0,.2)');
 ctx.fillStyle = fall; ctx.fillRect(0, F, W, H - F);
 const sk = H * (museum ? .032 : .02), skin = museum ? [40, 30, 24] : [240, 238, 232];
 const g = ctx.createLinearGradient(0, F - sk, 0, F);
 g.addColorStop(0, css(skin.map(c => Math.min(255, c * 1.08)))); g.addColorStop(.12, css(skin)); g.addColorStop(1, css(skin.map(c => c * .9)));
 ctx.fillStyle = g; ctx.fillRect(0, F - sk, W, sk);
 const ao = ctx.createLinearGradient(0, F, 0, F + H * .012);
 ao.addColorStop(0, 'rgba(0,0,0,.3)'); ao.addColorStop(1, 'rgba(0,0,0,0)');
 ctx.fillStyle = ao; ctx.fillRect(0, F, W, H * .012);
}

/** The room behind the prints for a scene, slid to offset. */
export function drawRoom(ctx: Ctx, W: number, H: number, geo: Geo, pw: PhotoWall, px: number, offset: number) {
 ctx.drawImage(wallLayer(W, H, pw.color, px), 0, 0, W, H);
 if (geo.rail) panelling(ctx, W, H, geo, pw.color, offset);
 if (geo.floor) floor(ctx, W, H, geo, offset);
}

// Sideboards.
const FINISH = {walnut: ['#5b3b27', 'walnut'], oak: ['#b9915f', 'oak'], white: ['#ecebe6', ''], black: ['#222224', '']} as const;
const boards = new Kept(8);
/** A sideboard against the wall, from its top down past the bottom of the screen: drawers with
 *  pulls along the top, doors below, its top seen a little from above. Drawn once and kept. */
function boardSprite(b: Board, H: number, finish: keyof typeof FINISH, px: number): {c: Canvas; pad: number} {
 const s = b.scale, pad = s * .07, depth = s * .03, height = H - b.back + s * .02;
 const c = boards.get(`${b.w.toFixed(1)}|${b.back.toFixed(1)}|${s}|${H}|${finish}|${b.seed}|${px}`, () => {
  const out = canvas((b.w + pad * 2) * px, (height + pad) * px), g = out.getContext('2d')!;
  g.scale(px, px); g.translate(pad, pad);
  const [color, grain] = FINISH[finish], lip = s * .007, x0 = s * .004, w = b.w - x0 * 2;
  // Its soft shadow on the wall, a little to the right, away from the light.
  g.save();
  g.filter = `blur(${s * .012 * px}px)`; g.fillStyle = 'rgba(0,0,0,.2)';
  g.fillRect(s * .012, -s * .004, b.w, height + pad);
  g.restore();
  const fill = (x: number, y: number, ww: number, hh: number, k: number, along = true) => {
   g.fillStyle = shade(color, k); g.fillRect(x, y, ww, hh);
   if (!grain) return;
   const pat = g.createPattern(woodTexture(color, grain), 'repeat');
   if (!pat) return;
   pat.setTransform(new DOMMatrix().translate(b.seed % 512, 0).rotate(along ? 0 : 90).scale(s / 900));
   g.save(); g.globalAlpha = .9; g.fillStyle = pat; g.fillRect(x, y, ww, hh); g.restore();
   if (k !== 1) {g.fillStyle = k > 1 ? `rgba(255,255,255,${(k - 1) * .8})` : `rgba(0,0,0,${(1 - k) * .8})`; g.fillRect(x, y, ww, hh);}
  };
  // The top, seen from above, and its front edge.
  fill(0, 0, b.w, depth, 1.12);
  const sheen = g.createLinearGradient(0, 0, 0, depth);
  sheen.addColorStop(0, 'rgba(0,0,0,.08)'); sheen.addColorStop(1, 'rgba(255,255,255,.1)');
  g.fillStyle = sheen; g.fillRect(0, 0, b.w, depth);
  fill(0, depth, b.w, lip, 1.2);
  // The body: drawers along the top, doors below, in shadow under the top's overhang.
  const top = depth + lip, drawer = s * .065, doors = Math.max(2, Math.min(6, Math.round(w / (s * .27))));
  fill(x0, top, w, height - top, .94);
  const under = g.createLinearGradient(0, top, 0, top + s * .02);
  under.addColorStop(0, 'rgba(0,0,0,.32)'); under.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = under; g.fillRect(x0, top, w, s * .02);
  const down = g.createLinearGradient(0, top, 0, height);
  down.addColorStop(0, 'rgba(0,0,0,0)'); down.addColorStop(1, 'rgba(0,0,0,.28)');
  g.fillStyle = down; g.fillRect(x0, top, w, height - top);
  const seam = (ax: number, ay: number, bx: number, by: number) => {
   g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = Math.max(.7 / px, s * .0018); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
   g.strokeStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.moveTo(ax + s * .002, ay + s * .002); g.lineTo(bx + s * .002, by + s * .002); g.stroke();
  };
  const dy = top + s * .012 + drawer;
  seam(x0 + s * .01, dy, x0 + w - s * .01, dy);
  for (let i = 1; i < doors; i++) {const x = x0 + w * i / doors; seam(x, top + s * .012, x, height);}
  // Pulls on the drawers: brass bars on wood, black on white, brushed steel on black.
  const metal = finish === 'white' ? [40, 40, 42] : finish === 'black' ? [170, 172, 176] : [184, 150, 88];
  for (let i = 0; i < doors; i++) {
   const cx = x0 + w * (i + .5) / doors, cy = top + s * .012 + drawer / 2, pw = s * .055, ph = s * .007;
   g.save();
   g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = s * .004 * px; g.shadowOffsetY = s * .003 * px;
   const m = g.createLinearGradient(0, cy - ph / 2, 0, cy + ph / 2);
   m.addColorStop(0, css(metal.map(c => c * 1.3))); m.addColorStop(.5, css(metal)); m.addColorStop(1, css(metal.map(c => c * .6)));
   g.fillStyle = m; g.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
   g.restore();
  }
  // Its ends catch less light than its front.
  g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(x0, top, s * .004, height - top); g.fillRect(x0 + w - s * .004, top, s * .004, height - top);
  return out;
 });
 return {c, pad};
}

// Things on a sideboard.
const things = new Kept(24);
const VASE = ['#e9e5dc', '#cdbfa6', '#9aa58f', '#b77a5b', '#3c3b3a', '#d8d2c4'];
const BOOK = ['#2e3e55', '#b08a3e', '#7b7f80', '#e7e0cf', '#3b4d3c', '#8a3b32', '#d9cdb4'];
function thingSprite(t: Thing, px: number): {c: Canvas; w: number; h: number} {
 const s = t.s, w = t.kind === 'books' ? s * 2.6 : t.kind === 'bowl' ? s * 2.4 : s * .8, h = t.kind === 'bowl' ? s * .45 : t.kind === 'books' ? s * .6 : s;
 const pad = s * .4;
 const c = things.get(`${t.kind}|${s.toFixed(1)}|${t.seed}|${px}`, () => {
  const out = canvas((w + pad * 2) * px, (h + pad * 2) * px), g = out.getContext('2d')!;
  g.scale(px, px); g.translate(pad, pad);
  const rnd = prng(t.seed || 1);
  // Its shadow on the sideboard's top.
  g.save(); g.fillStyle = 'rgba(0,0,0,.28)'; g.filter = `blur(${s * .03 * px}px)`;
  g.beginPath(); g.ellipse(w / 2 + s * .03, h - s * .005, w * .5, s * .045, 0, 0, Math.PI * 2); g.fill(); g.restore();
  if (t.kind === 'vase') {
   const col = rgbOf(VASE[Math.floor(rnd() * VASE.length)]);
   const cx = w / 2, body = s * .31, neck = s * .085, lip = s * .1;
   g.beginPath();
   g.moveTo(cx - body * .7, h);
   g.bezierCurveTo(cx - body * 1.18, h - s * .25, cx - body * 1.05, h - s * .55, cx - neck, h - s * .78);
   g.lineTo(cx - neck, h - s * .95); g.lineTo(cx - lip, h - s); g.lineTo(cx + lip, h - s); g.lineTo(cx + neck, h - s * .95); g.lineTo(cx + neck, h - s * .78);
   g.bezierCurveTo(cx + body * 1.05, h - s * .55, cx + body * 1.18, h - s * .25, cx + body * .7, h);
   g.closePath();
   const gr = g.createLinearGradient(cx - body * 1.1, 0, cx + body * 1.1, 0);
   gr.addColorStop(0, css(col.map(x => x * .88))); gr.addColorStop(.3, css(col.map(x => Math.min(255, x * 1.1)))); gr.addColorStop(.75, css(col.map(x => x * .74))); gr.addColorStop(1, css(col.map(x => x * .55)));
   g.fillStyle = gr; g.fill();
   const sp = g.createRadialGradient(cx - body * .45, h - s * .5, 0, cx - body * .45, h - s * .5, s * .22);
   sp.addColorStop(0, 'rgba(255,255,255,.16)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
   g.fillStyle = sp; g.fill();
   g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(cx, h - s, lip * .8, s * .012, 0, 0, Math.PI * 2); g.fill();
  } else if (t.kind === 'bowl') {
   const col = rgbOf(VASE[Math.floor(rnd() * VASE.length)]), cx = w / 2, rim = h * .28;
   g.beginPath(); g.moveTo(cx - w * .5, rim); g.bezierCurveTo(cx - w * .46, h * .95, cx + w * .46, h * .95, cx + w * .5, rim); g.closePath();
   const gr = g.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
   gr.addColorStop(0, css(col.map(x => x * .86))); gr.addColorStop(.3, css(col.map(x => Math.min(255, x * 1.08)))); gr.addColorStop(1, css(col.map(x => x * .6)));
   g.fillStyle = gr; g.fill();
   g.beginPath(); g.ellipse(cx, rim, w * .5, h * .14, 0, 0, Math.PI * 2);
   g.fillStyle = css(col.map(x => x * .7)); g.fill();
   g.beginPath(); g.ellipse(cx, rim + h * .02, w * .46, h * .1, 0, 0, Math.PI * 2);
   g.fillStyle = css(col.map(x => x * .52)); g.fill();
  } else {
   // Two or three books lying flat, spines out.
   const n = 2 + Math.floor(rnd() * 2);
   let y = h;
   for (let i = 0; i < n; i++) {
    const bh = h / 3.2 * (.75 + rnd() * .4), bw = w * (.78 + rnd() * .22), bx = (w - bw) / 2 + (rnd() - .5) * w * .08;
    const col = rgbOf(BOOK[Math.floor(rnd() * BOOK.length)]);
    y -= bh;
    const gr = g.createLinearGradient(0, y, 0, y + bh);
    gr.addColorStop(0, css(col.map(x => Math.min(255, x * 1.18)))); gr.addColorStop(.2, css(col)); gr.addColorStop(1, css(col.map(x => x * .72)));
    g.fillStyle = gr; g.fillRect(bx, y, bw, bh);
    g.fillStyle = css(col.map(x => Math.min(255, x * 1.35)), .55); g.fillRect(bx + bw * .12, y + bh * .38, bw * .3, bh * .24);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(bx, y + bh - Math.max(.6 / px, bh * .05), bw, Math.max(.6 / px, bh * .05));
   }
  }
  return out;
 });
 return {c, w, h};
}

/** Sideboards and the things on them, slid to offset. */
export function drawBoards(ctx: Ctx, H: number, list: Board[], stuff: Thing[], pw: PhotoWall, px: number, offset: number, W: number) {
 const finish = pw.furniture ?? 'walnut';
 for (const b of list) {
  const x = b.x - offset;
  if (x > W || x + b.w < 0) continue;
  const {c, pad} = boardSprite(b, H, finish, px);
  ctx.drawImage(c, x - pad, b.back - pad, c.width / px, c.height / px);
 }
 for (const t of stuff) {
  const x = t.x - offset;
  if (x > W + t.s * 2 || x < -t.s * 2) continue;
  const {c, w, h} = thingSprite(t, px), pad = t.s * .4;
  ctx.drawImage(c, x - w / 2 - pad, t.y + t.s * .004 - h - pad, c.width / px, c.height / px);
 }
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
