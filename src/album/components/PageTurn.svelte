<script lang="ts">
 // Album pages that turn. Shows one spread still and, when the page changes, plays a page curl
 // (WebGL, curl.ts and curlgl.ts), a slide or a fade. With `interactive`, a page can be taken by
 // its outer edge and turned by hand, clicked at the edge, or swiped.
 import {onMount, untrack} from 'svelte';
 import type {Spec, Spread} from '../model.ts';
 import {drawSpread, type Source} from '../render.ts';
 import {geometry} from '../units.ts';
 import {cached, image, images} from '../cache.svelte.ts';
 import {store} from '../store.svelte.ts';
 import {autoPath, commits, constrain, curlOf, endOf, spring, type V2} from '../curl.ts';
 import {CurlGL, type Face, type TurnFrame} from '../curlgl.ts';
 import {playedStyle, turn as prefs, type TurnStyle} from '../turn.svelte.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';

 /**
  * views: the cover (if any) and the spreads, in order; index: the one to show; margin: share of
  * the box a spread may fill, or pad: pixels left free around it (as the editor's stage does).
  * still: show the spread when no turn plays (the editor draws its own); onbusy: a turn starts
  * or ends; style: plays this instead of the album setting.
  */
 let {spec, views, index, margin = .92, pad, interactive = false, still = true, onturn, onbusy, style: only, cls = ''}: {
  spec: Spec; views: Spread[]; index: number; margin?: number; pad?: number; interactive?: boolean; still?: boolean;
  onturn?: (i: number) => void; onbusy?: (busy: boolean) => void; style?: TurnStyle; cls?: string;
 } = $props();

 interface Rect { x: number; y: number; w: number; h: number }
 interface CurlTurn {
  style: 'curl'; lo?: number; hi?: number; spread: boolean;
  C: V2; F: V2; vel: V2; W: number; H: number;
  phase: 'auto' | 'drag' | 'spring'; t: number; dur: number; fwd: boolean;
  target?: V2; limit: [number, number]; origin?: V2; down?: V2;
  frame: Omit<TurnFrame, 'curl'>; textures: WebGLTexture[]; paint: () => void;
 }
 interface FlatTurn {
  style: 'slide' | 'fade'; from: number; to: number; t: number; dur: number; fwd: boolean;
  A?: HTMLCanvasElement; B?: HTMLCanvasElement; ra: Rect; rb: Rect; paint: () => void;
 }
 type Turn = CurlTurn | FlatTurn;

 let root: HTMLDivElement | undefined = $state();
 let glCanvas: HTMLCanvasElement | undefined = $state();
 let flatCanvas: HTMLCanvasElement | undefined = $state();
 let bw = $state(0), bh = $state(0);
 const clampI = (i: number) => Math.max(0, Math.min(views.length - 1, i));
 let shown = $state(untrack(() => clampI(index)));
 /** Which overlay is up while a turn plays. */
 let mode = $state<'gl' | 'flat' | null>(null);
 /** Where the book's shadow falls during a curl. */
 let book = $state<Rect | null>(null);
 let gl: CurlGL | undefined, glTried = false;
 let cur: Turn | undefined;
 let goal = untrack(() => clampI(index));
 const queue: number[] = [];
 const PAPER = '#fbfaf7', PAPER_RGB: [number, number, number] = [251 / 255, 250 / 255, 247 / 255];

 const dpr = () => Math.min(2, window.devicePixelRatio || 1);
 /** Pixels per CSS pixel for a turn's pages and layers: the screen's own, up to about four million
  *  pixels for the whole box. A turn lasts half a second and the sharp page is back when it ends;
  *  at full size on a large Retina screen every frame, and the two pages uploaded for it, cost
  *  several times the work. */
 const MAX_TURN_PX = 4e6;
 const turnK = () => Math.min(dpr(), Math.sqrt(MAX_TURN_PX / Math.max(1, bw * bh)));
 function rectOf(i: number): Rect {
  const g = geometry(spec, views[clampI(i)].kind);
  if (pad !== undefined) {
   const w = Math.max(1, Math.min(bw - pad, (bh - pad) * g.w / g.h)), h = w * g.h / g.w;
   return {x: (bw - w) / 2, y: (bh - h) / 2, w, h};
  }
  const w = Math.max(1, Math.floor(Math.min(bw * margin, bh * margin * g.w / g.h))), h = Math.round(w * g.h / g.w);
  return {x: Math.round((bw - w) / 2), y: Math.round((bh - h) / 2), w, h};
 }
 const view = $derived(views[clampI(shown)]);
 const rect = $derived(bw && bh && view ? rectOf(shown) : undefined);

 /** A picture of one spread at its size on screen. */
 function snap(i: number, r: Rect): HTMLCanvasElement {
  const v = views[i], g = geometry(spec, v.kind), k = turnK();
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w * k)); c.height = Math.max(1, Math.round(r.h * k));
  const ctx = c.getContext('2d');
  const pick = (kind: 'proxy' | 'asset', id: string) => {const got = image(kind, id); if (!cached(kind, id)) waiting = true; return got as Source | undefined;};
  if (ctx) drawSpread(ctx, {spec, spread: v, scale: c.width / g.w, aspectOf: store.aspectOf, sizeOf: store.sizeOf,
   image: id => pick('proxy', id), asset: id => pick('asset', id)});
  return c;
 }
 /** Whether the pages of the turn under way still wait for a picture. Only then does a picture
  *  that arrives repaint them: repainting both pages at full size and uploading them again for
  *  every picture loaded anywhere (the neighbours' included) made turns stutter. */
 let waiting = false;

 // Start loading the neighbours' pictures so a turn shows them sharp.
 $effect(() => {
  const i = shown;
  untrack(() => {
   const c = document.createElement('canvas').getContext('2d');
   if (!c) return;
   for (const j of [i + 1, i - 1, i + 2]) if (views[j]) drawSpread(c, {spec, spread: views[j], scale: .001, aspectOf: store.aspectOf, sizeOf: store.sizeOf,
    image: id => image('proxy', id) as Source | undefined, asset: id => image('asset', id) as Source | undefined});
  });
 });
 // Pictures that arrive during a turn go straight onto the pages.
 $effect(() => {
  void images.tick;
  untrack(() => {if (cur && waiting) {waiting = false; cur.paint();}});
 });
 // Follow the page asked for.
 $effect(() => {
  const i = clampI(index);
  untrack(() => request(i));
 });
 // The overlays cover the whole box.
 $effect(() => {
  const k = turnK();
  for (const c of [glCanvas, flatCanvas]) if (c) {c.width = Math.max(1, Math.round(bw * k)); c.height = Math.max(1, Math.round(bh * k));}
 });

 function request(i: number) {
  if (i === goal) return;
  goal = i;
  if (cur) {queue.push(i); if (queue.length > 2) queue.splice(0, queue.length - 2); return;}
  begin(shown, i, false);
 }

 function begin(from: number, to: number, quick: boolean) {
  waiting = false;
  const style = playedStyle(only ?? prefs.style);
  if (style === 'none' || from === to || !bw || !views[from] || !views[to]) {shown = to; return;}
  if (style === 'curl') {
   const fwd = to > from, t = curlTurn(fwd ? from : to, fwd ? to : from);
   if (t) {
    t.phase = 'auto'; t.fwd = fwd; t.dur = quick ? .25 : .5;
    t.F = fwd ? {...t.C} : endOf(t.C);
    run(t);
    return;
   }
  }
  const ra = rectOf(from), rb = rectOf(to);
  const t: FlatTurn = {style: style === 'fade' ? 'fade' : 'slide', from, to, t: 0, fwd: to > from, ra, rb,
   dur: style === 'fade' ? (quick ? .18 : .3) : (quick ? .22 : .38), paint: () => {t.A = snap(from, ra); t.B = snap(to, rb);}};
  t.paint();
  run(t);
 }

 /** Sets up a curl between view lo and the next view hi; a missing side is blank paper (the ends of the book). */
 function curlTurn(lo: number | undefined, hi: number | undefined): CurlTurn | undefined {
  if (!glTried && glCanvas) {glTried = true; gl = CurlGL.create(glCanvas);}
  if (!gl || (lo === undefined && hi === undefined)) return undefined;
  const g = gl;
  const kind = (i?: number) => i === undefined ? 'spread' : views[i].kind;
  const spread = kind(lo) === 'spread' && kind(hi) === 'spread';
  if (!spread && (lo === undefined || hi === undefined)) return undefined;
  const textures: WebGLTexture[] = [];
  const tex = (i: number | undefined, r: Rect) => {
   if (i === undefined) return g.paper(PAPER);
   const t = g.texture(snap(i, r)); textures.push(t); return t;
  };
  let frame: CurlTurn['frame'], paint: () => void, W: number, H: number;
  if (spread) {
   const R = rectOf((lo ?? hi)!), G = geometry(spec, 'spread'), f = (G.fold ?? G.w / 2) / G.w;
   const fold = R.x + R.w * f;
   W = R.x + R.w - fold; H = R.h;
   const tl = tex(lo, R), th = tex(hi, R);
   frame = {width: bw, height: bh, paper: PAPER_RGB,
    sheet: {x: fold, y: R.y, w: W, h: H, front: {tex: tl, u0: f, u1: 1}, back: {tex: th, u0: f, u1: 0}, alpha: 1},
    under: [{x: R.x, y: R.y, w: fold - R.x, h: R.h, face: {tex: tl, u0: 0, u1: f}, outside: 1}, {x: fold, y: R.y, w: W, h: R.h, face: {tex: th, u0: f, u1: 1}, outside: 1}]};
   paint = () => {if (lo !== undefined) g.texture(snap(lo, R), tl); if (hi !== undefined) g.texture(snap(hi, R), th);};
   book = R;
  } else {
   const Rl = rectOf(lo!), Rh = rectOf(hi!);
   const tl = tex(lo, Rl), th = tex(hi, Rh);
   W = Rl.w; H = Rl.h;
   frame = {width: bw, height: bh, paper: PAPER_RGB,
    sheet: {x: Rl.x, y: Rl.y, w: W, h: H, front: {tex: tl, u0: 0, u1: 1}, alpha: 1},
    under: [{...Rh, face: {tex: th, u0: 0, u1: 1}, outside: 0}]};
   paint = () => {g.texture(snap(lo!, Rl), tl); g.texture(snap(hi!, Rh), th);};
   book = null;
  }
  const C = {x: W, y: H * .9};
  return {style: 'curl', lo, hi, spread, C, F: {...C}, vel: {x: 0, y: 0}, W, H, phase: 'auto', t: 0, dur: .5, fwd: true,
   limit: [hi === undefined ? 0 : lo === undefined ? .85 : 0, hi === undefined ? .15 : 1], frame, textures, paint};
 }

 const smooth = (a: number, b: number, x: number) => {const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t);};
 function drawCurl(t: CurlTurn) {
  if (!gl) return;
  const c = curlOf(t.C, t.F, t.W, t.H), p = c?.progress ?? 0;
  const f = t.frame;
  gl.draw({...f, width: bw, height: bh, curl: c,
   sheet: {...f.sheet, alpha: t.spread ? 1 : 1 - smooth(.7, 1, p)},
   under: t.spread ? f.under : f.under.map(q => ({...q, outside: smooth(0, .6, p)}))});
 }
 const ease = (x: number) => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
 function drawFlat(t: FlatTurn) {
  const ctx = flatCanvas?.getContext('2d');
  if (!ctx || !flatCanvas) return;
  const k = flatCanvas.width / Math.max(1, bw), e = ease(t.t);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, flatCanvas.width, flatCanvas.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 40 * k; ctx.shadowOffsetY = 14 * k;
  const put = (c: HTMLCanvasElement | undefined, r: Rect, dx: number, a: number) => {
   if (!c || a <= 0) return;
   ctx.globalAlpha = a; ctx.drawImage(c, r.x + dx, r.y, r.w, r.h);
  };
  if (t.style === 'slide') {
   const dist = (t.ra.w + t.rb.w) / 2 + 56, dir = t.fwd ? -1 : 1;
   put(t.A, t.ra, dir * e * dist, 1);
   put(t.B, t.rb, -dir * (1 - e) * dist, 1);
  } else {
   put(t.A, t.ra, 0, 1 - e);
   put(t.B, t.rb, 0, e);
  }
  ctx.globalAlpha = 1;
 }

 let raf = 0, last = 0;
 function run(t: Turn) {
  cur = t;
  if (t.style === 'curl') {drawCurl(t); mode = 'gl';} else {drawFlat(t); mode = 'flat'; book = null;}
  if (!raf) {last = performance.now(); raf = requestAnimationFrame(tick);}
 }
 function tick(now: number) {
  raf = 0;
  const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now;
  const t = cur;
  if (!t) return;
  if (t.style === 'curl') {
   if (t.phase === 'auto') {
    t.t = Math.min(1, t.t + dt / t.dur);
    t.F = constrain(autoPath(t.C, t.fwd ? t.t : 1 - t.t, t.H), t.C, t.H);
    drawCurl(t);
    if (t.t >= 1) {finish((t.fwd ? t.hi : t.lo)!); return;}
   } else if (t.phase === 'spring' && t.target) {
    const s = spring(t.F, t.vel, t.target, dt);
    t.F = s.pos; t.vel = s.vel;
    if (s.done) {
     t.F = {...t.target}; drawCurl(t);
     const end = t.target.x < 0;
     finish((end ? t.hi : t.lo)!, true);
     return;
    }
    drawCurl(t);
   }
  } else {
   t.t = Math.min(1, t.t + dt / t.dur);
   drawFlat(t);
   if (t.t >= 1) {finish(t.to); return;}
  }
  raf = requestAnimationFrame(tick);
 }
 function finish(arrived: number, byHand = false) {
  const t = cur;
  cur = undefined;
  if (t?.style === 'curl') for (const x of t.textures) gl?.drop(x);
  shown = arrived;
  if (byHand && arrived !== goal) {goal = arrived; queue.length = 0; onturn?.(arrived);}
  const next = queue.shift();
  if (next !== undefined && next !== shown) {begin(shown, next, true); if (cur) return;}
  // Keep the last frame up until the still picture has been drawn.
  requestAnimationFrame(() => {if (!cur) {mode = null; book = null;}});
 }

 // Turning by hand.
 let press: {x: number; y: number; zone: 'next' | 'prev' | null; drag: boolean; hist: {x: number; y: number; t: number}[]} | undefined;
 const at = (e: MouseEvent): V2 => {const b = root!.getBoundingClientRect(); return {x: e.clientX - b.left, y: e.clientY - b.top};};
 function zoneAt(p: V2): 'next' | 'prev' | null {
  if (!rect || !view || p.y < rect.y || p.y > rect.y + rect.h) return null;
  const g = geometry(spec, view.kind), page = g.fold !== undefined ? rect.w / 2 : rect.w, hot = .2 * page;
  if (p.x >= rect.x + rect.w - hot && p.x <= rect.x + rect.w + 16) return 'next';
  if (p.x <= rect.x + hot && p.x >= rect.x - 16) return 'prev';
  return null;
 }
 function step(d: number) {
  const i = clampI(goal + d);
  if (i !== goal) onturn?.(i);
 }
 function grab(zone: 'next' | 'prev', p: V2): boolean {
  if (playedStyle(only ?? prefs.style) !== 'curl') return false;
  const lo = zone === 'next' ? shown : shown > 0 ? shown - 1 : undefined;
  const hi = zone === 'next' ? (shown + 1 < views.length ? shown + 1 : undefined) : shown;
  const t = curlTurn(lo, hi);
  if (!t || !t.spread) {if (t) for (const x of t.textures) gl?.drop(x); return false;}
  t.C = {x: t.W, y: Math.max(0, Math.min(t.H, p.y - t.frame.sheet.y))};
  t.fwd = zone === 'next';
  t.origin = t.fwd ? {...t.C} : endOf(t.C);
  t.down = p; t.F = {...t.origin}; t.phase = 'drag';
  run(t);
  return true;
 }
 function follow(t: CurlTurn, p: V2) {
  const o = t.origin!, d = t.down!;
  let F = constrain({x: o.x + p.x - d.x, y: o.y + p.y - d.y}, t.C, t.H);
  // At the first and last page the sheet only lifts a little.
  const span = 2 * t.C.x, minX = t.C.x - span * t.limit[1], maxX = t.C.x - span * t.limit[0];
  if (F.x < minX || F.x > maxX) F = constrain({x: Math.max(minX, Math.min(maxX, F.x)), y: F.y}, t.C, t.H);
  t.F = F;
  drawCurl(t);
 }
 function down(e: PointerEvent) {
  if (!interactive || e.button > 0 || !root) return;
  const p = at(e);
  press = {...p, zone: cur ? null : zoneAt(p), drag: false, hist: [{...p, t: e.timeStamp}]};
  root.setPointerCapture?.(e.pointerId);
 }
 function move(e: PointerEvent) {
  if (!press) return;
  const p = at(e);
  press.hist.push({...p, t: e.timeStamp});
  if (press.hist.length > 8) press.hist.shift();
  if (!press.drag) {
   if (Math.hypot(p.x - press.x, p.y - press.y) < 4 || !press.zone || cur) return;
   press.drag = grab(press.zone, press);
   if (!press.drag) {press.zone = null; return;}
  }
  if (cur?.style === 'curl' && cur.phase === 'drag') follow(cur, p);
 }
 function up(e: PointerEvent) {
  const pr = press;
  press = undefined;
  if (!pr) return;
  const p = at(e);
  if (pr.drag && cur?.style === 'curl' && cur.phase === 'drag') {
   const t = cur, h = pr.hist.filter(x => e.timeStamp - x.t < 100), a = h[0] ?? pr.hist[0];
   const dt = Math.max(.008, (e.timeStamp - a.t) / 1000);
   t.vel = {x: (p.x - a.x) / dt, y: (p.y - a.y) / dt};
   const toEnd = t.hi !== undefined && (t.lo === undefined || commits(curlOf(t.C, t.F, t.W, t.H), t.vel, t.C));
   t.target = toEnd ? endOf(t.C) : {...t.C};
   t.phase = 'spring';
   if (!raf) {last = performance.now(); raf = requestAnimationFrame(tick);}
   return;
  }
  const dx = p.x - pr.x, dy = p.y - pr.y;
  if (Math.hypot(dx, dy) < 4) {if (pr.zone) step(pr.zone === 'next' ? 1 : -1); return;}
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
 }

 // Tell the page around when a turn covers it.
 $effect(() => {
  const busy = mode !== null;
  untrack(() => onbusy?.(busy));
 });
 onMount(() => () => {
  if (raf) cancelAnimationFrame(raf);
  if (cur?.style === 'curl') for (const x of cur.textures) gl?.drop(x);
  cur = undefined;
  gl?.dispose(); gl = undefined;
  if (mode) onbusy?.(false);
 });
 /** A double-click on a page edge turns two pages; it is not meant for the window around. */
 function dbl(e: MouseEvent) { if (interactive && zoneAt(at(e))) e.stopPropagation(); }
</script>

<div class="turn" role="presentation" bind:this={root} bind:clientWidth={bw} bind:clientHeight={bh} class:interactive
 onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => press = undefined} ondblclick={dbl}
 data-turn={mode ?? 'still'} data-shown={shown}>
 {#if book}<div class="turn-book {cls}" style:left="{book.x}px" style:top="{book.y}px" style:width="{book.w}px" style:height="{book.h}px"></div>{/if}
 {#if still && rect && view}
  <div class="turn-still" style:left="{rect.x}px" style:top="{rect.y}px" style:visibility={mode ? 'hidden' : 'visible'}>
   {#key view.id}<SpreadCanvas spec={spec} spread={view} width={rect.w} quality="proxy" cls={cls}/>{/key}
  </div>
 {/if}
 <canvas bind:this={glCanvas} class="turn-layer" style:visibility={mode === 'gl' ? 'visible' : 'hidden'}></canvas>
 <canvas bind:this={flatCanvas} class="turn-layer" style:visibility={mode === 'flat' ? 'visible' : 'hidden'}></canvas>
</div>
