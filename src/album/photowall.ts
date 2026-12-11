// Photo wall slideshows: the photos framed on the wall of a real-looking room — a home with
// sideboards, a plain painted wall, a gallery or a museum. The rooms are photographs made in a
// path tracer (tools/wallrender), one section of wall at a time with every print black, plus the
// light that falls on the prints. A photo is put into a frame by multiplying it by that light and
// laying it over the room with 'screen', which keeps the glass's reflection over it: the photo
// takes the room's own light, shadows and glass, as it would on a real wall. The camera slides
// along the wall section by section, or stays still while photos change in their frames with a
// fade. Shared by the slideshow preview, full-screen playback, the preview window and the video
// export. ./wallplan.ts plans which photo goes in which frame.
import type {PhotoWall, Show, Shot} from './model.ts';
import {photoWall} from './model.ts';
import type {Timeline} from './beats.ts';
import type {Source} from './render.ts';
import type {Sources} from './slideimages.ts';
import {arranged, cameraOf, fadeFrames, panAt, planFade, planSlide, roomKey, stopsOf, viewAt, type FadeView, type Placed, type PlanSlide, type Shown, type WallRoom, type WallRooms, type WallSection} from './wallplan.ts';

type Ctx = CanvasRenderingContext2D;
type Pic = HTMLImageElement | ImageBitmap;
export type WallScene = NonNullable<PhotoWall['scene']>;
export const sceneOf = (pw: PhotoWall): WallScene => pw.scene ?? 'wall';

// Labels.
const trim = (n: number) => String(Math.round(n * 10) / 10);
/** Focal length, aperture, shutter time and ISO, as photographers write them. */
export function exposureText(s: Shot): string {
 return [s.focal ? `${Math.round(s.focal)}mm` : '', s.f ? `f/${trim(s.f)}` : '', s.exposure ? (s.exposure >= .3 ? `${trim(s.exposure)}s` : `1/${Math.round(1 / s.exposure)}s`) : '', s.iso ? `ISO ${Math.round(s.iso)}` : ''].filter(Boolean).join('  ');
}
export const dateText = (ms: number) => {const d = new Date(ms); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;};
export interface LabelText { title: string; lines: string[] }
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

// The rooms' pictures, from public/walls.
const base = () => new URL('walls/', document.baseURI).href;
let manifest: Promise<WallRooms | undefined> | undefined;
let rooms: WallRooms | undefined;
function loadManifest(): Promise<WallRooms | undefined> {
 manifest ??= fetch(base() + 'rooms.json').then(r => r.ok ? r.json() as Promise<WallRooms> : undefined).then(j => {rooms = j; return j;})
  .catch(() => {manifest = undefined; return undefined;});
 return manifest;
}
/** The room in its look, once the plan of the rooms has loaded; the scene's first look while that
 *  look is missing. */
export const roomOf = (pw: PhotoWall): WallRoom | undefined => rooms?.rooms[roomKey(sceneOf(pw), pw.look)] ?? rooms?.rooms[sceneOf(pw)];

// Each section's pictures, kept for the few sections near the camera.
const pics = new Map<string, Pic>();
const pending = new Map<string, Promise<boolean>>();
const KEEP = 18;
function loadPic(file: string): Promise<boolean> {
 if (pics.has(file)) {const p = pics.get(file)!; pics.delete(file); pics.set(file, p); return Promise.resolve(false);}
 let job = pending.get(file);
 if (!job) {
  job = fetch(base() + file).then(r => {if (!r.ok) throw new Error(r.statusText); return r.blob();})
   .then(async b => typeof createImageBitmap === 'function' ? createImageBitmap(b) : imageOf(b))
   .then(p => {pics.set(file, p); return true;}, () => false)
   .finally(() => pending.delete(file));
  pending.set(file, job);
 }
 return job;
}
function imageOf(b: Blob): Promise<HTMLImageElement> {
 const img = new Image(), url = URL.createObjectURL(b);
 img.src = url;
 return img.decode().then(() => img).finally(() => URL.revokeObjectURL(url));
}
function trimPics(keep: Set<string>) {
 for (const [f, p] of pics) {
  if (pics.size <= KEEP) break;
  if (keep.has(f)) continue;
  pics.delete(f);
  if (typeof ImageBitmap !== 'undefined' && p instanceof ImageBitmap) p.close();
 }
}
const filesOf = (s: WallSection, labels: boolean) => [s.plate, s.light?.file, labels ? s.cards?.file : undefined].filter((f): f is string => !!f);

