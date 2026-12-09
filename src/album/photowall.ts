// Photo wall slideshows: framed prints in a room — a plain painted wall, a home with sideboards and
// prints leaning on them, a gallery or a museum with labels and spotlights — as a camera standing
// back from the wall sees it. The camera moves slowly along the wall, so what stands out from the
// wall slides a little faster than the wall, or it stays still while prints are swapped one at a
// time with a fade. Shared by the slideshow preview, full-screen playback, the preview window and
// the video export.
import type {PhotoWall, Show, Shot} from './model.ts';
import {photoWall} from './model.ts';
import {frameById, frameParts, framesOf, luminance, matOf, pickFrame, renderPrint, type FrameDef, type FramedPrint} from './frames.ts';
import type {Timeline} from './beats.ts';
import type {Source} from './render.ts';
import type {Sources} from './slideimages.ts';
import {fadeState, framing, geoOf, hangWall, labelSpace, spotsFor, swapAlpha, wallOffset, type Geo, type Hanging, type Hung, type WallSlide} from './walllayout.ts';
import {atDepth, cameraOf, drawBoards, drawRoom, drawThing, frameSides, glassGlare, labelCard, lensFinish, softLights, spotLights, type Camera, type LabelText, type Pool} from './wallscene.ts';

type Ctx = CanvasRenderingContext2D;
/** Canvas pixels per wall unit, in quarter steps so cached prints are reused. */
function densityOf(ctx: Ctx): number {
 const m = ctx.getTransform(), d = Math.hypot(m.a, m.b) || 1;
 return Math.min(2.5, Math.max(.25, Math.ceil(d * 4 - 1e-6) / 4));
}

// Framed prints, kept while they are on or near the screen.
const prints = new Map<string, FramedPrint>();
const ids = new WeakMap<object, number>();
let nextId = 1;
type PrintSpec = {w: number; h: number; frame: string; k: number; u?: number};
function printKey(src: Source | undefined, it: PrintSpec, pw: PhotoWall, unit: number, px: number): string {
 const sid = src ? (ids.get(src) ?? (ids.set(src, nextId++), ids.get(src)!)) : 0;
 return `${sid}|${it.frame}|${pw.mat}|${it.w.toFixed(1)}x${it.h.toFixed(1)}|${it.k.toFixed(3)}|${unit.toFixed(1)}|${px}`;
}
function printFor(src: Source | undefined, it: PrintSpec, pw: PhotoWall, wallUnit: number, px: number): FramedPrint {
 const unit = wallUnit * (it.u ?? 1), key = printKey(src, it, pw, unit, px);
 const hit = prints.get(key);
 if (hit) {prints.delete(key); prints.set(key, hit); return hit;}
 const def = frameById(it.frame);
 const made = renderPrint(src, it.w, it.h, def, matOf(def, pw.mat), unit, it.k, px);
 prints.set(key, made);
 while (prints.size > 24) {
  const [old, p] = prints.entries().next().value!;
  prints.delete(old); p.canvas.width = p.canvas.height = 0;
 }
 return made;
}
function placePrint(ctx: Ctx, p: FramedPrint, x: number, y: number, e: number, alpha: number) {
 if (alpha <= 0) return;
 ctx.globalAlpha = alpha;
 ctx.drawImage(p.canvas, x - e - p.pad, y - e - p.pad, p.ow + p.pad * 2, p.oh + p.pad * 2);
 ctx.globalAlpha = 1;
}
/** The colour of a frame's outer sides: its outermost moulding, or the edge of frameless glass. */
const sideColor = (def: FrameDef) => def.kind === 'clip' ? '#d9e4df' : (def.materials[def.profile[0]?.m ?? 0] ?? def.materials[0]).color;
interface Placed { x: number; y: number; w: number; h: number; e: number; k: number; u?: number }
/** A framed print whose back is z out from the wall (a leaning print's foot), as the camera sees
 *  it: its face a little nearer than its back, the sides that show, and the room in its glass. */
