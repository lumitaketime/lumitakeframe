<script lang="ts">
 // An Instagram post as one long strip, the way seamless-carousel editors show it: every slide side
 // by side; photos, text and elements placed freely and free to run across the seams. Each item still
 // belongs to the slide holding its centre (see strip.ts). The slide being edited follows the
 // selection, so the side panel, the properties and the timeline stay in step with the strip.
 // Ready-made layouts (版型) add a slide, or two joined across the seam, with empty frames: a "+"
 // in each frame picks its photo, or "Fill for me" fills them all.
 import {onMount, tick} from 'svelte';
 import type {Block, Decor, Item, Leaf, Rect, SocialSettings, Spread, TextItem} from '../model.ts';
 import {cloneFresh, text as makeText, uid} from '../model.ts';
 import {blockLayout, contains, freeze, leaves, placePhoto, rebalance, removeLeaf, replacePhoto, type Cell} from '../layout.ts';
 import {drawSpread, type Source} from '../render.ts';
 import {geometry} from '../units.ts';
 import {image, images, thumbUrls} from '../cache.svelte.ts';
 import {store} from '../store.svelte.ts';
 import {dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {sortPhotos, spreadPhotos} from '../autodesign.ts';
 import {layoutContext} from '../actions.ts';
 import {relayout, takeOut} from '../timeline.ts';
 import {applyPair, applySlide, autoLayout, healPairs, MAX_SLIDES, pageOf, pairAt, SOCIAL_BACKGROUNDS, SOCIAL_RATIOS, splitPair} from '../social.ts';
 import {bestPreset, fitInside, getPreset, minePresets, PRESETS, presetLayout, presetSlots, removeMine, saveMine, shapeOf, takesPhotoShape, type Preset} from '../presets.ts';
 import {setBackground, setRatio} from '../post.ts';
 import {alignIn, bounds, distribute, dropBlocks, fitToPhoto, markFree, onStrip, ownerOf, rehome, slideMargin, slideView, snapGuides, snapSpan, type Align} from '../strip.ts';
 import Icon from './Icon.svelte';
 import {coach, hasSeen, startTour} from '../coach.svelte.ts';

 let {onoverview, onpreview, oneditnote}: {onoverview?: () => void; onpreview?: () => void; oneditnote?: (id: string) => void} = $props();

 const design = $derived(store.design!);
 const spreads = $derived(design.spreads);
 const n = $derived(spreads.length);
 const g = $derived(geometry(design.spec, 'single'));
 const W = $derived(g.w), H = $derived(g.h);

 let host: HTMLDivElement | undefined = $state();
 let stripEl: HTMLDivElement | undefined = $state();
 let box = $state({w: 900, h: 600});
 let zoom = $state(1);
 const fitK = $derived(Math.max(.4, Math.min((box.h - 150) / H, (box.w - 150) / W)));
 const k = $derived(fitK * zoom);
 const sw = $derived(W * k), sh = $derived(H * k);
 /** Room before the first and after the last slide, so any slide can sit in the middle of the view. */
 const pad = $derived(Math.max(76, (box.w - sw) / 2));
 const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

 /** Snapping to slide edges, margins, centres and other items; ⌥ while dragging skips it. */
 const SNAP = 'album-strip-snap';
 let magnet = $state((() => {try {return localStorage.getItem(SNAP) !== 'off';} catch {return true;}})());
 function toggleMagnet() {
  magnet = !magnet;
  try {localStorage.setItem(SNAP, magnet ? 'on' : 'off');} catch {/* optional */}
 }

 // ---- Items and selection ----
 /** Which slide holds each item. */
 const where = $derived.by(() => {
  const m = new Map<string, number>();
  spreads.forEach((s, i) => {for (const it of s.items) m.set(it.id, i);});
  return m;
 });
 function find(id: string): {i: number; it: Item} | undefined {
  const i = where.get(id);
  const it = i === undefined ? undefined : spreads[i]?.items.find(x => x.id === id);
  return it && i !== undefined ? {i, it} : undefined;
 }
 const selId = $derived.by(() => {const s = store.selection; return !s ? null : s.t === 'leaf' ? s.block : s.t === 'print' || s.t === 'slide' ? null : s.id;});
 /** Several items picked with ⇧ or in multi-select mode; the single selection lives in the store. */
 let multi = $state<string[]>([]);
 let multiMode = $state(false);
 const picked = $derived(multi.length ? multi.filter(id => where.has(id)) : selId && where.has(selId) ? [selId] : []);
 const single = $derived(picked.length === 1 ? find(picked[0]) : undefined);
 const selBlock = $derived(single?.it.t === 'block' ? single.it : undefined);
 const selLeaf = $derived.by(() => {
  const s = store.selection, b = selBlock;
  if (!b) return undefined;
  const ls = leaves(b.root);
  return (s?.t === 'leaf' ? ls.find(l => l.id === s.leaf) : undefined) ?? ls[0];
 });
 const selText = $derived(single?.it.t === 'text' ? single.it : undefined);
 const selDecor = $derived(single?.it.t === 'decor' ? single.it : undefined);

 /** The slide being edited, without scrolling the strip to it. */
 let known = -99;
 function setCurrent(i: number) {
  known = i;
  if (store.spreadIndex !== i) store.spreadIndex = i;
 }
 function selectItem(i: number, it: Item, cell?: Cell) {
  setCurrent(i);
  if (it.t === 'block') {
   const l = cell?.leaf ?? leaves(it.root)[0];
   store.selection = l ? {t: 'leaf', block: it.id, leaf: l.id} : {t: 'block', id: it.id};
  } else store.selection = it.t === 'text' ? {t: 'text', id: it.id} : {t: 'decor', id: it.id};
 }
 function clearSelection() { multi = []; store.selection = null; }

 // ---- Drawing ----
 /** The slides as drawn: a layout hovered in the side panel shows in place of a slide's own items. */
 const shown = $derived.by(() => {
  const pa = store.previewAt, pv = store.preview;
  if (!pa && !pv) return spreads;
  return spreads.map((s, j) => {
   const own = pa?.[j] ?? (pv && j === store.spreadIndex ? pv : undefined);
   return own ? {...s, items: own} : s;
  });
 });
 let cropping = $state<string | null>(null);
 let editing = $state<string | null>(null);

 /** Draws slide i with what its neighbours carry across the seams. Runs again when anything it reads changes. */
 function paint(el: HTMLCanvasElement, i: number) {
  void images.tick;
  const s = shown[i];
  if (!s) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(sw * dpr), h = Math.round(sh * dpr);
  if (el.width !== w || el.height !== h) {el.width = w; el.height = h;}
  const ctx = el.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  const scale = w / W;
  drawSpread(ctx, {
   spec: design.spec, spread: {...s, items: slideView(shown, i, W)}, scale, aspectOf: store.aspectOf, sizeOf: store.sizeOf,
   image: id => image('proxy', id) as Source | undefined, asset: id => image('asset', id) as Source | undefined,
   hide: editing ? new Set([editing]) : undefined,
  });
  if (cropping) cropGhost(ctx, i, scale);
 }
 function cropCell(): {i: number; b: Block; cell: Cell} | undefined {
  if (!cropping) return undefined;
  for (let i = 0; i < n; i++) for (const it of spreads[i].items) if (it.t === 'block') {
   const cell = blockLayout(it, store.aspectOf).cells.find(c => c.leaf.id === cropping);
   if (cell) return {i, b: it, cell};
  }
  return undefined;
 }
 /** While cropping: everything dimmed, the whole photo faint around its frame. */
 function cropGhost(ctx: CanvasRenderingContext2D, i: number, scale: number) {
  const c = cropCell();
  ctx.save(); ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(16,16,20,.55)'; ctx.fillRect(0, 0, W, H);
  const img = c && image('proxy', c.cell.leaf.photo);
  if (c && img) {
   ctx.translate((c.i - i) * W, 0);
   const size = store.sizeOf(c.cell.leaf.photo), p = placePhoto(c.cell, c.cell.leaf, size.w, size.h, c.b.fill, c.b.align, c.b.valign), d = p.dest;
   const draw = () => {ctx.save(); if (c.cell.leaf.flip) {ctx.translate(d.x * 2 + d.w, 0); ctx.scale(-1, 1);} ctx.drawImage(img, d.x, d.y, d.w, d.h); ctx.restore();};
   ctx.globalAlpha = .38; draw(); ctx.globalAlpha = 1;
   ctx.beginPath(); ctx.rect(p.clip.x, p.clip.y, p.clip.w, p.clip.h); ctx.clip(); draw();
  }
  ctx.restore();
 }

 // ---- Scrolling ----
 function reveal(i: number, smooth: boolean) {
  if (!host) return;
  const left = pad + i * sw, vw = host.clientWidth, view = host.scrollLeft;
  if (left >= view + 8 && left + sw <= view + vw - 8) return;
  host.scrollTo({left: left + sw / 2 - vw / 2, behavior: smooth && !calm ? 'smooth' : 'auto'});
 }
 function centre(i: number) { host?.scrollTo({left: pad + i * sw + sw / 2 - host.clientWidth / 2}); }
 // A slide chosen elsewhere (timeline, panel, arrows) scrolls into view.
 $effect(() => {
  const i = store.spreadIndex;
  if (!host || i === known) return;
  const first = known === -99;
  known = i;
  if (first) requestAnimationFrame(() => centre(i)); else reveal(i, true);
 });
 // Zooming and resizing keep the slide being edited in the middle.
 let lastK = 0;
 $effect(() => {
  const kk = k;
  if (!host) return;
  if (lastK && Math.abs(kk - lastK) > 1e-6) void tick().then(() => centre(store.spreadIndex));
  lastK = kk;
 });
 let scrollTimer: ReturnType<typeof setTimeout> | undefined;
 /** After scrolling stops, the slide in the middle becomes the one being edited once the old one is mostly out of view. */
 function scrolled() {
  scrollX = host?.scrollLeft ?? 0;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
   if (!host || action || store.selection || multi.length || cropping) return;
   const vw = host.clientWidth, view = host.scrollLeft, left = pad + store.spreadIndex * sw;
   const visible = Math.max(0, Math.min(left + sw, view + vw) - Math.max(left, view)) / sw;
   if (visible >= .5) return;
   setCurrent(Math.max(0, Math.min(n - 1, Math.floor((view + vw / 2 - pad) / sw))));
  }, 150);
 }
 function edgeScroll(clientX: number) {
  if (!host) return;
  const r = host.getBoundingClientRect(), edge = 56;
  if (clientX < r.left + edge) host.scrollLeft -= 16;
  else if (clientX > r.right - edge) host.scrollLeft += 16;
 }
 function zoomBy(f: number) { zoom = Math.max(.35, Math.min(3, zoom * f)); }

 // ---- Pointer ----
 function at(e: {clientX: number; clientY: number}) {
  const r = stripEl!.getBoundingClientRect();
  return {x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k};
 }
 interface Hit { i: number; it: Item; cell?: Cell }
 /** The item under a point of the strip: later slides lie on top of earlier ones, later items on top within a slide. */
 function hit(x: number, y: number): Hit | undefined {
  const c = Math.floor(x / W);
  for (let i = Math.min(n - 1, c + 2); i >= Math.max(0, c - 2); i--) {
   const items = spreads[i].items, lx = x - i * W;
   for (let j = items.length - 1; j >= 0; j--) {
    const it = items[j];
    if (!contains(it, lx, y)) continue;
    if (it.t !== 'block') return {i, it};
    return {i, it, cell: blockLayout(it, store.aspectOf).cells.find(cc => contains(cc, lx, y))};
   }
  }
  return undefined;
 }
 type Guides = {xs: number[]; ys: number[]};
 type Action =
  | {type: 'move'; ids: string[]; x0: Map<string, number>; y0: Map<string, number>; sx: number; sy: number; box: Rect; guides: Guides; moved: boolean; touched: Set<number>}
  | {type: 'resize'; id: string; slide: number; handle: string; sx: number; sy: number; r0: Rect; guides: Guides}
  | {type: 'pan'; leaf: Leaf; ox: number; oy: number; last: {x: number; y: number}}
  | {type: 'scroll'; sx: number; left: number};
 let action = $state.raw<Action | null>(null);
 let snaps = $state<{x: number[]; y: number[]}>({x: [], y: []});
 const others = (skip: string[]) => spreads.flatMap((s, i) => s.items.filter(it => !skip.includes(it.id)).map(it => onStrip(i, it, W)));

 function startMove(ids: string[], x: number, y: number) {
  const x0 = new Map<string, number>(), y0 = new Map<string, number>(), rs: Rect[] = [], touched = new Set<number>();
  for (const id of ids) {
   const f = find(id);
   if (!f) continue;
   const r = onStrip(f.i, f.it, W);
   x0.set(id, r.x); y0.set(id, r.y); rs.push(r); touched.add(f.i);
  }
  if (!rs.length) return;
  action = {type: 'move', ids, x0, y0, sx: x, sy: y, box: bounds(rs), guides: snapGuides(n, W, H, others(ids)), moved: false, touched};
 }
 function capture(e: PointerEvent) { (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId); }

 function down(e: PointerEvent) {
  if (e.button !== 0 || !stripEl) return;
  pop = null; slideMenu = null;
  const {x, y} = at(e);
  if (cropping) {
   const c = cropCell();
   if (c && contains(onStrip(c.i, c.cell, W), x, y)) {
    const size = store.sizeOf(c.cell.leaf.photo), p = placePhoto(c.cell, c.cell.leaf, size.w, size.h, c.b.fill);
    action = {type: 'pan', leaf: c.cell.leaf, ox: p.dest.w - p.clip.w, oy: p.dest.h - p.clip.h, last: {x, y}};
    capture(e); return;
   }
   stopCrop();
  }
  if (editing) {editing = null; store.commit();}
  const h = hit(x, y);
  if (!h) {
   clearSelection();
   if (x >= 0 && x <= n * W) setCurrent(Math.max(0, Math.min(n - 1, Math.floor(x / W))));
   // On touch, dragging empty space scrolls the strip.
   if (e.pointerType === 'touch' && host) {action = {type: 'scroll', sx: e.clientX, left: host.scrollLeft}; capture(e);}
   return;
  }
  if (e.shiftKey || multiMode) {
   const base = multi.length ? multi : selId ? [selId] : [];
   const next = base.includes(h.it.id) ? base.filter(id => id !== h.it.id) : [...base, h.it.id];
   if (next.length === 1) {const f = find(next[0]); multi = []; if (f) selectItem(f.i, f.it, f.it === h.it ? h.cell : undefined);}
   else {multi = next; store.selection = null; setCurrent(h.i);}
   if (next.includes(h.it.id)) {startMove(next, x, y); capture(e);}
   return;
  }
  if (!picked.includes(h.it.id) || picked.length === 1) {multi = []; selectItem(h.i, h.it, h.cell);}
  startMove(picked.includes(h.it.id) ? picked : [h.it.id], x, y);
  capture(e);
 }
 function move(e: PointerEvent) {
  const a = action;
  if (!a) return;
  if (a.type === 'scroll') {if (host) host.scrollLeft = a.left - (e.clientX - a.sx); return;}
  const {x, y} = at(e), reach = 6 / k, free = !magnet || e.altKey;
  if (a.type === 'move') {
   let dx = x - a.sx, dy = y - a.sy;
   if (!a.moved && Math.hypot(dx, dy) * k < 4) return;
   a.moved = true;
   let lx: number[] = [], ly: number[] = [];
   if (!free) {
    const sx = snapSpan(a.box.x + dx, a.box.w, a.guides.xs, reach), sy = snapSpan(a.box.y + dy, a.box.h, a.guides.ys, reach);
    dx = sx.v - a.box.x; dy = sy.v - a.box.y;
    if (sx.line !== undefined) lx = [sx.line];
    if (sy.line !== undefined) ly = [sy.line];
   }
   // The group's centre stays on the strip.
   const cx = a.box.x + a.box.w / 2;
   dx = Math.max(-cx, Math.min(n * W - cx, dx));
   for (const id of a.ids) {
    const f = find(id);
    if (f) {f.it.x = a.x0.get(id)! + dx - f.i * W; f.it.y = a.y0.get(id)! + dy;}
   }
   // An item whose centre crossed a seam moves to that slide right away, so it can travel the whole strip.
   if (a.ids.some(id => {const f = find(id); return !!f && ownerOf(f.it.x, f.it.w, f.i, n, W) !== f.i;})) {
    rehome(spreads, W);
    for (const id of a.ids) {const i = where.get(id); if (i !== undefined) a.touched.add(i);}
    if (a.ids.length === 1 && store.selection) setCurrent(where.get(a.ids[0]) ?? store.spreadIndex);
   }
   snaps = {x: lx, y: ly};
   edgeScroll(e.clientX);
  } else if (a.type === 'resize') {
   const f = find(a.id);
   if (!f) return;
   const it = f.it, r = a.r0, hd = a.handle, off = a.slide * W;
   let dx = x - a.sx, dy = y - a.sy;
   const lx: number[] = [], ly: number[] = [];
   if (!free) {
    const edge = (v: number, lines: number[], out: number[]) => {const s = snapSpan(v, 0, lines, reach); if (s.line !== undefined) out.push(s.line); return s.v - v;};
    if (hd.includes('l')) dx += edge(off + r.x + dx, a.guides.xs, lx);
    if (hd.includes('r')) dx += edge(off + r.x + r.w + dx, a.guides.xs, lx);
    if (hd.includes('t')) dy += edge(r.y + dy, a.guides.ys, ly);
    if (hd.includes('b')) dy += edge(r.y + r.h + dy, a.guides.ys, ly);
   }
   let nx = r.x, ny = r.y, nw = r.w, nh = r.h;
   if (hd.includes('l')) {nx = r.x + dx; nw = r.w - dx;}
   if (hd.includes('r')) nw = r.w + dx;
   if (hd.includes('t')) {ny = r.y + dy; nh = r.h - dy;}
   if (hd.includes('b')) nh = r.h + dy;
   // Corners scale a photo or element without changing its shape (⇧ frees them); sides crop.
   const corner = hd.length === 2;
   if (it.t === 'decor' || (corner && (it.t === 'block' ? !e.shiftKey : e.shiftKey))) {
    const s = corner ? (Math.abs(nw / r.w - 1) > Math.abs(nh / r.h - 1) ? nw / r.w : nh / r.h) : hd === 'l' || hd === 'r' ? nw / r.w : nh / r.h;
    nw = r.w * s; nh = r.h * s;
    nx = hd.includes('l') ? r.x + r.w - nw : hd.includes('r') ? r.x : r.x + (r.w - nw) / 2;
    ny = hd.includes('t') ? r.y + r.h - nh : hd.includes('b') ? r.y : r.y + (r.h - nh) / 2;
    lx.length = 0; ly.length = 0;
   }
   if (nw >= 6 && nh >= 6) Object.assign(it, {x: nx, y: ny, w: nw, h: nh});
   snaps = {x: lx, y: ly};
  } else if (a.type === 'pan') {
   const dx = x - a.last.x, dy = y - a.last.y;
   a.last = {x, y};
   const l = a.leaf;
   if (a.ox > .01) l.cx = Math.max(0, Math.min(1, l.cx - (l.flip ? -dx : dx) / a.ox));
   if (a.oy > .01) l.cy = Math.max(0, Math.min(1, l.cy - dy / a.oy));
  }
 }
 function up() {
  const a = action;
  action = null; snaps = {x: [], y: []};
  if (!a) return;
  if (a.type === 'move') {
   if (!a.moved) return;
   rehome(spreads, W);
   for (const id of a.ids) {const i = where.get(id); if (i !== undefined) a.touched.add(i);}
   for (const i of a.touched) if (spreads[i]) markFree(spreads[i]);
   if (a.ids.length === 1 && store.selection) setCurrent(where.get(a.ids[0]) ?? store.spreadIndex);
   store.commit();
  } else if (a.type === 'resize') {
   rehome(spreads, W);
   const i = where.get(a.id);
   if (spreads[a.slide]) markFree(spreads[a.slide]);
   if (i !== undefined) {markFree(spreads[i]); if (store.selection) setCurrent(i);}
   store.commit();
  } else if (a.type === 'pan') store.commit();
 }
 function handleDown(e: PointerEvent, handle: string) {
  e.stopPropagation();
  const f = single;
  if (!f || e.button !== 0) return;
  const {x, y} = at(e);
  if (f.it.t === 'block' && !f.it.fill) freeze(f.it, store.aspectOf);
  action = {type: 'resize', id: f.it.id, slide: f.i, handle, sx: x, sy: y, r0: {x: f.it.x, y: f.it.y, w: f.it.w, h: f.it.h}, guides: snapGuides(n, W, H, others([f.it.id]))};
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
 }
 function dbl(e: MouseEvent) {
  const {x, y} = at(e);
  const h = hit(x, y);
  if (!h) return;
  if (h.it.t === 'text') {multi = []; selectItem(h.i, h.it); editing = h.it.id; return;}
  if (h.it.t === 'block' && h.cell) {multi = []; selectItem(h.i, h.it, h.cell); startCrop(h.cell.leaf.id);}
 }
 let wheelTimer: ReturnType<typeof setTimeout> | undefined;
 function wheel(e: WheelEvent) {
  if (cropping) {
   e.preventDefault();
   const c = cropCell();
   if (c) c.cell.leaf.zoom = Math.max(1, Math.min(6, c.cell.leaf.zoom * (1 - e.deltaY * .0015)));
   clearTimeout(wheelTimer); wheelTimer = setTimeout(() => store.commit(), 400);
   return;
  }
  if (e.ctrlKey || e.metaKey) {e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.08 : 1 / 1.08); return;}
  // A mouse wheel scrolls the strip sideways.
  if (host && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {e.preventDefault(); host.scrollLeft += e.deltaY;}
 }

 export function startCrop(leafId: string) {
  for (const s of spreads) for (const it of s.items) if (it.t === 'block' && !it.fill && leaves(it.root).some(l => l.id === leafId)) store.edit(() => freeze(it, store.aspectOf));
  cropping = leafId; pop = null;
 }
 export function stopCrop() { if (cropping) {cropping = null; store.commit();} }
 export function addText() {
  const i = Math.max(0, Math.min(n - 1, store.spreadIndex));
  const it = makeText({x: W * .12, y: H * .44, w: W * .76, h: 14}, t('雙擊編輯文字', 'Double-click to edit'), {size: 20});
  store.edit(() => spreads[i].items.push(it));
  multi = []; setCurrent(i); store.selection = {t: 'text', id: it.id};
  reveal(i, true);
 }

 // ---- Dropping photos and elements ----
 type Drop =
  | {kind: 'bg'; i: number}
  | {kind: 'decor'; i: number; r: Rect}
  | {kind: 'replace'; i: number; b: Block; cell: Cell}
  | {kind: 'layout'; i: number; append: boolean}
  | {kind: 'fill'; leaf: string; rects: Rect[]}
  | {kind: 'place'; frames: {slide: number; block: Block}[]};
 let feedback = $state<{rects: Rect[]; swap?: Rect; label: string; at: {x: number; y: number}} | null>(null);
 function analyse(x: number, y: number, p: DragPayload): Drop | undefined {
  const slide = Math.max(0, Math.min(n - 1, Math.floor(x / W)));
  if (p.asset?.kind === 'background') return {kind: 'bg', i: slide};
  if (p.asset) {
   const asset = store.project!.assets.find(s => s.id === p.asset!.id);
   const ar = asset?.width && asset.height ? asset.width / asset.height : 1, w = W * .4, h = w / ar;
   return {kind: 'decor', i: slide, r: {x: x - slide * W - w / 2, y: y - h / 2, w, h}};
  }
  if (!p.photos.length || p.from) return undefined;
  const h = hit(x, y);
  // Empty frames fill first: the one under the pointer and the ones after it, or the slide's own.
  const fillFrom = (at: number): Drop => ({kind: 'fill', leaf: holes[at].l.id, rects: holes.slice(at, at + p.photos.length).map(o => o.r)});
  if (h?.it.t === 'block' && h.cell && !h.cell.leaf.photo) {const at = holes.findIndex(o => o.l.id === h.cell!.leaf.id); if (at >= 0) return fillFrom(at);}
  if (h?.it.t === 'block' && h.cell && p.photos.length === 1) return {kind: 'replace', i: h.i, b: h.it, cell: h.cell};
  if (x > n * W) return n < MAX_SLIDES ? {kind: 'layout', i: n, append: true} : undefined;
  const target = spreads[slide], u = unitOf(slide), own = holes.findIndex(o => o.i >= u[0] && o.i <= u[1]);
  if (own >= 0) return fillFrom(own);
  if (!spreadPhotos(target).length && !target.slide?.pair) return {kind: 'layout', i: slide, append: false};
  return {kind: 'place', frames: dropBlocks(p.photos, x, y, n, W, H, store.aspectOf, store.user.defaults)};
 }
 const slideRect = (i: number): Rect => ({x: i * W, y: 0, w: W, h: H});
 function over(cx: number, cy: number, p: DragPayload) {
  edgeScroll(cx);
  const {x, y} = at({clientX: cx, clientY: cy});
  const a = analyse(x, y, p);
  if (!a) {feedback = null; return false;}
  // The label sits under the target, or above it near the bottom, clear of the photo being dragged.
  const show = (rects: Rect[], label: string, swap?: Rect) => {
   const r = swap ?? rects[0], below = r.y + r.h + 7;
   const small = r.h < H * .9;
   feedback = {rects, swap, label, at: {x: r.x + r.w / 2, y: !small ? y + 22 / k : below < H - 4 ? below : Math.max(5, r.y - 7)}};
  };
  if (a.kind === 'bg') show([slideRect(a.i)], t(`設為第 ${a.i + 1} 張的背景`, `Background of slide ${a.i + 1}`));
  else if (a.kind === 'decor') show([onStrip(a.i, a.r, W)], t('放上裝飾', 'Place element'));
  else if (a.kind === 'replace') show([], t('替換這張', 'Replace this photo'), onStrip(a.i, a.cell, W));
  else if (a.kind === 'layout') show([a.append ? {x: n * W + W * .06, y: H * .1, w: W * .5, h: H * .8} : slideRect(a.i)], a.append ? t('新增一張', 'New slide') : t(`排進第 ${a.i + 1} 張`, `Lay out on slide ${a.i + 1}`));
  else if (a.kind === 'fill') show(a.rects, a.rects.length > 1 ? t(`放進 ${a.rects.length} 個空框`, `Into ${a.rects.length} empty frames`) : t('放進這個框', 'Into this frame'));
  else show(a.frames.map(f => onStrip(f.slide, f.block, W)), p.photos.length > 1 ? t(`放 ${p.photos.length} 張在這裡`, `Place ${p.photos.length} photos here`) : t('放在這裡', 'Place here'));
  return true;
 }
 function drop(cx: number, cy: number, p: DragPayload) {
  feedback = null;
  const {x, y} = at({clientX: cx, clientY: cy});
  const a = analyse(x, y, p);
  if (!a) return;
  // Photos dragged from another slide on the timeline move here rather than appearing twice.
  const fromTimeline = (keep: number) => {
   if (p.origin !== 'timeline' || p.asset) return;
   takeOut(design, keep, p.photos, layoutContext());
   const sp = spreads[keep];
   for (const it of sp.items.slice()) if (it.t === 'block') for (const l of leaves(it.root)) if (p.photos.includes(l.photo) && !removeLeaf(it, l.id)) sp.items = sp.items.filter(x => x !== it);
  };
  let select: {i: number; it: Item} | undefined, left = 0;
  store.edit(() => {
   if (a.kind === 'bg') {spreads[a.i].bg = {...spreads[a.i].bg, asset: p.asset!.id}; return;}
   if (a.kind === 'decor') {
    const d: Decor = {t: 'decor', id: uid(), asset: p.asset!.id, ...a.r, opacity: 1};
    spreads[a.i].items.push(d); select = {i: a.i, it: d};
    return;
   }
   if (a.kind === 'replace') {
    fromTimeline(a.i);
    replacePhoto(a.cell.leaf, p.photos[0]);
    select = {i: a.i, it: a.b};
    return;
   }
   if (a.kind === 'fill') {
    const first = holes.find(o => o.l.id === a.leaf);
    if (!first) return;
    fromTimeline(first.i);
    // Taking photos off other slides may have laid them out again: find the frames afresh.
    const start = Math.max(0, holes.findIndex(o => o.l.id === a.leaf));
    const list = holes.slice(start, start + p.photos.length);
    list.forEach((o, j) => putPhoto(o.i, o.b, o.l, p.photos[j]));
    if (list[0]) select = {i: list[0].i, it: list[0].b};
    if (p.photos.length > list.length) left = p.photos.length - list.length;
    return;
   }
   if (a.kind === 'layout') {
    if (a.append) store.addSpread(n, 'single');
    fromTimeline(a.i);
    relayout(spreads[a.i], p.photos, layoutContext(), a.i + 1);
    healPairs(design.spreads, design.spec, store.aspectOf, store.user.defaults);
    const b = spreads[a.i].items.find(it => it.t === 'block');
    if (b) select = {i: a.i, it: b};
    return;
   }
   const keep = a.frames[0]?.slide ?? 0;
   fromTimeline(keep);
   for (const f of a.frames) {spreads[f.slide].items.push(f.block); markFree(spreads[f.slide]);}
   if (a.frames[0]) select = {i: a.frames[0].slide, it: a.frames[0].block};
  });
  if (select) {multi = []; selectItem(select.i, select.it);}
  if (left) store.notify(t(`空框不夠，還有 ${left} 張沒有放進去。`, `Not enough empty frames; ${left} photos were not placed.`));
 }

 // ---- Actions on the selection ----
 let pop = $state<null | 'replace' | 'position' | 'style' | 'layers' | 'align' | 'add' | 'bg' | 'ratio' | 'presets' | 'fill'>(null);
 let slideMenu = $state<number | null>(null);
 const togglePop = (p: NonNullable<typeof pop>) => {pop = pop === p ? null : p; slideMenu = null;};
 /** Moves items to their slides after a change, marks those slides as arranged by hand and records the step. */
 function settle(ids: string[], slides: number[] = []) {
  rehome(spreads, W);
  const touched = new Set(slides);
  for (const id of ids) {const i = where.get(id); if (i !== undefined) touched.add(i);}
  for (const i of touched) if (spreads[i]) markFree(spreads[i]);
  if (ids.length === 1 && store.selection) setCurrent(where.get(ids[0]) ?? store.spreadIndex);
  store.commit();
 }
 function nudge(dx: number, dy: number) {
  const ids = picked, from: number[] = [];
  for (const id of ids) {const f = find(id); if (f) {f.it.x += dx; f.it.y += dy; from.push(f.i);}}
  settle(ids, from);
 }
 function removePicked() {
  const ids = picked, s = store.selection;
  if (!ids.length) return;
  store.edit(() => {
   for (const id of ids) {
    const f = find(id);
    if (!f) continue;
    const sp = spreads[f.i];
    // One photo of a group of several leaves the rest of the group.
    if (ids.length === 1 && f.it.t === 'block' && s?.t === 'leaf' && leaves(f.it.root).length > 1) {removeLeaf(f.it, s.leaf); rebalance(f.it, store.aspectOf, false);}
    else sp.items = sp.items.filter(it => it.id !== id);
    if (f.it.t === 'block') markFree(sp);
   }
  });
  clearSelection();
 }
 function duplicatePicked() {
  const ids = picked, made: {i: number; it: Item}[] = [];
  store.edit(() => {
   for (const id of ids) {
    const f = find(id);
    if (!f) continue;
    const copy = cloneFresh($state.snapshot(f.it) as Item);
    copy.x += 5; copy.y += 5;
    spreads[f.i].items.push(copy);
    made.push({i: f.i, it: copy});
    if (copy.t === 'block') markFree(spreads[f.i]);
   }
  });
  if (made.length === 1) {multi = []; selectItem(made[0].i, made[0].it);}
  else if (made.length) {multi = made.map(m => m.it.id); store.selection = null;}
 }
 function flipPhoto() { const l = selLeaf; if (l) store.edit(() => {l.flip = !l.flip;}); }
 function layer(to: 'top' | 'up' | 'down' | 'bottom') {
  const f = single;
  if (!f) return;
  const list = spreads[f.i].items, j = list.indexOf(f.it);
  if (j < 0) return;
  const next = list.filter(it => it !== f.it);
  const at = to === 'top' ? next.length : to === 'bottom' ? 0 : to === 'up' ? Math.min(next.length, j + 1) : Math.max(0, j - 1);
  next.splice(at, 0, f.it);
  store.edit(() => {spreads[f.i].items = next;});
 }
 function alignSlide(how: Align) {
  const f = single;
  if (!f) return;
  const m = slideMargin(W), p = alignIn(f.it, {x: m, y: m, w: W - 2 * m, h: H - 2 * m}, how);
  f.it.x = p.x; f.it.y = p.y;
  settle([f.it.id], [f.i]);
 }
 function fillSlide(two = false) {
  const f = single;
  if (!f) return;
  const w = two ? 2 * W : W;
  Object.assign(f.it, {x: 0, y: 0, w, h: H});
  if (f.it.t === 'block') f.it.fill = true;
  settle([f.it.id], [f.i]);
 }
 /** Centres an item on the seam nearest to it, half on each slide. */
 function onSeam() {
  const f = single;
  if (!f || n < 2) return;
  const r = onStrip(f.i, f.it, W), s = Math.max(1, Math.min(n - 1, Math.round((r.x + r.w / 2) / W)));
  f.it.x = s * W - r.w / 2 - f.i * W;
  settle([f.it.id], [f.i]);
 }
 function fitFrame() { const b = selBlock; if (b) {fitToPhoto(b, store.aspectOf); settle([b.id]);} }
 function setFill(v: boolean) {
  const b = selBlock;
  if (b) store.edit(() => {if (v) freeze(b, store.aspectOf); else b.fill = false;});
 }
 function alignGroup(how: Align) {
  const fs = picked.map(find).filter((f): f is {i: number; it: Item} => !!f);
  if (fs.length < 2) return;
  const area = bounds(fs.map(f => onStrip(f.i, f.it, W)));
  for (const f of fs) {const p = alignIn(onStrip(f.i, f.it, W), area, how); f.it.x = p.x - f.i * W; f.it.y = p.y;}
  settle(picked, fs.map(f => f.i));
 }
 function distributeGroup(axis: 'x' | 'y') {
  const fs = picked.map(find).filter((f): f is {i: number; it: Item} => !!f);
  if (fs.length < 3) return;
  const pos = distribute(fs.map(f => onStrip(f.i, f.it, W)), axis);
  fs.forEach((f, j) => {if (axis === 'x') f.it.x = pos[j] - f.i * W; else f.it.y = pos[j];});
  settle(picked, fs.map(f => f.i));
 }
 function styleAll() {
  const b = selBlock;
  if (!b) return;
  store.edit(() => {for (const s of spreads) for (const it of s.items) if (it.t === 'block' && it !== b) Object.assign(it, {stroke: b.stroke, strokeColor: b.strokeColor, radius: b.radius, shadow: {...b.shadow}});});
  store.notify(t('每張照片都套用了這個樣式。', 'Every photo now has this style.'));
 }
 function replaceWith(id: string) {
  const l = selLeaf;
  if (!l) return;
  store.edit(() => replacePhoto(l, id));
  pop = null;
 }
 /** Adds a photo to the slide being edited: into its first empty frame, laid out on an empty slide, otherwise placed in its middle. */
 function addPhoto(id: string) {
  const i = Math.max(0, Math.min(n - 1, store.spreadIndex)), s = spreads[i], u = unitOf(i);
  const hole = holes.find(o => o.i >= u[0] && o.i <= u[1]);
  let made: Item | undefined;
  store.edit(() => {
   if (hole) {putPhoto(hole.i, hole.b, hole.l, id); made = hole.b;}
   else if (!spreadPhotos(s).length && !s.slide?.pair) {relayout(s, [id], layoutContext(), i + 1); made = s.items.find(it => it.t === 'block');}
   else {const f = dropBlocks([id], i * W + W / 2, H / 2, n, W, H, store.aspectOf, store.user.defaults)[0]; spreads[f.slide].items.push(f.block); markFree(spreads[f.slide]); made = f.block;}
  });
  if (made) {multi = []; selectItem(where.get(made.id) ?? i, made);}
  reveal(i, true);
 }

 // ---- Slides ----
 const heal = () => healPairs(design.spreads, design.spec, store.aspectOf, store.user.defaults);
 /** A slide and its partner in a two-slide layout move and are inserted around as one. */
 const unitOf = (i: number): [number, number] => {const p = pairAt(spreads, i); return p ? [p.start, p.start + 1] : [i, i];};
 function addSlide(at: number) {
  slideMenu = null;
  if (n >= MAX_SLIDES) {store.notify(t(`一篇貼文最多 ${MAX_SLIDES} 張。`, `A post holds at most ${MAX_SLIDES} slides.`)); return;}
  if (at > 0 && at < n && pairAt(spreads, at - 1)?.start === at - 1) at++;
  store.edit(() => store.addSpread(at, 'single'));
  clearSelection(); setCurrent(at);
  void tick().then(() => reveal(at, true));
 }
 function duplicateSlide(i: number) {
  slideMenu = null;
  if (n >= MAX_SLIDES) {store.notify(t(`一篇貼文最多 ${MAX_SLIDES} 張。`, `A post holds at most ${MAX_SLIDES} slides.`)); return;}
  const copy = cloneFresh($state.snapshot(spreads[i]) as Spread);
  if (copy.slide) {delete copy.slide.pair; copy.slide.free = true;}
  copy.notes = [];
  const at = unitOf(i)[1] + 1;
  store.edit(() => design.spreads.splice(at, 0, copy));
  clearSelection(); setCurrent(at);
  void tick().then(() => reveal(at, true));
 }
 function deleteSlide(i: number) {
  slideMenu = null;
  if (n <= 1) return;
  store.edit(() => {design.spreads.splice(i, 1); heal();});
  clearSelection(); setCurrent(Math.min(i, design.spreads.length - 1));
  store.notify(t(`已刪除第 ${i + 1} 張`, `Deleted slide ${i + 1}`), true);
 }
 function moveSlide(i: number, d: -1 | 1) {
  slideMenu = null;
  const u = unitOf(i), j = d < 0 ? u[0] - 1 : u[1] + 1;
  if (j < 0 || j >= n) return;
  const v = unitOf(j), len = u[1] - u[0] + 1;
  const at = d < 0 ? v[0] : v[0] - len + (v[1] - v[0] + 1);
  store.edit(() => {const moving = design.spreads.splice(u[0], len); design.spreads.splice(at, 0, ...moving);});
  clearSelection(); setCurrent(at + (i - u[0]));
 }
 function linkNext(i: number) {
  slideMenu = null;
  const a = spreads[i], b = spreads[i + 1];
  if (!a || !b || pairAt(spreads, i) || pairAt(spreads, i + 1)) return;
  const ids = [...spreadPhotos(a), ...spreadPhotos(b)];
  const l = ids.length ? bestPreset(ids.map(store.aspectOf), 2, design.social?.style ?? 'editorial', pageOf(design.spec)) : undefined;
  if (!l) {store.notify(t('兩張加起來 1 到 5 張照片才能連成跨頁；也可以在「版型」裡挑一個跨兩張的版型。', 'Two slides can be joined when they hold 1 to 5 photos together; you can also pick a two-slide layout under Layouts.')); return;}
  store.morphSeq++;
  store.edit(() => applyPair(a, b, l, ids, design.spec, store.aspectOf, store.user.defaults));
  clearSelection(); setCurrent(i);
 }
 function unlink(i: number) {
  slideMenu = null;
  store.edit(() => splitPair(design.spreads, i, design.spec, store.aspectOf, store.user.defaults));
  clearSelection();
 }
 const canLink = (i: number) => {
  const a = spreads[i], b = spreads[i + 1];
  const count = !!a && !!b ? spreadPhotos(a).length + spreadPhotos(b).length : 0;
  return !!a && !!b && !pairAt(spreads, i) && !pairAt(spreads, i + 1) && count >= 1 && count <= 5;
 };
 function slideColor(i: number, color: string) { store.edit(() => {spreads[i].bg = {...spreads[i].bg, color, asset: undefined};}); }
 function go(d: number) {
  const i = Math.max(0, Math.min(n - 1, store.spreadIndex + d));
  clearSelection(); cropping = null; editing = null;
  setCurrent(i); reveal(i, true);
 }

 // ---- Ready-made layouts and empty frames ----
 /** Frames still waiting for a photo, in post order, with where they sit on the strip. */
 const holes = $derived.by(() => {
  const out: {i: number; b: Block; l: Leaf; r: Rect}[] = [];
  spreads.forEach((s, i) => {
   for (const it of s.items) if (it.t === 'block') for (const c of blockLayout(it, store.aspectOf).cells) if (!c.leaf.photo) out.push({i, b: it, l: c.leaf, r: onStrip(i, c, W)});
  });
  return out;
 });
 /** Does a frame reach an outer edge of its slide, or of its pair, so it bleeds? */
 function bleeds(i: number, b: Rect): boolean {
  const u = unitOf(i), x = b.x + (i - u[0]) * W, total = (u[1] - u[0] + 1) * W, e = .3;
  return x <= e || x + b.w >= total - e || b.y <= e || b.y + b.h >= H - e;
 }
 /** Puts a photo in an empty frame; a floating frame of a layout takes the photo's shape, unless the slide was arranged by hand. */
 function putPhoto(i: number, b: Block, l: Leaf, id: string) {
  replacePhoto(l, id);
  const sl = spreads[i]?.slide, a = store.aspectOf(id);
  if (sl && !sl.free && leaves(b.root).length === 1 && takesPhotoShape(getPreset(sl.preset), b, bleeds(i, b), a)) fitInside(b, a);
 }
 /** The frame the photo grid is filling. */
 let fillLeaf = $state<string | null>(null);
 const fillHole = $derived(fillLeaf ? holes.find(h => h.l.id === fillLeaf) : undefined);
 function openFill(leafId: string) {
  const h = holes.find(o => o.l.id === leafId);
  if (!h) return;
  multi = []; selectItem(h.i, h.b);
  fillLeaf = leafId; pop = 'fill'; slideMenu = null;
  reveal(h.i, true);
 }
 function closeFill() { fillLeaf = null; if (pop === 'fill') pop = null; }
 /** Fills the frame being filled, then moves on to the next empty one. */
 function pickFill(id: string) {
  const h = fillHole;
  if (!h) {closeFill(); return;}
  const at = holes.indexOf(h);
  store.edit(() => putPhoto(h.i, h.b, h.l, id));
  const next = holes[at] ?? holes[0];
  if (next) openFill(next.l.id);
  else {closeFill(); selectItem(h.i, h.b); store.notify(t('每個框都放好照片了。', 'Every frame has its photo.'));}
 }
 /**
  * Fills every empty frame: with the photos picked in the photos panel, or else with photos not in
  * this post yet, in the order they were taken. Each frame takes, of the next few photos, the first
  * whose shape matches its own.
  */
 function autoFill() {
  if (!holes.length) return;
  const inPost = new Set(spreads.flatMap(spreadPhotos));
  // Photos picked on the left go first; the rest of the photos not yet in this post follow in the order taken.
  const picked = store.photoSel.filter(id => !inPost.has(id) && store.photo(id));
  const chosen = new Set(picked);
  const pool = [...picked, ...sortPhotos((store.project?.photos ?? []).filter(ph => !inPost.has(ph.id) && !chosen.has(ph.id)), 'date').map(ph => ph.id)];
  const list = holes.slice();
  let placed = 0;
  store.morphSeq++;
  store.edit(() => {
   for (const h of list) {
    if (!pool.length) break;
    const want = shapeOf(h.r.w / h.r.h);
    const j = Math.max(0, pool.slice(0, 4).findIndex(id => shapeOf(store.aspectOf(id)) === want));
    putPhoto(h.i, h.b, h.l, pool.splice(j, 1)[0]);
    placed++;
   }
  });
  closeFill(); clearSelection();
  if (!placed) store.notify(t('沒有可以放的照片了：先匯入照片，或在左側選取幾張。', 'No photos left to place: import some, or pick a few on the left.'));
  else store.notify(picked.length ? t(`已放好 ${placed} 個框：先用你選取的照片，其餘依拍攝時間補上。`, `Filled ${placed} frames: your picked photos first, then others in the order taken.`) : t(`已放好 ${placed} 個框（用這篇還沒用過的照片，依拍攝時間）。`, `Filled ${placed} frames with photos not yet in this post, in the order taken.`), true);
 }

 /** The layout sheet adds a new slide (or two) after the current one, or replaces the current one. */
 let sheetMode = $state<'add' | 'replace'>('add');
 let sheetAt = $state(0);
 let mineTick = $state(0);
 const mineList = $derived((void mineTick, minePresets().slice()));
 const singles = PRESETS.filter(p => p.slides === 1), doubles = PRESETS.filter(p => p.slides === 2);
 export function openSheet(mode: 'add' | 'replace', at?: number) {
  if (pop === 'presets' && sheetMode === mode && at === undefined) {pop = null; return;}
  const u = unitOf(Math.max(0, Math.min(n - 1, store.spreadIndex)));
  sheetMode = mode; sheetAt = at ?? u[1] + 1;
  slideMenu = null; fillLeaf = null; pop = 'presets';
 }
 /** Opens the first empty frame from slide `from` on, once the strip has drawn it. */
 function fillNext(from: number, to: number) {
  void tick().then(() => {
   reveal(from, true);
   const first = holes.find(h => h.i >= from && h.i <= to);
   if (first) openFill(first.l.id);
  });
 }
 function usePreset(p: Preset, mirror = false) {
  if (sheetMode === 'add') addUnit(p, mirror, sheetAt); else replaceUnit(p, mirror);
 }
 /** Adds a slide (two for a two-slide layout) with the layout's empty frames, never inside a pair. */
 function addUnit(p: Preset, mirror: boolean, at: number) {
  if (n + p.slides > MAX_SLIDES) {store.notify(t(`一篇貼文最多 ${MAX_SLIDES} 張。`, `A post holds at most ${MAX_SLIDES} slides.`)); return;}
  at = Math.max(0, Math.min(n, at));
  if (at > 0 && at < n && pairAt(spreads, at - 1)?.start === at - 1) at++;
  const l = presetLayout(p, mirror), ss = design.spreads, o = [design.spec, store.aspectOf, store.user.defaults] as const;
  store.morphSeq++;
  store.edit(() => {
   for (let k = 0; k < p.slides; k++) store.addSpread(at + k, 'single');
   if (p.slides === 2) applyPair(ss[at], ss[at + 1], l, [], ...o);
   else if (p.frames.length) applySlide(ss[at], l, [], ...o);
  });
  pop = null; clearSelection(); setCurrent(at);
  fillNext(at, at + p.slides - 1);
 }
 /**
  * Lays the current slide (both, for a pair) out again with a layout: its photos go into the new
  * frames by shape. A two-slide layout on one slide adds a slide after it; a one-slide layout on a
  * pair gives the second slide the photos left over (or removes it when nothing is left on it).
  */
 function replaceUnit(p: Preset, mirror: boolean) {
  const i = Math.max(0, Math.min(n - 1, store.spreadIndex)), u = unitOf(i), ss = design.spreads;
  if (p.slides === 2 && u[0] === u[1] && n >= MAX_SLIDES) {store.notify(t(`一篇貼文最多 ${MAX_SLIDES} 張，放不下跨兩張的版型。`, `A post holds at most ${MAX_SLIDES} slides; there is no room for a two-slide layout.`)); return;}
  const ids = ss.slice(u[0], u[1] + 1).flatMap(spreadPhotos);
  const fit = ids.slice(0, p.frames.length);
  let extra = ids.slice(p.frames.length), removed = false;
  const l = presetLayout(p, mirror), o = [design.spec, store.aspectOf, store.user.defaults] as const;
  store.morphSeq++;
  store.edit(() => {
   if (p.slides === 2) {
    if (u[0] === u[1]) store.addSpread(u[0] + 1, 'single');
    applyPair(ss[u[0]], ss[u[0] + 1], l, fit, ...o);
   } else {
    applySlide(ss[u[0]], l, fit, ...o);
    if (u[1] > u[0]) {
     const b = ss[u[1]];
     if (extra.length) {applySlide(b, autoLayout(extra, store.aspectOf, undefined, pageOf(design.spec), design.social?.style), extra, ...o); extra = [];}
     else {
      b.items = b.items.filter(it => it.t !== 'block'); delete b.slide;
      if (!b.items.length) {ss.splice(u[1], 1); removed = true;}
     }
    }
   }
   heal();
  });
  pop = null; clearSelection(); setCurrent(u[0]);
  if (extra.length) store.notify(t(`有 ${extra.length} 張照片放不下這個版型，已從這篇移出（照片還在照片庫）。`, `${extra.length} photos did not fit this layout and left the post (they are still in your library).`), true);
  else if (removed) store.notify(t(`跨頁拆開了，空下來的第 ${u[1] + 1} 張已刪除。`, `The pair was split; the empty slide ${u[1] + 1} was removed.`), true);
  fillNext(u[0], u[0] + p.slides - 1);
 }
 /** Saves the frames of a slide (both slides of a pair) as one of the user's layouts. */
 function saveAsMine(i: number) {
  slideMenu = null;
  const u = unitOf(i), frames: Rect[] = [];
  for (let j = u[0]; j <= u[1]; j++) for (const it of spreads[j].items) if (it.t === 'block') frames.push({x: it.x + (j - u[0]) * W, y: it.y, w: it.w, h: it.h});
  if (!frames.length) {store.notify(t('這一張還沒有照片框：先放照片或套用一個版型。', 'This slide has no photo frames yet: add photos or pick a layout first.')); return;}
  const count = minePresets().length + 1;
  saveMine(frames, (u[1] - u[0] + 1) as 1 | 2, W, H, {zh: `我的版型 ${count}`, en: `My layout ${count}`});
  mineTick++;
  store.notify(t('已存成「我的版型」，在「版型」裡就能再套用。', 'Saved to My layouts; use it again from Layouts.'));
 }
 function forgetMine(id: string) { removeMine(id); mineTick++; }
 // A new blank post starts at the layout sheet, also when the strip was already open for another post.
 $effect(() => {
  if (store.intent !== 'presets') return;
  store.intent = null;
  void tick().then(() => {if (pop !== 'presets') openSheet('replace');});
 });

 // The first time a post is open (and nothing else is showing), a short tour of the strip.
 $effect(() => {
  if (coach.tour || hasSeen('strip') || pop || store.modal) return;
  const timer = setTimeout(() => startTour('strip'), 900);
  return () => clearTimeout(timer);
 });

 // ---- Keys ----
 function key(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (el?.closest?.('input, textarea, select, [contenteditable="true"]') || store.browser.open || store.theater || store.modal) return;
  if (e.key === 'Escape') {
   if (cropping) stopCrop(); else if (pop || slideMenu !== null) {pop = null; slideMenu = null;} else clearSelection();
   return;
  }
  if ((e.key === 'Backspace' || e.key === 'Delete') && picked.length && !cropping) {e.preventDefault(); removePicked(); return;}
  if ((e.metaKey || e.ctrlKey) && (e.key === 'd' || e.key === 'D') && picked.length) {e.preventDefault(); duplicatePicked(); return;}
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'PageDown' || e.key === ']') {e.preventDefault(); go(1); return;}
  if (e.key === 'PageUp' || e.key === '[') {e.preventDefault(); go(-1); return;}
  if (!e.key.startsWith('Arrow') || cropping) return;
  // With nothing selected, ← → turn the slide and ↑ ↓ are left to the side panel's layouts.
  if (!picked.length) {if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1);} return;}
  e.preventDefault();
  const step = e.shiftKey ? 5 : .5;
  nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
 }

 onMount(() => {
  const ro = new ResizeObserver(([e]) => {box = {w: e.contentRect.width, h: e.contentRect.height};});
  ro.observe(host!);
  const off = dropTarget({el: () => host, over, leave: () => {feedback = null;}, drop});
  // Capture: the strip handles its keys before the side panel, which leaves handled keys alone.
  window.addEventListener('keydown', key, {capture: true});
  host!.addEventListener('wheel', wheel, {passive: false});
  return () => {ro.disconnect(); off(); window.removeEventListener('keydown', key, {capture: true}); host?.removeEventListener('wheel', wheel); clearTimeout(scrollTimer);};
 });

 // ---- Overlay geometry (pixels on the strip) ----
 const px = (r: Rect) => `left:${r.x * k}px;top:${r.y * k}px;width:${r.w * k}px;height:${r.h * k}px`;
 const pickedRects = $derived(picked.map(find).filter((f): f is {i: number; it: Item} => !!f).map(f => ({id: f.it.id, r: onStrip(f.i, f.it, W)})));
 const selBox = $derived(pickedRects.length ? bounds(pickedRects.map(p => p.r)) : null);
 /**
  * The quick tools sit above the selection, or below it when the strip's top edge would cut them
  * off, or just inside its top when neither side has room; never on the handles.
  */
 let scrollX = $state(0);
 /**
  * Panels for the selected items open beside them rather than over them: on the right when the
  * selection is left of the middle, on the left otherwise.
  */
 const popAt = $derived.by(() => {
  if (!selBox) return undefined;
  const a = selBox.x * k + pad - scrollX, b = (selBox.x + selBox.w) * k + pad - scrollX;
  const half = Math.min(220, box.w / 2 - 12);
  if (b < box.w / 2 - half || a > box.w / 2 + half) return undefined;
  // The wider free side, with the panel no wider than the room there.
  const left = a - 24, right = box.w - b - 24;
  const side = right >= left ? 'r' : 'l', room = Math.max(left, right);
  return room >= 250 ? {cls: `side-${side}`, w: Math.min(400, room)} : undefined;
 });
 const popSide = $derived(popAt?.cls ?? '');
 const popW = $derived(popAt ? `${popAt.w}px` : null);
 const miniAt = $derived.by(() => {
  if (!selBox) return {y: 0, below: false};
  // The visible band in strip pixels: the strip sits centred in the host (16 px padding above,
  // 92 below, where the tool bar takes the lowest 78); zoomed in, it runs past both edges.
  const spare = (box.h - sh) / 2, H = 40;
  const ceil = 4 - (16 + spare), floor = sh + spare + 14;
  const top = selBox.y * k, bottom = (selBox.y + selBox.h) * k;
  if (top - 12 - H >= ceil) return {y: top - 12, below: false};
  if (bottom + 12 + H <= floor) return {y: bottom + 12, below: true};
  return {y: Math.min(Math.max(top + 16, ceil), floor - H), below: true};
 });
 /** The photo of a group of several, outlined inside its group. */
 const leafRect = $derived.by(() => {
  const f = single, l = selLeaf;
  if (!f || f.it.t !== 'block' || !l || leaves(f.it.root).length < 2) return null;
  const c = blockLayout(f.it, store.aspectOf).cells.find(cc => cc.leaf.id === l.id);
  return c ? onStrip(f.i, c, W) : null;
 });
 const textItem = $derived(editing ? find(editing) : undefined);
 const pairStarts = $derived(spreads.map((_, i) => i).filter(i => pairAt(spreads, i)?.start === i));
 const empty = $derived(spreads.every(s => !s.items.length));
 const usage = $derived(store.usage);
 const photos = $derived((store.project?.photos ?? []).slice().sort((a, b) => (usage.has(a.id) ? 1 : 0) - (usage.has(b.id) ? 1 : 0)).slice(0, 300));
 const label = $derived(`${t('第 ', 'Slide ')}${store.spreadIndex + 1}${t(' 張', '')}`);
 const SWATCHES = ['#ffffff', '#141414', '#f4f0e9', '#c9b79c', '#8a7d6b'];
 const INK = ['#2b2b2b', '#ffffff', '#141414', '#8a7d6b', '#b5532f'];