// Plans, kept while the show and the screen stay the same.
const plans = new Map<string, Plan>();
type Plan = {room: WallRoom; cam: Camera; slide?: {placed: Placed[]; stops: {x: number; t: number}[]}; fade?: FadeView[]};
type Camera = ReturnType<typeof cameraOf>;
const planSlides = (show: Show, sources: Sources): PlanSlide[] => show.slides.map(s => ({text: s.t === 'title' || s.t === 'logo', aspect: sources.aspect(s)}));
const fadeOf = (show: Show) => Math.max(.3, show.fade * 1.6);
function planOf(show: Show, W: number, H: number, tl: Timeline, sources: Sources): Plan | undefined {
 const pw = show.wall ?? photoWall(), whole = roomOf(pw);
 if (!whole) return undefined;
 const room = arranged(whole, pw.arrange, pw.seed ?? 0);
 // The section pixels the screen shows across, from where the camera stands.
 const cam = cameraOf(room, pw.distance, W, H), slides = planSlides(show, sources), view = W / cam.s;
 const key = `${roomKey(sceneOf(pw), pw.look)}|${pw.arrange ?? 'mixed'}|${pw.seed ?? 0}|${pw.motion}|${pw.distance ?? 'gallery'}|${Math.round(view)}|${Math.round(cam.top)}|${tl.total.toFixed(2)}|${tl.starts.map(s => s.toFixed(2)).join(',')}|${slides.map(s => s.text ? 't' : s.aspect.toFixed(2)).join(',')}`;
 let plan = plans.get(key);
 if (!plan) {
  if (pw.motion === 'fade') plan = {room, cam, fade: planFade(room, slides, tl.starts, tl.total, view)};
  else {const placed = planSlide(room, slides, tl.starts, tl.total); plan = {room, cam, slide: {placed, stops: stopsOf(room, placed, view)}};}
  plans.set(key, plan);
  if (plans.size > 6) plans.delete(plans.keys().next().value!);
 }
 return plan;
}

/** A section on screen: where its left edge (the end of its margin) is, and what is in it. */
interface OnScreen { placed: Placed; ox: number; shown: Shown[]; ramp: boolean }
/** The sections on screen at t, left to right, in frame units, with how the views cross-fade. */
function scene(plan: Plan, W: number, H: number, t: number, fade: number): {views: OnScreen[][]; a: number} {
 const room = plan.room, s = plan.cam.s, view = W / s, SW = room.width, M = room.margin;
 if (plan.slide) {
  const {placed, stops} = plan.slide, n = placed.length;
  if (!n) return {views: [], a: 1};
  const x = panAt(stops, t), left = x - view / 2, out: OnScreen[] = [];
  for (let k = Math.floor((left - M) / SW); k * SW - M < left + view; k++) {
   const p = placed[((k % n) + n) % n];
   out.push({placed: p, ox: (k * SW - left) * s, shown: p.slides.map(cur => ({cur, prev: -1, a: 1})), ramp: out.length > 0});
  }
  return {views: [out], a: 1};
 }
 const views = plan.fade ?? [];
 if (!views.length) return {views: [], a: 1};
 const v = viewAt(views, t, fade), at = (i: number): OnScreen[] => {
  const fv = views[i], ox = W / 2 - (fv.x - M) * s, out: OnScreen[] = [{placed: fv.placed, ox, shown: fadeFrames(fv, t, fade), ramp: true}];
  // A screen wider than a section shows the views before and after at the sides.
  for (let k = 1; ox - (k - 1) * SW * s - M * s > 0; k++) {const o = views[((i - k) % views.length + views.length) % views.length]; out.unshift({placed: o.placed, ox: ox - k * SW * s, shown: o.placed.slides.map(cur => ({cur, prev: -1, a: 1})), ramp: true});}
  for (let k = 1; ox + k * SW * s + M * s < W; k++) {const o = views[(i + k) % views.length]; out.push({placed: o.placed, ox: ox + k * SW * s, shown: o.placed.slides.map(cur => ({cur, prev: -1, a: 1})), ramp: true});}
  out[0].ramp = false;
  return out;
 };
 return v.prev >= 0 ? {views: [at(v.prev), at(v.cur)], a: v.a} : {views: [at(v.cur)], a: 1};
}

/** The slides on screen at time t, by index, with a margin for photos about to come into view.
 *  Empty until the room's plan has loaded. */