function framed(ctx: Ctx, cam: Camera, base: DOMMatrix, W: number, H: number, p: FramedPrint, def: FrameDef, it: Placed, z: number, alpha: number, pw: PhotoWall, unit: number, glare: number) {
 if (alpha <= 0) return;
 const u = it.u ?? 1, zf = def.depth * unit * u * .35, ox = it.x - it.e, oy = it.y - it.e, ow = it.w + it.e * 2, oh = it.h + it.e * 2;
 atDepth(ctx, cam, z + zf, () => {
  placePrint(ctx, p, it.x, it.y, it.e, alpha);
  if (def.kind === 'float') return;
  const fw = def.kind === 'clip' ? 0 : frameParts(def, matOf(def, pw.mat), unit * u, it.k).fw;
  glassGlare(ctx, base, W, H, ox + fw, oy + fw, ow - fw * 2, oh - fw * 2, glare * alpha);
 });
 frameSides(ctx, cam, ox, oy, ow, oh, z, z + zf, sideColor(def), alpha);
}
/** Where a leaning print's foot rests on the sideboard. */
function foot(ctx: Ctx, x: number, w: number, y: number, e: number, unit: number, alpha: number) {
 if (alpha <= 0) return;
 ctx.save();
 ctx.globalAlpha = alpha;
 const g = ctx.createLinearGradient(0, y - unit * .006, 0, y + unit * .02);
 g.addColorStop(0, 'rgba(0,0,0,.5)'); g.addColorStop(.3, 'rgba(0,0,0,.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
 ctx.fillStyle = g; ctx.fillRect(x - e - unit * .01, y - unit * .006, w + e * 2 + unit * .03, unit * .026);
 ctx.restore();
}

/** Lettering painted on the wall, for title and studio slides: serif, or spaced capitals in a gallery. */
function lettering(ctx: Ctx, cx: number, cy: number, w: number, unit: number, ink: string, main: string, sub: string, alpha: number, gallery: boolean) {
 if (alpha <= 0) return;
 ctx.save();
 ctx.globalAlpha = alpha; ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
 const sans = '-apple-system, "Helvetica Neue", "PingFang TC", Arial, sans-serif';
 if (gallery) {
  ctx.font = `300 ${Math.round(unit * .085)}px ${sans}`;
  if ('letterSpacing' in ctx) (ctx as Ctx & {letterSpacing: string}).letterSpacing = `${Math.round(unit * .02)}px`;
  ctx.fillText(main.toUpperCase(), cx, cy - (sub ? unit * .05 : 0), w);
 } else {
  ctx.font = `400 ${Math.round(unit * .11)}px Georgia, "Noto Serif TC", "Songti TC", serif`;
  ctx.fillText(main, cx, cy - (sub ? unit * .05 : 0), w);
 }
 if (sub) {
  ctx.globalAlpha = alpha * .7;
  if ('letterSpacing' in ctx) (ctx as Ctx & {letterSpacing: string}).letterSpacing = '0px';
  ctx.font = `400 ${Math.round(unit * .045)}px ${sans}`;
  ctx.fillText(sub, cx, cy + unit * .08, w);
 }
 ctx.restore();
}

// Labels.
const trim = (n: number) => String(Math.round(n * 10) / 10);
/** Focal length, aperture, shutter time and ISO, as photographers write them. */
export function exposureText(s: Shot): string {
 return [s.focal ? `${Math.round(s.focal)}mm` : '', s.f ? `f/${trim(s.f)}` : '', s.exposure ? (s.exposure >= .3 ? `${trim(s.exposure)}s` : `1/${Math.round(1 / s.exposure)}s`) : '', s.iso ? `ISO ${Math.round(s.iso)}` : ''].filter(Boolean).join('  ');
}
export const dateText = (ms: number) => {const d = new Date(ms); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;};
/** What a slide's label says, or nothing when there is nothing to say. */
export function labelText(show: Show, index: number, sources: Sources, pw: PhotoWall): LabelText | undefined {
 const s = show.slides[index], spec = pw.label;
 if (!spec?.on || s?.t !== 'photo') return undefined;
 const p = sources.photo(s), shot = p?.shot;
 const title = s.caption?.trim() || (spec.name && p ? p.name.replace(/\.[^.]+$/, '') : '');
 const lines: string[] = [];
 if (spec.date && p?.taken) lines.push(dateText(p.taken));
 if (spec.camera && shot?.camera) lines.push(shot.camera);
 if (spec.camera && shot?.lens) lines.push(shot.lens);
 if (spec.exposure && shot) {const e = exposureText(shot); if (e) lines.push(e);}
 return title || lines.length ? {title, lines} : undefined;
}

// Layouts, kept while the show and the screen stay the same.
const layouts = new Map<string, Hanging>();
const wallSlides = (show: Show, sources: Sources): WallSlide[] => show.slides.map(s => ({id: s.id, text: s.t === 'title' || s.t === 'logo', aspect: sources.aspect(s)}));
const sceneKey = (pw: PhotoWall) => `${pw.scene ?? 'wall'}|${pw.hang ?? 'line'}|${pw.label?.on ? 1 : 0}|${pw.frames}|${pw.mat}`;
function layoutOf(W: number, H: number, pw: PhotoWall, slides: WallSlide[]): Hanging {
 const key = `${W}x${H}|${sceneKey(pw)}|${slides.map(s => s.id + (s.text ? 't' : s.aspect.toFixed(2))).join(',')}`;
 let hang = layouts.get(key);
 if (!hang) {hang = hangWall(slides, W, H, pw); layouts.set(key, hang); if (layouts.size > 6) layouts.delete(layouts.keys().next().value!);}
 return hang;
}
const spotSets = new Map<string, ReturnType<typeof spotsFor>>();
function spotsOf(W: number, H: number, pw: PhotoWall) {
 const key = `${W}x${H}|${sceneKey(pw)}`;
 let s = spotSets.get(key);
 if (!s) {s = spotsFor(W, H, pw); spotSets.set(key, s); if (spotSets.size > 6) spotSets.delete(spotSets.keys().next().value!);}
 return s;
}
const fadeOf = (show: Show) => Math.max(.3, show.fade * 1.6);

/** The slides on screen at time t, by index, with a margin for prints about to come into view. */
export function wallSlidesAt(W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources): number[] {
 const pw = show.wall ?? photoWall(), slides = wallSlides(show, sources);
 if (pw.motion === 'fade') {
  const K = spotsOf(W, H, pw).spots.length, st = fadeState(slides.length, K, tl.starts, t, fadeOf(show));
  return st.flatMap(x => [x.prev, x.cur, x.cur < 0 ? (x.prev < 0 ? -1 : x.prev + K) : x.cur + K]).filter(i => i >= 0 && i < slides.length);
 }
 const hang = layoutOf(W, H, pw, slides), x = wallOffset(hang.width, W, t, tl.total), m = hang.unit * .5;
 return hang.items.filter(it => it.x - it.e - m < x + W && it.x + it.w + it.e + m > x).map(it => it.slide);
}

/** The room behind the fade motion's prints, which does not move: drawn once and kept. */
const rooms = new Map<string, HTMLCanvasElement>();
function stillRoom(W: number, H: number, geo: Geo, pw: PhotoWall, px: number, set: ReturnType<typeof spotsFor>, cam: Camera): HTMLCanvasElement {
 const key = `${W}x${H}|${px}|${pw.color}|${pw.furniture ?? ''}|${sceneKey(pw)}`;
 const hit = rooms.get(key);
 if (hit) return hit;
 const c = document.createElement('canvas');
 c.width = Math.round(W * px); c.height = Math.round(H * px);
 const g = c.getContext('2d')!;
 g.scale(px, px);
 drawRoom(g, W, H, geo, pw, px, 0);
 drawBoards(g, W, H, set.boards, pw, px, 0, cam);
 rooms.set(key, c);
 while (rooms.size > 2) {const [k, old] = rooms.entries().next().value!; rooms.delete(k); old.width = old.height = 0;}
 return c;
}

/** Draws the photo wall at time t. */
export function drawPhotoWall(ctx: Ctx, W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources, studio: string, projectName: string) {
 const pw = show.wall ?? photoWall(), px = densityOf(ctx), geo = geoOf(W, H, pw), unit = geo.unit, cam = cameraOf(W, geo), base = ctx.getTransform();
 const scene = geo.scene, light = pw.light ?? 'soft', museum = scene === 'museum';
 const lum = luminance(pw.color), ink = lum > .32 ? '#2c2a27' : '#eeebe4', soft = lum > .32 ? .12 : .17;
 const glare = light === 'spot' ? .07 : lum > .32 ? .12 : .1;
 const slides = wallSlides(show, sources), list = framesOf(pw.frames), lab = labelSpace(W, H);
 const words = (i: number): [string, string] => {const s = show.slides[i]; return s.t === 'title' ? [s.title || projectName, s.sub] : [studio || 'Lumitake', ''];};
 const label = (i: number, x: number, bottom: number, alpha: number) => {
  const text = labelText(show, i, sources, pw);
  if (!text || alpha <= 0) return;
  const card = labelCard(text, lab.s, museum, px), y = bottom - card.h;
  ctx.globalAlpha = alpha;
  ctx.drawImage(card.c, x - card.pad, y - card.pad, card.w + card.pad * 2, card.h + card.pad * 2);
  ctx.globalAlpha = 1;
 };
 /** A print's pool of light, reaching over its label when it has one. */
 const pool = (x: number, y: number, w: number, h: number, labelled?: boolean): Pool => labelled
  ? {cx: x + (w + lab.gap + lab.w) / 2, top: y, w: w + (lab.gap + lab.w) * .7, h}
  : {cx: x + w / 2, top: y, w, h};
 if (pw.motion === 'fade') {
  const set = spotsOf(W, H, pw), state = fadeState(slides.length, set.spots.length, tl.starts, t, fadeOf(show));
  ctx.drawImage(stillRoom(W, H, geo, pw, px, set, cam), 0, 0, W, H);
  const lit: Pool[] = set.spots.map(({box, label: l}) => pool(box.x + box.w * .05, box.y, box.w * .9, box.h * .9, l));
  if (light !== 'even') softLights(ctx, W, H, lit, light === 'spot' ? soft * .8 : soft);
  const draw = (i: number, j: number, alpha: number) => {
   if (i < 0 || alpha <= 0) return;
   const s = slides[i], {box, label: labelled, z = 0} = set.spots[j];
   if (s.text) {const [a, b] = words(i); lettering(ctx, box.x + box.w / 2, box.y + box.h / 2, box.w, unit, ink, a, b, alpha, scene === 'gallery'); return;}
   const frame = pickFrame(list, s.id, i > 0 ? pickFrame(list, slides[i - 1].id) : ''), p = framing(box, s.aspect, frame, pw, unit), e = p.e;
   if (box.stand) atDepth(ctx, cam, z, () => foot(ctx, p.x, p.w, p.y + p.h + e, e, unit, alpha));
   framed(ctx, cam, base, W, H, printFor(sources.get(show.slides[i]), {...p, frame}, pw, unit, px), frameById(frame), p, z, alpha, pw, unit, glare);
   if (labelled) label(i, p.x + p.w + e + lab.gap, p.y + p.h + e, alpha);
  };
  const spot = (j: number) => {const st = state[j], a = swapAlpha(st.a); draw(st.prev, j, st.prev >= 0 ? a.old : 0); draw(st.cur, j, st.prev >= 0 ? a.new : Math.min(1, st.a * 1.4));};
  set.spots.forEach((sp, j) => {if (!sp.box.stand) spot(j);});
  // Leaning prints and things on the sideboard, the farthest from the camera first.
  const front = [...set.spots.flatMap((sp, j) => sp.box.stand ? [{z: sp.z ?? 0, f: () => spot(j)}] : []), ...set.things.map(th => ({z: th.z, f: () => drawThing(ctx, cam, th, 0, px, W)}))];
  for (const o of front.sort((a, b) => a.z - b.z)) o.f();
  if (light === 'spot') spotLights(ctx, W, H, lit, pw.color);
  lensFinish(ctx, W, H, px, t);
  return;
 }
 const hang = layoutOf(W, H, pw, slides), x = wallOffset(hang.width, W, t, tl.total);
 drawRoom(ctx, W, H, geo, pw, px, x);
 const seen = hang.items.filter(it => it.x - it.e - unit * .3 - (it.label ? lab.w + lab.gap : 0) < x + W && it.x + it.w + it.e + unit * .3 + (it.label ? lab.w + lab.gap : 0) > x);
 const lit: Pool[] = seen.map(it => pool(it.x - x - it.e, it.y - it.e, it.w + it.e * 2, it.h + it.e * 2, it.label));
 if (light !== 'even') softLights(ctx, W, H, lit.filter((_, n) => !seen[n].text && !seen[n].stand), light === 'spot' ? soft * .8 : soft);
 const draw = (it: Hung) => {
  if (it.text) {const [a, b] = words(it.slide); lettering(ctx, it.x - x + it.w / 2, it.y + it.h / 2, it.w, unit, ink, a, b, 1, scene === 'gallery'); return;}
  const z = it.z ?? 0;
  if (it.stand) atDepth(ctx, cam, z, () => foot(ctx, it.x - x, it.w, it.y + it.h + it.e, it.e, unit, 1));
  framed(ctx, cam, base, W, H, printFor(sources.get(show.slides[it.slide]), it, pw, unit, px), frameById(it.frame), {...it, x: it.x - x}, z, 1, pw, unit, glare);
  if (it.label) label(it.slide, it.x - x + it.w + it.e + lab.gap, it.y + it.h + it.e, 1);
 };
 for (const it of seen) if (!it.stand) draw(it);
 if (hang.boards.length) {
  drawBoards(ctx, W, H, hang.boards, pw, px, x, cam);
  // Leaning prints and things on the sideboard, the farthest from the camera first.
  const front = [...seen.filter(it => it.stand).map(it => ({z: it.z ?? 0, f: () => draw(it)})), ...hang.things.map(th => ({z: th.z, f: () => drawThing(ctx, cam, th, x, px, W)}))];
  for (const o of front.sort((a, b) => a.z - b.z)) o.f();
 }
 if (light === 'spot') spotLights(ctx, W, H, lit, pw.color);
 lensFinish(ctx, W, H, px, t);
 // Frame the next print before it comes into view, one per frame, so none arrives with a stall.
 const next = hang.items.find(it => !it.text && it.x - it.e - unit * .3 >= x + W && it.x - it.e < x + W * 1.6
  && !prints.has(printKey(sources.get(show.slides[it.slide]), it, pw, unit, px)));
 if (next) printFor(sources.get(show.slides[next.slide]), next, pw, unit, px);
}