</script>

<div class="designer strip-editor">
 <div class="designer-bar">
  <div class="spread-nav">
   <button class="icon-btn" onclick={() => go(-1)} disabled={store.spreadIndex <= 0} title={t('上一張 (←)', 'Previous slide (←)')} aria-label={t('上一張', 'Previous slide')}><Icon name="left"/></button>
   <span class="spread-label">{label} <small>{store.spreadIndex + 1} / {n}</small></span>
   <button class="icon-btn" onclick={() => go(1)} disabled={store.spreadIndex >= n - 1} title={t('下一張 (→)', 'Next slide (→)')} aria-label={t('下一張', 'Next slide')}><Icon name="right"/></button>
  </div>
  {#if onoverview}<button class="chip ghost" onclick={onoverview} title={t('看這篇貼文的每一張', 'See every slide of the post')}><Icon name="grid" size={15}/>{t('總覽', 'Overview')}</button>{/if}
  <span class="bar-sep"></span>
  <div class="bar-tools">
   <button class="chip ghost" class:on={pop === 'bg'} onclick={() => togglePop('bg')} data-testid="strip-bg"><Icon name="palette" size={15}/>{t('背景', 'Background')}</button>
   <button class="chip ghost" class:on={pop === 'ratio'} onclick={() => togglePop('ratio')}><Icon name="layout" size={15}/>{t('比例', 'Ratio')} <small>{design.social?.ratio ?? '4:5'}</small></button>
   <button class="chip ghost" class:on={magnet} aria-pressed={magnet} onclick={toggleMagnet} title={t('拖曳時對齊每一張的邊、中線和留白，以及其他照片（拖曳時按住 ⌥ 暫時關閉）', 'Snap to slide edges, centres, margins and other items while dragging (hold ⌥ to skip)')}><Icon name="magnet" size={15}/>{t('對齊', 'Snap')}</button>
   <button class="chip ghost" class:on={multiMode} aria-pressed={multiMode} onclick={() => {multiMode = !multiMode; if (!multiMode && multi.length > 1) clearSelection();}} title={t('點選多個一起移動、對齊（也可以按住 ⇧ 點）', 'Pick several to move and align together (or ⇧-click)')} data-testid="strip-multi"><Icon name="select" size={15}/>{t('選擇多個', 'Select several')}</button>
   {#if onpreview}<button class="chip ghost" onclick={onpreview} data-coach="preview" title={t('用手機畫面滑滑看', 'Swipe through it as on a phone')}><Icon name="eye" size={15}/>{t('預覽', 'Preview')}</button>{/if}
  </div>
  <span class="tabs-fill"></span>
  <div class="view-toggles" role="group" aria-label={t('縮放', 'Zoom')}>
   <button class="icon-btn small" onclick={() => zoomBy(1 / 1.2)} aria-label={t('縮小', 'Zoom out')}><Icon name="minus" size={15}/></button>
   <button class="chip ghost small zoom-label" onclick={() => zoom = 1} title={t('符合視窗', 'Fit')}>{Math.round(zoom * 100)}%</button>
   <button class="icon-btn small" onclick={() => zoomBy(1.2)} aria-label={t('放大', 'Zoom in')}><Icon name="plus" size={15}/></button>
  </div>
 </div>

 <div class="strip-host" bind:this={host} onscroll={scrolled}>
  <div class="strip-track" style:padding="0 {pad}px">
   <!-- Moves and releases are handled here, so drags that start on a handle (captured there) reach them too. -->
   <div class="strip" class:cropping={!!cropping} class:previewing={!!(store.preview || store.previewAt)} bind:this={stripEl} style:width="{n * sw}px" style:height="{sh}px" role="presentation" data-testid="strip"
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} ondblclick={dbl}>
    {#each spreads as s, i (s.id)}
     <canvas class="strip-slide" style:left="{i * sw}px" style:width="{sw}px" style:height="{sh}px" {@attach el => paint(el, i)}></canvas>
    {/each}
    <div class="overlay" aria-hidden="true">
     {#each spreads as s, i (s.id)}{#if i > 0}<div class="seam" class:linked={pairStarts.includes(i - 1)} style:left="{i * sw}px"></div>{/if}{/each}
     {#each snaps.x as sx (sx)}<div class="snap-line v" style="left:{sx * k}px"></div>{/each}
     {#each snaps.y as sy (sy)}<div class="snap-line h" style="top:{sy * k}px"></div>{/each}
     {#if !cropping}
      {#each pickedRects as p (p.id)}<div class="item-outline" style={px(p.r)}></div>{/each}
      {#if leafRect}<div class="leaf-outline" style={px(leafRect)}></div>{/if}
     {/if}
     {#each spreads as s, i (s.id)}
      {#each s.notes as note, j (note.id)}
       <button class="note-pin" class:done={note.done} style="left:{(i * W + note.x) * k}px;top:{note.y * k}px" onpointerdown={e => e.stopPropagation()} onclick={() => {setCurrent(i); oneditnote?.(note.id);}}>{j + 1}</button>
      {/each}
     {/each}
     {#if feedback}
      {#each feedback.rects as r, j (j)}<div class="new-zone" style={px(r)}></div>{/each}
      {#if feedback.swap}<div class="swap-target" style={px(feedback.swap)}></div>{/if}
      <div class="drop-label" style="left:{feedback.at.x * k}px;top:{feedback.at.y * k}px">{feedback.label}</div>
     {/if}
    </div>
    {#if single && selBox && !cropping && !editing}
     <div class="handles strip-handles" style={px(selBox)}>
      {#each ['tl', 'tr', 'bl', 'br', 't', 'r', 'b', 'l'] as h (h)}
       <span role="presentation" class="handle {h}" class:text={single.it.t !== 'block'} onpointerdown={e => handleDown(e, h)}></span>
      {/each}
     </div>
    {/if}
    {#if selBox && !action && !cropping && !editing}
     <div class="mini-bar" class:below={miniAt.below} style="left:{(selBox.x + selBox.w / 2) * k}px;top:{miniAt.y}px" role="toolbar" aria-label={t('快速工具', 'Quick tools')} data-testid="mini-bar">
      <button class="icon-btn small" onpointerdown={e => e.stopPropagation()} onclick={removePicked} title={t('刪除 (⌫)', 'Delete (⌫)')} aria-label={t('刪除', 'Delete')}><Icon name="trash" size={15}/></button>
      <button class="icon-btn small" onpointerdown={e => e.stopPropagation()} onclick={duplicatePicked} title={t('複製 (⌘D)', 'Duplicate (⌘D)')} aria-label={t('複製', 'Duplicate')}><Icon name="copy" size={15}/></button>
     </div>
    {/if}
    {#if textItem && textItem.it.t === 'text'}
     {@const ti = textItem.it as TextItem}
     <textarea class="text-editor" style="{px(onStrip(textItem.i, ti, W))};font:{ti.italic ? 'italic ' : ''}{ti.bold ? 700 : 400} {ti.size * 25.4 / 72 * k}px {ti.font};color:{ti.color};text-align:{ti.align};line-height:{ti.leading}"
      value={ti.text} oninput={e => {ti.text = e.currentTarget.value;}} onpointerdown={e => e.stopPropagation()} onblur={() => {editing = null; store.commit();}} onkeydown={e => {if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();}}
      {@attach el => {el.focus(); el.select();}}></textarea>
    {/if}
    {#if !cropping && !store.preview && !store.previewAt}
     {#each holes as h (h.l.id)}
      <button class="hole-add" class:on={pop === 'fill' && fillLeaf === h.l.id} style="left:{(h.r.x + h.r.w / 2) * k}px;top:{(h.r.y + h.r.h / 2) * k}px" onpointerdown={e => e.stopPropagation()} onclick={() => openFill(h.l.id)} title={t('放照片到這個框', 'Add a photo to this frame')} aria-label={t('放照片到這個框', 'Add a photo to this frame')} data-testid="hole-add"><Icon name="plus" size={18}/></button>
     {/each}
    {/if}
    <button class="strip-add" style:left="{n * sw + 22}px" onpointerdown={e => e.stopPropagation()} onclick={() => openSheet('add', n)} disabled={n >= MAX_SLIDES} title={t('在最後加一張（選版型）', 'Add a slide at the end (pick a layout)')} aria-label={t('加一張', 'Add a slide')} data-testid="strip-add" data-coach="strip-add"><Icon name="plus" size={20}/></button>
   </div>
   <div class="strip-feet" style:width="{n * sw}px">
    {#each spreads as s, i (s.id)}
     <div class="slide-foot" class:on={i === store.spreadIndex} style:left="{i * sw}px" style:width="{sw}px">
      <button class="slide-num" onclick={() => {clearSelection(); setCurrent(i);}} aria-label={t(`第 ${i + 1} 張`, `Slide ${i + 1}`)}>{i + 1}</button>
      <button class="icon-btn small" class:on={slideMenu === i} onclick={() => {slideMenu = slideMenu === i ? null : i; pop = null;}} aria-label={t(`第 ${i + 1} 張的選項`, `Options for slide ${i + 1}`)} data-testid="slide-menu-btn"><Icon name="more" size={16}/></button>
     </div>
    {/each}
    {#each pairStarts as i (i)}
     <button class="pair-tag" style:left="{(i + 1) * sw}px" onclick={() => {slideMenu = i; pop = null;}} title={t('這兩張連成跨頁', 'These two slides are laid out as one')}><Icon name="link" size={12}/>{t('跨頁', 'Linked')}</button>
    {/each}
   </div>
  </div>
  {#if empty && !feedback}
   <div class="strip-empty"><Icon name="images" size={30} stroke={1.4}/><b>{t('把照片拖到這裡，或先選一個版型', 'Drag photos here, or start from a layout')}</b><span>{t('從左側照片面板拖進來；放在兩張之間的接縫上，就會跨頁。也可以按下方「版型」挑一個，再點框裡的 + 放照片。', 'From the photos panel; drop across the seam between two slides to span them. Or pick a Layout below and tap + in its frames.')}</span></div>
  {/if}
 </div>

{#if slideMenu !== null && spreads[slideMenu]}
  {@const i = slideMenu}
  <div class="pop-back" role="presentation" onclick={() => slideMenu = null}></div>
  <div class="strip-pop slide-pop" role="menu" aria-label={t(`第 ${i + 1} 張`, `Slide ${i + 1}`)} data-testid="slide-menu">
   <h5>{t(`第 ${i + 1} 張`, `Slide ${i + 1}`)}{#if pairAt(spreads, i)} · {t('跨頁', 'linked')}{/if}</h5>
   <div class="slide-actions">
    <button role="menuitem" onclick={() => {setCurrent(i); openSheet('replace');}} data-testid="slide-layout"><Icon name="layout" size={16}/>{t('換版型…', 'Change layout…')}</button>
    <button role="menuitem" onclick={() => addSlide(unitOf(i)[0])} disabled={n >= MAX_SLIDES}><Icon name="left" size={16}/>{t('在前面加一張', 'Add before')}</button>
    <button role="menuitem" onclick={() => addSlide(unitOf(i)[1] + 1)} disabled={n >= MAX_SLIDES}><Icon name="right" size={16}/>{t('在後面加一張', 'Add after')}</button>
    <button role="menuitem" onclick={() => duplicateSlide(i)} disabled={n >= MAX_SLIDES}><Icon name="copy" size={16}/>{t('複製這一張', 'Duplicate')}</button>
    <button role="menuitem" onclick={() => moveSlide(i, -1)} disabled={unitOf(i)[0] === 0}><Icon name="back" size={16}/>{t('往前移', 'Move earlier')}</button>
    <button role="menuitem" onclick={() => moveSlide(i, 1)} disabled={unitOf(i)[1] >= n - 1}><Icon name="right" size={16}/>{t('往後移', 'Move later')}</button>
    {#if pairAt(spreads, i)}
     <button role="menuitem" onclick={() => unlink(i)} data-testid="slide-unlink"><Icon name="scissors" size={16}/>{t('拆開跨頁', 'Unlink')}</button>
    {:else if canLink(i)}
     <button role="menuitem" onclick={() => linkNext(i)} data-testid="slide-link"><Icon name="span" size={16}/>{t(`與第 ${i + 2} 張連成跨頁`, `Link with slide ${i + 2}`)}</button>
    {/if}
    <button role="menuitem" onclick={() => saveAsMine(i)} data-testid="slide-save-layout"><Icon name="star" size={16}/>{t('存成我的版型', 'Save as my layout')}</button>
    <button role="menuitem" class="danger" onclick={() => deleteSlide(i)} disabled={n <= 1}><Icon name="trash" size={16}/>{t('刪除這一張', 'Delete')}</button>
   </div>
   <h5>{t('背景', 'Background')}</h5>
   <div class="swatches">
    {#each SOCIAL_BACKGROUNDS as b (b.color)}<button class="swatch" class:on={spreads[i].bg.color === b.color} style:background={b.color} aria-label={t(b.zh, b.en)} onclick={() => slideColor(i, b.color)}></button>{/each}
    <input type="color" value={spreads[i].bg.color} onchange={e => slideColor(i, e.currentTarget.value)} aria-label={t('自訂背景色', 'Custom background')}/>
   </div>
  </div>
 {/if}

  {#if pop}<div class="pop-back" role="presentation" onclick={() => pop = null}></div>{/if}
 {#if pop === 'bg'}
  <div class="strip-pop top" role="dialog" aria-label={t('背景', 'Background')}>
   <h5>{t('整篇貼文', 'Whole post')}</h5>
   <div class="swatches">
    {#each SOCIAL_BACKGROUNDS as b (b.color)}<button class="swatch" class:on={design.social?.bg === b.color} style:background={b.color} title={t(b.zh, b.en)} aria-label={t(b.zh, b.en)} onclick={() => store.edit(() => setBackground(design, b.color))}></button>{/each}
    <input type="color" value={design.social?.bg ?? '#ffffff'} onchange={e => store.edit(() => setBackground(design, e.currentTarget.value))} aria-label={t('自訂背景色', 'Custom background')}/>
   </div>
   <h5>{t(`只有第 ${store.spreadIndex + 1} 張`, `Slide ${store.spreadIndex + 1} only`)}</h5>
   <div class="swatches">
    {#each SOCIAL_BACKGROUNDS as b (b.color)}<button class="swatch" style:background={b.color} aria-label={t(b.zh, b.en)} onclick={() => slideColor(store.spreadIndex, b.color)}></button>{/each}
    <input type="color" value={spreads[store.spreadIndex]?.bg.color ?? '#ffffff'} onchange={e => slideColor(store.spreadIndex, e.currentTarget.value)} aria-label={t('自訂這一張的背景色', 'Custom background for this slide')}/>
   </div>
   <p class="hint">{t('也可以把「背景」分頁的紙紋拖到任一張上。', 'You can also drag a paper texture from the Backgrounds tab onto any slide.')}</p>
  </div>
 {:else if pop === 'ratio'}
  <div class="strip-pop top" role="dialog" aria-label={t('比例', 'Ratio')}>
   <div class="seg full">
    {#each Object.entries(SOCIAL_RATIOS) as [r, v] (r)}<button class:on={design.social?.ratio === r} title="{v.px[0]} × {v.px[1]} px" onclick={() => {store.morphSeq++; store.edit(() => setRatio(design, r as SocialSettings['ratio']));}}>{r} <small>{t(v.zh, v.en)}</small></button>{/each}
   </div>
   <p class="hint">{t('自己擺過的那幾張會保留位置；其他照版型重新排。', 'Slides you arranged by hand keep their arrangement; the others follow their layout.')}</p>
  </div>
 {/if}

 {#if cropping}
  {@const c = cropCell()}
  <div class="strip-bar" role="toolbar" aria-label={t('裁剪', 'Crop')}>
   <Icon name="search" size={15}/>
   {#if c}<input type="range" min="1" max="6" step=".01" value={c.cell.leaf.zoom} oninput={e => {c.cell.leaf.zoom = +e.currentTarget.value;}} onchange={() => store.commit()} aria-label={t('縮放', 'Zoom')}/>{/if}
   <button class="chip on" onclick={stopCrop}><Icon name="check" size={14}/>{t('完成', 'Done')}</button>
  </div>
 {:else if picked.length > 1}
  <div class="strip-bar" role="toolbar" aria-label={t('多個項目', 'Several items')}>
   <span class="bar-count">{t(`已選 ${picked.length} 個`, `${picked.length} selected`)}</span>
   <button class="tool-btn" class:on={pop === 'align'} onclick={() => togglePop('align')}><Icon name="align"/>{t('對齊', 'Align')}</button>
   <button class="tool-btn" onclick={duplicatePicked}><Icon name="copy"/>{t('複製', 'Duplicate')}</button>
   <button class="tool-btn danger" onclick={removePicked}><Icon name="trash"/>{t('刪除', 'Delete')}</button>
   <button class="icon-btn" onclick={clearSelection} aria-label={t('取消選取', 'Deselect')}><Icon name="close"/></button>
  </div>
 {:else if single}
  <div class="strip-bar" role="toolbar" aria-label={t('編輯', 'Edit')} data-testid="strip-bar">
   {#if selBlock && selLeaf && !selLeaf.photo}
    <button class="tool-btn" class:on={pop === 'fill'} onclick={() => openFill(selLeaf.id)} data-testid="tool-fill"><Icon name="plus"/>{t('放照片', 'Add photo')}</button>
   {:else if selBlock}
    <button class="tool-btn" class:on={pop === 'replace'} onclick={() => togglePop('replace')} data-testid="tool-replace"><Icon name="swap"/>{t('替換', 'Replace')}</button>
   {:else if selText}
    <button class="tool-btn" onclick={() => {editing = selText.id;}}><Icon name="text"/>{t('編輯', 'Edit')}</button>
   {/if}
   <button class="tool-btn" class:on={pop === 'position'} onclick={() => togglePop('position')} data-testid="tool-position"><Icon name="move"/>{t('位置', 'Position')}</button>
   {#if selBlock && selLeaf?.photo}<button class="tool-btn" onclick={() => startCrop(selLeaf.id)}><Icon name="crop"/>{t('裁剪', 'Crop')}</button>{/if}
   <button class="tool-btn" class:on={pop === 'style'} onclick={() => togglePop('style')} data-testid="tool-style"><Icon name="palette"/>{t('樣式', 'Style')}</button>
   {#if selBlock && selLeaf?.photo}<button class="tool-btn" class:on={selLeaf?.flip} onclick={flipPhoto}><Icon name="mirror"/>{t('翻轉', 'Flip')}</button>{/if}
   <button class="tool-btn" class:on={pop === 'layers'} onclick={() => togglePop('layers')}><Icon name="layers"/>{t('圖層', 'Layers')}</button>
   <span class="bar-sep"></span>
   <button class="tool-btn" onclick={duplicatePicked}><Icon name="copy"/>{t('複製', 'Duplicate')}</button>
   <button class="tool-btn danger" onclick={removePicked}><Icon name="trash"/>{t('刪除', 'Delete')}</button>
   <button class="icon-btn" onclick={() => {clearSelection(); pop = null;}} aria-label={t('取消選取', 'Deselect')}><Icon name="close"/></button>
  </div>
 {:else}
  <div class="strip-bar" role="toolbar" aria-label={t('新增', 'Add')} data-coach="strip-bar">
   <button class="tool-btn" class:on={pop === 'presets' && sheetMode === 'replace'} onclick={() => openSheet('replace')} title={t('換這一張的版型', 'Change the layout of this slide')} data-testid="tool-presets"><Icon name="layout"/>{t('版型', 'Layout')}</button>
   <button class="tool-btn" class:on={pop === 'add'} onclick={() => togglePop('add')} data-testid="tool-add-photo"><Icon name="image"/>{t('照片', 'Photo')}</button>
   <button class="tool-btn" onclick={addText}><Icon name="text"/>{t('文字', 'Text')}</button>
   <button class="tool-btn" class:on={pop === 'presets' && sheetMode === 'add'} onclick={() => openSheet('add')} disabled={n >= MAX_SLIDES} title={t('在這一張後面加一張，先選版型', 'Add a slide after this one; pick its layout')} data-testid="tool-add-slide"><Icon name="plus"/>{t('加一張', 'Slide')}</button>
   <span class="bar-sep"></span>
   {#if holes.length}<button class="tool-btn accent" onclick={autoFill} title={t('先用左側選取的照片，再用這篇還沒用過的照片，把空框放滿', 'Fill the empty frames with the photos picked on the left first, then photos not yet in this post')} data-testid="tool-autofill"><Icon name="wand"/>{t('自動放照片', 'Fill for me')}</button>{/if}
   <button class="tool-btn" class:on={pop === 'layers'} onclick={() => togglePop('layers')}><Icon name="layers"/>{t('圖層', 'Layers')}</button>
  </div>
 {/if}

 {#snippet presetCard(p: Preset)}
  <div class="preset-wrap" class:two={p.slides === 2}>
   <button class="preset-card" onclick={() => usePreset(p)} title={t(p.zh, p.en)} data-testid="preset-{p.id}">
    <svg viewBox="0 0 {W * p.slides} {H}" aria-hidden="true">
     <rect class="page" width={W * p.slides} height={H}/>
     {#each presetSlots(p, W, H) as sl, j (j)}<rect class="frame" x={sl.rect.x} y={sl.rect.y} width={sl.rect.w} height={sl.rect.h}/>{/each}
     {#if p.slides === 2}<line class="seam" x1={W} y1="0" x2={W} y2={H}/>{/if}
    </svg>
    <small>{t(p.zh, p.en)}</small>
   </button>
   {#if p.mine}<button class="preset-x icon-btn small" onclick={() => forgetMine(p.id)} title={t('刪除這個版型', 'Delete this layout')} aria-label={t('刪除這個版型', 'Delete this layout')}><Icon name="close" size={12}/></button>{/if}
  </div>
 {/snippet}
 {#if pop === 'presets'}
  {@const u = unitOf(Math.max(0, Math.min(n - 1, store.spreadIndex)))}
  <div class="strip-pop preset-sheet" role="dialog" aria-label={t('版型', 'Layouts')} data-testid="preset-sheet">
   <div class="seg full small" role="group" aria-label={t('套用方式', 'How to use it')}>
    <button class:on={sheetMode === 'add'} onclick={() => sheetMode = 'add'} disabled={n >= MAX_SLIDES} data-testid="sheet-add">{sheetAt >= n ? t('加在最後', 'Add at the end') : t(`加在第 ${u[1] + 1} 張後面`, `Add after slide ${u[1] + 1}`)}</button>
    <button class:on={sheetMode === 'replace'} onclick={() => sheetMode = 'replace'} data-testid="sheet-replace">{u[0] === u[1] ? t(`換掉第 ${u[0] + 1} 張`, `Replace slide ${u[0] + 1}`) : t(`換掉第 ${u[0] + 1}–${u[1] + 1} 張`, `Replace slides ${u[0] + 1}–${u[1] + 1}`)}</button>
   </div>
   {#if mineList.length}
    <h5>{t('我的版型', 'My layouts')}</h5>
    <div class="preset-grid">{#each mineList as p (p.id)}{@render presetCard(p)}{/each}</div>
   {/if}
   <h5>{t('單張', 'One slide')}</h5>
   <div class="preset-grid">{#each singles as p (p.id)}{@render presetCard(p)}{/each}</div>
   <h5>{t('跨兩張 · 照片接過接縫', 'Across two slides · photos cross the seam')}</h5>
   <div class="preset-grid">{#each doubles as p (p.id)}{@render presetCard(p)}{/each}</div>
   <p class="hint">{sheetMode === 'add' ? t('新的一張是空框，點框裡的 + 選照片，或按「自動放照片」。', 'The new slide has empty frames: tap + in a frame to pick a photo, or use Fill for me.') : t('這一張的照片會依形狀放進新的框；框比照片多就留空框。', 'This slide’s photos move into the new frames by shape; extra frames stay empty.')}</p>
  </div>
 {:else if pop === 'fill'}
  <!-- A low strip of photos, so the frame being filled stays in view above it. -->
  <div class="strip-pop fill-pop" role="dialog" aria-label={t('放照片', 'Add a photo')} data-testid="pop-fill">
   <div class="fill-head">
    <h5>{t('選一張放進框裡', 'Pick a photo for the frame')}{#if holes.length > 1} · {t(`還有 ${holes.length} 個空框`, `${holes.length} empty frames`)}{/if}</h5>
    <button class="chip" onclick={autoFill} data-testid="fill-auto"><Icon name="wand" size={14}/>{t('其餘自動放', 'Fill the rest for me')}</button>
    <button class="chip on" onclick={closeFill} data-testid="fill-done"><Icon name="check" size={14}/>{t('完成', 'Done')}</button>
   </div>
   <div class="pop-grid fill-row">
    {#each photos as ph (ph.id)}
     <button class:used={usage.has(ph.id)} onclick={() => pickFill(ph.id)} title={ph.name} data-testid="pop-photo">{#if thumbUrls[ph.id]}<img src={thumbUrls[ph.id]} alt="" loading="lazy" draggable="false"/>{/if}</button>
    {:else}
     <p class="hint">{t('先在左側匯入照片。', 'Import photos on the left first.')}</p>
    {/each}
   </div>
  </div>
 {:else if pop === 'replace' || pop === 'add'}
  <div class="strip-pop {pop === 'add' ? '' : popSide}" style:width={pop === 'add' ? null : popW} role="dialog" aria-label={pop === 'add' ? t('加入照片', 'Add a photo') : t('替換照片', 'Replace photo')}>
   <h5>{pop === 'add' ? t(`加到第 ${store.spreadIndex + 1} 張`, `Add to slide ${store.spreadIndex + 1}`) : t('換成哪一張？', 'Replace with')}</h5>
   <div class="pop-grid">
    {#each photos as ph (ph.id)}
     <button class:used={usage.has(ph.id)} onclick={() => pop === 'add' ? addPhoto(ph.id) : replaceWith(ph.id)} title={ph.name} data-testid="pop-photo">{#if thumbUrls[ph.id]}<img src={thumbUrls[ph.id]} alt="" loading="lazy" draggable="false"/>{/if}</button>
    {:else}
     <p class="hint">{t('先在左側匯入照片。', 'Import photos on the left first.')}</p>
    {/each}
   </div>
   <p class="hint">{t('淡色的是這篇已經用過的照片。也可以直接從左側拖照片到任何位置。', 'Faded photos are already in the post. You can also drag photos from the left to any spot.')}</p>
  </div>
 {:else if pop === 'position' && single}
  <div class="strip-pop {popSide}" style:width={popW} role="dialog" aria-label={t('位置', 'Position')} data-testid="pop-position">
   <h5>{t('在這一張裡對齊', 'Align on its slide')}</h5>
   <div class="align-grid">
    <button class="chip" onclick={() => alignSlide('left')}>{t('靠左', 'Left')}</button>
    <button class="chip" onclick={() => alignSlide('center')}>{t('水平置中', 'Centre')}</button>
    <button class="chip" onclick={() => alignSlide('right')}>{t('靠右', 'Right')}</button>
    <button class="chip" onclick={() => alignSlide('top')}>{t('靠上', 'Top')}</button>
    <button class="chip" onclick={() => alignSlide('middle')}>{t('垂直置中', 'Middle')}</button>
    <button class="chip" onclick={() => alignSlide('bottom')}>{t('靠下', 'Bottom')}</button>
   </div>
   <h5>{t('跨頁', 'Across slides')}</h5>
   <div class="row-buttons">
    <button class="chip" onclick={onSeam} disabled={n < 2} data-testid="pos-seam"><Icon name="span" size={14}/>{t('放在接縫正中間', 'Centre on the seam')}</button>
    {#if single.it.t === 'block'}
     <button class="chip" onclick={() => fillSlide(false)}><Icon name="fill" size={14}/>{t('填滿這一張', 'Fill this slide')}</button>
     <button class="chip" onclick={() => fillSlide(true)} disabled={single.i >= n - 1} data-testid="pos-span2"><Icon name="span" size={14}/>{t('滿版跨兩張', 'Fill two slides')}</button>
    {/if}
   </div>
   {#if selBlock && leaves(selBlock.root).length === 1}
    <div class="row-buttons"><button class="chip" onclick={fitFrame}><Icon name="fit" size={14}/>{t('外框符合照片比例', 'Frame to photo shape')}</button></div>
   {/if}
   <p class="hint">{t('直接拖曳也可以：拖過接縫就跨到下一張，會自動對齊邊線與中線。', 'Or just drag: across a seam it spans into the next slide, snapping to edges and centres.')}</p>
  </div>
 {:else if pop === 'style' && single}
  <div class="strip-pop {popSide}" style:width={popW} role="dialog" aria-label={t('樣式', 'Style')} data-testid="pop-style">
   {#if selBlock}
    {@const b = selBlock}
    <label class="pop-row"><span>{t('外框', 'Border')}</span><input type="range" min="0" max="4" step=".1" value={b.stroke} oninput={e => b.stroke = +e.currentTarget.value} onchange={() => store.commit()}/><small>{b.stroke.toFixed(1)} mm</small></label>
    <div class="pop-row"><span>{t('外框顏色', 'Border colour')}</span><div class="swatches">{#each SWATCHES as c (c)}<button class="swatch" class:on={b.strokeColor === c} style:background={c} aria-label={c} onclick={() => store.edit(() => {b.strokeColor = c; if (!b.stroke) b.stroke = 1;})}></button>{/each}</div></div>
    <label class="pop-row"><span>{t('圓角', 'Corners')}</span><input type="range" min="0" max="14" step=".5" value={b.radius} oninput={e => b.radius = +e.currentTarget.value} onchange={() => store.commit()}/><small>{b.radius} mm</small></label>
    <label class="pop-row"><span>{t('陰影', 'Shadow')}</span><input type="range" min="0" max=".7" step=".05" value={b.shadow.opacity} oninput={e => b.shadow.opacity = +e.currentTarget.value} onchange={() => store.commit()}/><small>{Math.round(b.shadow.opacity * 100)}%</small></label>
    <div class="pop-row"><span>{t('照片', 'Photo')}</span>
     <div class="seg small">
      <button class:on={b.fill} onclick={() => setFill(true)}>{t('裁切填滿', 'Fill')}</button>
      <button class:on={!b.fill} onclick={() => setFill(false)}>{t('完整顯示', 'Whole photo')}</button>
     </div>
    </div>
    <div class="row-buttons"><button class="chip" onclick={styleAll}>{t('套用到所有照片', 'Use on every photo')}</button></div>
   {:else if selText}
    {@const tx = selText}
    <label class="pop-row"><span>{t('大小', 'Size')}</span><input type="range" min="8" max="96" step="1" value={tx.size} oninput={e => tx.size = +e.currentTarget.value} onchange={() => store.commit()}/><small>{tx.size} pt</small></label>
    <div class="pop-row"><span>{t('顏色', 'Colour')}</span><div class="swatches">{#each INK as c (c)}<button class="swatch" class:on={tx.color === c} style:background={c} aria-label={c} onclick={() => store.edit(() => {tx.color = c;})}></button>{/each}<input type="color" value={tx.color} onchange={e => store.edit(() => {tx.color = e.currentTarget.value;})} aria-label={t('自訂顏色', 'Custom colour')}/></div></div>
    <div class="pop-row"><span>{t('字形', 'Type')}</span>
     <div class="seg small">
      <button class:on={tx.bold} onclick={() => store.edit(() => {tx.bold = !tx.bold;})}><b>B</b></button>
      <button class:on={tx.italic} onclick={() => store.edit(() => {tx.italic = !tx.italic;})}><i>I</i></button>
     </div>
     <div class="seg small">
      {#each [['left', t('左', 'Left')], ['center', t('中', 'Centre')], ['right', t('右', 'Right')]] as [v, name] (v)}<button class:on={tx.align === v} onclick={() => store.edit(() => {tx.align = v as TextItem['align'];})}>{name}</button>{/each}
     </div>
    </div>
    <p class="hint">{t('字型與行距在右側「屬性」。', 'Fonts and spacing are under Properties on the right.')}</p>
   {:else if selDecor}
    {@const dc = selDecor}
    <label class="pop-row"><span>{t('透明度', 'Opacity')}</span><input type="range" min=".1" max="1" step=".05" value={dc.opacity} oninput={e => dc.opacity = +e.currentTarget.value} onchange={() => store.commit()}/><small>{Math.round(dc.opacity * 100)}%</small></label>
   {/if}
  </div>
 {:else if pop === 'layers'}
  {@const cur = spreads[store.spreadIndex]}
  <div class="strip-pop {popSide}" style:width={popW} role="dialog" aria-label={t('圖層', 'Layers')}>
   {#if single}
    <div class="row-buttons layer-moves">
     <button class="chip" onclick={() => layer('top')}>{t('移到最上', 'To front')}</button>
     <button class="chip" onclick={() => layer('up')}>{t('上移一層', 'Forward')}</button>
     <button class="chip" onclick={() => layer('down')}>{t('下移一層', 'Backward')}</button>
     <button class="chip" onclick={() => layer('bottom')}>{t('移到最下', 'To back')}</button>
    </div>
   {/if}
   <h5>{t(`第 ${store.spreadIndex + 1} 張（上面的蓋住下面的）`, `Slide ${store.spreadIndex + 1}, front first`)}</h5>
   <ul class="layer-list">
    {#each (cur?.items ?? []).slice().reverse() as it (it.id)}
     {@const ph = it.t === 'block' ? leaves(it.root)[0]?.photo : undefined}
     <li><button class:on={picked.includes(it.id)} onclick={() => {multi = []; selectItem(store.spreadIndex, it);}}>
      {#if ph && thumbUrls[ph]}<img src={thumbUrls[ph]} alt=""/>{:else}<Icon name={it.t === 'text' ? 'text' : it.t === 'decor' ? 'sparkle' : 'image'} size={16}/>{/if}
      <span>{it.t === 'text' ? (it as TextItem).text.slice(0, 24) || t('文字', 'Text') : it.t === 'decor' ? t('裝飾', 'Element') : store.photo(ph ?? '')?.name ?? t('照片', 'Photo')}</span>
     </button></li>
    {:else}
     <li class="hint">{t('這一張還是空的。', 'This slide is empty.')}</li>
    {/each}
   </ul>
  </div>
 {:else if pop === 'align' && picked.length > 1}
  <div class="strip-pop {popSide}" style:width={popW} role="dialog" aria-label={t('對齊', 'Align')}>
   <h5>{t('對齊選取的項目', 'Align the selection')}</h5>
   <div class="align-grid">
    <button class="chip" onclick={() => alignGroup('left')}>{t('靠左', 'Left')}</button>
    <button class="chip" onclick={() => alignGroup('center')}>{t('水平置中', 'Centre')}</button>
    <button class="chip" onclick={() => alignGroup('right')}>{t('靠右', 'Right')}</button>
    <button class="chip" onclick={() => alignGroup('top')}>{t('靠上', 'Top')}</button>
    <button class="chip" onclick={() => alignGroup('middle')}>{t('垂直置中', 'Middle')}</button>
    <button class="chip" onclick={() => alignGroup('bottom')}>{t('靠下', 'Bottom')}</button>
   </div>
   <h5>{t('平均分佈', 'Distribute')}</h5>
   <div class="row-buttons">
    <button class="chip" onclick={() => distributeGroup('x')} disabled={picked.length < 3}>{t('水平等距', 'Horizontally')}</button>
    <button class="chip" onclick={() => distributeGroup('y')} disabled={picked.length < 3}>{t('垂直等距', 'Vertically')}</button>
   </div>
  </div>
 {/if}

 {#if cropping}<p class="stage-hint strip-hint">{t('拖曳調整構圖，滾輪或滑桿縮放；點外面或按 Esc 完成。', 'Drag to reposition, scroll or use the slider to zoom; click outside or press Esc when done.')}</p>
 {:else if !empty && !picked.length && !pop}<p class="stage-hint quiet strip-hint">{t('點照片編輯 · 拖過接縫就跨頁 · ⇧ 點選多個 · 雙擊裁剪 · 滾輪左右捲動', 'Click a photo to edit · drag across a seam to span slides · ⇧-click for several · double-click to crop · scroll to move along')}</p>{/if}
</div>