export function wallSlidesAt(W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources): number[] {
 if (!rooms) {void loadManifest(); return [];}
 const plan = planOf(show, W, H, tl, sources);
 if (!plan) return [];
 const ix = new Set<number>();
 for (const v of scene(plan, W * 1.6, H, t, fadeOf(show)).views) for (const o of v) {
  for (const sh of o.shown) {if (sh.cur >= 0) ix.add(sh.cur); if (sh.prev >= 0) ix.add(sh.prev);}
  if (o.placed.title !== undefined) ix.add(o.placed.title);
 }
 // The fade motion's next photo, before it starts to fade in.
 for (const v of plan.fade ?? []) for (const e of v.events) if (e.t > t && e.t < t + 3) ix.add(e.slide);
 return [...ix].filter(i => i < show.slides.length).sort((a, b) => a - b);
}

/** Loads the room's plan and the pictures of the sections on screen at these times; resolves true
 *  when anything new arrived, so a paused view can redraw. */
export async function wallPrepare(show: Show, W: number, H: number, tl: Timeline, times: number[], sources: Sources): Promise<boolean> {
 const had = !!rooms;
 await loadManifest();
 const pw = show.wall ?? photoWall(), plan = planOf(show, W, H, tl, sources);
 if (!plan) return !had && !!rooms;
 const files = new Set<string>();
 for (const t of times) for (const v of scene(plan, W, H, t, fadeOf(show)).views) for (const o of v) filesOf(plan.room.sections[o.placed.section], !!pw.label?.on).forEach(f => files.add(f));
 if (!show.slides.length) filesOf(plan.room.sections[emptySection(plan.room)], false).forEach(f => files.add(f));
 const fresh = await Promise.all([...files].map(loadPic));
 trimPics(files);
 return !had || fresh.some(Boolean);
}
/** The section shown for a show with no slides: one kept for lettering, or else the first. */
const emptySection = (room: WallRoom) => Math.max(0, room.sections.findIndex(s => s.title));

// Drawing.
/** Canvas pixels per frame unit. */
const densityOf = (ctx: Ctx) => {const m = ctx.getTransform(); return Math.min(4, Math.max(.25, Math.hypot(m.a, m.b) || 1));};
const scratch: Record<string, HTMLCanvasElement> = {};
function canvasFor(name: string, w: number, h: number): HTMLCanvasElement {
 const c = scratch[name] ??= document.createElement('canvas');
 w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
 if (c.width < w || c.height < h || c.width > w * 2 || c.height > h * 2) {c.width = w; c.height = h;}
 return c;
}

/** Draws src into the window quad, cropped to fill it. */
function intoQuad(g: Ctx, src: Source, q: [number, number][], aspect: number, alpha: number) {
 if (alpha <= 0) return;
 const sw = src.width, sh = src.height;
 if (!sw || !sh) return;
 let cw = sw, ch = sh;
 if (sw / sh > aspect) cw = sh * aspect; else ch = sw / aspect;
 const [tl, tr, , bl] = q;
 g.save();
 g.beginPath(); g.moveTo(q[0][0], q[0][1]); for (let i = 1; i < 4; i++) g.lineTo(q[i][0], q[i][1]); g.closePath(); g.clip();
 g.globalAlpha = alpha;
 // The unit square onto the quad's corners, a little over its edges so no seam shows.
 const e = .004;
 g.transform(tr[0] - tl[0], tr[1] - tl[1], bl[0] - tl[0], bl[1] - tl[1], tl[0], tl[1]);
 g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, -e, -e, 1 + e * 2, 1 + e * 2);
 g.restore();
}

/** Lettering painted on the wall, for title and studio slides. */
function lettering(ctx: Ctx, rect: [number, number, number, number], room: WallRoom, main: string, sub: string) {
 const [x, y, w, h] = rect, cx = x + w / 2, cy = y + h / 2, light = /^#[c-f]/i.test(room.ink);
 ctx.save();
 ctx.fillStyle = room.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
 // Dark paint takes the wall's light and shade; gold leaf on a dark wall lies on top of it.
 ctx.globalCompositeOperation = light ? 'source-over' : 'multiply';
 ctx.globalAlpha = light ? .88 : .92;
 const sans = '-apple-system, "Helvetica Neue", "PingFang TC", Arial, sans-serif';
 const set = (f: string) => {ctx.font = f;};
 const spacing = (px: number) => {if ('letterSpacing' in ctx) (ctx as Ctx & {letterSpacing: string}).letterSpacing = `${px}px`;};
 if (room.lettering === 'caps') {
  set(`300 ${Math.round(h * .26)}px ${sans}`); spacing(Math.round(h * .06));
  ctx.fillText(main.toUpperCase(), cx, cy - (sub ? h * .1 : 0), w);
 } else {
  set(`400 ${Math.round(h * .32)}px Georgia, "Noto Serif TC", "Songti TC", serif`);
  ctx.fillText(main, cx, cy - (sub ? h * .1 : 0), w);
 }
 if (sub) {
  spacing(0); ctx.globalAlpha *= .75;
  set(`400 ${Math.round(h * .11)}px ${sans}`);
  ctx.fillText(sub, cx, cy + h * .24, w);
 }
 ctx.restore();
}

/** A label's words on its card: the title, then the details, as large as fit. */
function labelOn(ctx: Ctx, card: [number, number][], text: LabelText, alpha: number) {
 if (alpha <= 0) return;
 const x = card[0][0], y = card[0][1], w = card[1][0] - x, h = card[3][1] - y, pad = w * .09;
 const sans = '-apple-system, "Helvetica Neue", "PingFang TC", Arial, sans-serif';
 const n = text.lines.length, room = h - pad * 2, ts = Math.min(h * .16, room / (1.45 + n * 1.25 * .78)), ls = ts * .78;
 ctx.save();
 ctx.globalAlpha = alpha; ctx.fillStyle = '#2b2925'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
 ctx.globalCompositeOperation = 'multiply';
 let at = y + pad;
 if (text.title) {ctx.font = `600 ${ts}px ${sans}`; ctx.fillText(text.title, x + pad, at, w - pad * 2); at += ts * 1.45;}
 ctx.font = `400 ${ls}px ${sans}`; ctx.globalAlpha = alpha * .8;
 for (const l of text.lines) {ctx.fillText(l, x + pad, at, w - pad * 2); at += ls * 1.25;}
 ctx.restore();
}

interface Draw { show: Show; pw: PhotoWall; room: WallRoom; cam: Camera; sources: Sources; words: (i: number) => [string, string]; labels: boolean }
/** One section of wall: the room, the photos in its frames with the room's light and glass, the
 *  label cards and their words, and lettering when it holds a title slide. */
function drawSection(ctx: Ctx, d: Draw, o: OnScreen, H: number) {
 const room = d.room, sec = room.sections[o.placed.section], s = d.cam.s, top = d.cam.top, M = room.margin, D = densityOf(ctx);
 const X = (px: number) => o.ox + (px - M) * s, Y = (py: number) => (py - top) * s;
 // The rows of the room's pictures on screen: all of them, or the band a close view shows.
 const rows = H / s;
 const plate = pics.get(sec.plate);
 if (!plate) {ctx.fillStyle = '#26241f'; ctx.fillRect(X(0), 0, (room.width + M * 2) * s, H); return;}
 const ramp = M * 2;
 if (o.ramp) {
  // The first margins fade in over the section before, where both show plain wall.
  const c = canvasFor('ramp', ramp * s * D, H * D), g = c.getContext('2d')!;
  g.globalCompositeOperation = 'copy';
  g.drawImage(plate, 0, top, ramp, rows, 0, 0, ramp * s * D, H * D);
  g.globalCompositeOperation = 'destination-in';
  const grad = g.createLinearGradient(0, 0, ramp * s * D, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = grad; g.fillRect(0, 0, ramp * s * D, H * D);
  ctx.drawImage(c, 0, 0, ramp * s * D, H * D, X(0), 0, ramp * s, H);
  ctx.drawImage(plate, ramp, top, plate.width - ramp, rows, X(ramp), 0, (plate.width - ramp) * s, H);
 } else ctx.drawImage(plate, 0, top, plate.width, rows, X(0), 0, plate.width * s, H);
 const light = sec.light && pics.get(sec.light.file);
 if (sec.light && light) {
  // The photos on black, multiplied by the light on them, laid over the room with 'screen'.
  const L = sec.light, lw = light.width * s * D, lh = light.height * s * D;
  const c = canvasFor('layer', lw, lh), g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.setTransform(s * D, 0, 0, s * D, -L.x * s * D, -L.y * s * D);
  g.imageSmoothingQuality = 'high';
  sec.prints.forEach((p, w) => {
   const sh = o.shown[w];
   if (!sh) return;
   const aspect = p.size[0] / p.size[1];
   const paint = (i: number, a: number) => {
    if (i < 0 || a <= 0) return;
    const slide = d.show.slides[i], src = slide && d.sources.get(slide);
    if (src) intoQuad(g, src, p.quad, aspect, a);
    else {
     // Not loaded yet: blank paper.
     g.save(); g.globalAlpha = a; g.fillStyle = '#d6d1c8';
     g.beginPath(); g.moveTo(p.quad[0][0], p.quad[0][1]); for (let k = 1; k < 4; k++) g.lineTo(p.quad[k][0], p.quad[k][1]); g.fill(); g.restore();
    }
   };
   paint(sh.prev, 1); paint(sh.cur, sh.prev >= 0 ? sh.a : 1);
  });
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.drawImage(light, 0, 0, light.width, light.height, 0, 0, lw, lh);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(c, 0, 0, lw, lh, X(L.x), Y(L.y), light.width * s, light.height * s);
  ctx.restore();
 }
 const cards = d.labels && sec.cards ? pics.get(sec.cards.file) : undefined;
 if (sec.cards && cards) {
  ctx.drawImage(cards, X(sec.cards.x), Y(sec.cards.y), cards.width * s, cards.height * s);
  sec.prints.forEach((p, w) => {
   const sh = o.shown[w];
   if (!p.card || !sh) return;
   const q = p.card.map(([x, y]) => [X(x), Y(y)] as [number, number]);
   const text = (i: number) => i >= 0 ? labelText(d.show, i, d.sources, d.pw) : undefined;
   const old = text(sh.prev), now = text(sh.cur);
   if (old && sh.prev >= 0) labelOn(ctx, q, old, 1 - sh.a);
   if (now) labelOn(ctx, q, now, sh.prev >= 0 ? sh.a : 1);
  });
 }
 if (sec.title && o.placed.title !== undefined) {
  const [a, b] = d.words(o.placed.title), [x, y, w, h] = sec.title;
  lettering(ctx, [X(x), Y(y), w * s, h * s], room, a, b);
 }
}

/** A photograph's own finish over the frame: a soft vignette and moving film grain. */
let grain: HTMLCanvasElement | undefined;
function lensFinish(ctx: Ctx, W: number, H: number, t: number) {
 const v = ctx.createRadialGradient(W / 2, H * .48, Math.min(W, H) * .45, W / 2, H * .48, Math.hypot(W, H) * .62);
 v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.16)');
 ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
 if (!grain) {
  grain = document.createElement('canvas'); grain.width = grain.height = 128;
  const g = grain.getContext('2d')!, im = g.createImageData(128, 128);
  let r = 0x9e3779b9;
  for (let i = 0; i < im.data.length; i += 4) {
   r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
   const v = ((r >>> 0) / 4294967296);
   im.data[i] = im.data[i + 1] = im.data[i + 2] = v > .5 ? 255 : 0; im.data[i + 3] = Math.abs(v - .5) * 22;
  }
  g.putImageData(im, 0, 0);
 }
 const pat = ctx.createPattern(grain, 'repeat');
 if (!pat) return;
 const px = densityOf(ctx), n = Math.floor(t * 30);
 pat.setTransform(new DOMMatrix().translate((n * 37 % 128) / px, (n * 71 % 128) / px).scale(1 / px));
 ctx.save(); ctx.globalAlpha = .5; ctx.fillStyle = pat; ctx.fillRect(0, 0, W, H); ctx.restore();
}

/** Draws the photo wall at time t. */
export function drawPhotoWall(ctx: Ctx, W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources, studio: string, projectName: string) {
 const pw = show.wall ?? photoWall(), plan = planOf(show, W, H, tl, sources);
 if (!plan) {void loadManifest(); ctx.fillStyle = '#1d1c1a'; ctx.fillRect(0, 0, W, H); return;}
 const room = plan.room;
 const d: Draw = {show, pw, room, cam: plan.cam, sources, labels: !!pw.label?.on, words: i => {const s = show.slides[i]; return s?.t === 'title' ? [s.title || projectName, s.sub] : [studio || 'Lumitake', ''];}};
 const {views, a} = scene(plan, W, H, t, fadeOf(show));
 if (!views.length) {
  // Nothing to hang yet: the bare wall.
  const s = plan.cam.s;
  drawSection(ctx, d, {placed: {section: emptySection(room), slides: [], t0: 0, t1: 0}, ox: W / 2 - room.width * s / 2, shown: [], ramp: false}, H);
 } else {
  for (const o of views[0]) drawSection(ctx, d, o, H);
  if (views[1]) {
   // The next view fades in over this one, drawn whole first so its photos fade with it.
   const D = densityOf(ctx), c = canvasFor('view', W * D, H * D), g = c.getContext('2d')!;
   g.setTransform(D, 0, 0, D, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
   g.imageSmoothingQuality = 'high';
   for (const o of views[1]) drawSection(g, d, o, H);
   ctx.save(); ctx.globalAlpha = a;
   ctx.drawImage(c, 0, 0, W * D, H * D, 0, 0, W, H);
   ctx.restore();
  }
 }
 lensFinish(ctx, W, H, t);
}
