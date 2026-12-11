<script lang="ts">
 import {onMount} from 'svelte';
 import type {Block, Decor, Item, Leaf, Rect, TextItem} from '../model.ts';
 import {block as makeBlock, leaf as makeLeaf, text as makeText, uid} from '../model.ts';
 import {appendLeaves, blockLayout, contains, dropSide, findLeaf, freeze, insertLeaf, leaves, placePhoto, rebalance, removeLeaf, slideGap, splitSpan, swapPhotos, replacePhoto, type Cell, type Gap, type Side} from '../layout.ts';
 import {drawSpread, type Source} from '../render.ts';
 import {designArea, geometry, pageMap, pageLabel} from '../units.ts';
 import {image, images, thumbUrls} from '../cache.svelte.ts';
 import {store} from '../store.svelte.ts';
 import {dropTarget, armDrag, drag, type DragPayload} from '../drag.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {cardSideNames} from '../cards.ts';
 import {spreadPhotos} from '../autodesign.ts';
 import {flip, layoutContext} from '../actions.ts';
 import {relayout, takeOut} from '../timeline.ts';
 import Icon from './Icon.svelte';
 import PageTurn from './PageTurn.svelte';

 let {onpicker, oneditnote, onoverview}: {onpicker: () => void; oneditnote?: (id: string) => void; onoverview?: () => void} = $props();
 /**
  * Free placement: photo groups can be dragged anywhere and their frames resized. Off by default;
  * then photos stay in the layout grid, the corners of a photo move its neighbours' edges and
  * photos dropped on empty space join the layout.
  */
 const FREE = 'album-free';
 let free = $state((() => {try {return localStorage.getItem(FREE) === 'on';} catch {return false;}})());
 function toggleFree() {
  free = !free;
  try {localStorage.setItem(FREE, free ? 'on' : 'off');} catch {/* optional */}
  store.notify(free ? t('自由擺放已開啟：可以拖曳整組照片、拉外框四角縮放，拖到空白處會新增一組。', 'Free placement on: drag photo groups anywhere, resize their frames, drop on empty space for a new group.')
   : t('自由擺放已關閉：照片維持在版型格線裡，拖到空白處會加入並重新排版。', 'Free placement off: photos stay in the layout grid; dropping on empty space adds them and lays the spread out again.'));
 }
 let host: HTMLDivElement | undefined = $state();
 let canvas: HTMLCanvasElement | undefined = $state();
 let box = $state({w: 900, h: 560});
 const design = $derived(store.design!);
 const spread = $derived(store.spread!);
 /** Instagram slides: photos sit in slide templates, so a drop adds to the slide and lays it out again. */
 const post = $derived(design.kind === 'social');
 const g = $derived(geometry(design.spec, spread.kind));
 const k = $derived(Math.max(.05, Math.min((box.w - 56) / g.w, (box.h - 56) / g.h)));
 const cw = $derived(g.w * k), ch = $derived(g.h * k);
 const pagesOf = $derived(pageMap(design));

 type Feedback = {bar?: Rect; swap?: Rect; ghost?: Rect; whole?: boolean; relay?: boolean; label?: string; at?: Rect};
 let feedback = $state<Feedback | null>(null);
 /** The photo picked up and being dragged, marked where it was. */
 let lifted = $state<string | null>(null);
 $effect(() => {if (!drag.active) lifted = null;});
 let cropping = $state<string | null>(null);
 let editing = $state<string | null>(null);
 let placingNote = $state(false);
 let snaps = $state<{x: number[]; y: number[]}>({x: [], y: []});
 let hoverGap = $state<Gap | null>(null);
 let hoverNote = $state<string | null>(null);

 interface BlockInfo { b: Block; content: Rect; cells: Cell[]; gaps: Gap[] }
 const info = $derived.by(() => spread.items.filter((i): i is Block => i.t === 'block').map(b => ({b, ...blockLayout(b, store.aspectOf)}) as BlockInfo));

 onMount(() => {
  const ro = new ResizeObserver(([e]) => {box = {w: e.contentRect.width, h: e.contentRect.height};});
  ro.observe(host!);
  const offs = [dropTarget({el: () => canvas, over, leave: () => {feedback = null;}, drop}), dropTarget(spring(-1)), dropTarget(spring(1))];
  window.addEventListener('keydown', key);
  return () => {ro.disconnect(); for (const off of offs) off(); clearTimeout(springTimer); window.removeEventListener('keydown', key);};
 });

 // Layout changes from suggestions glide: each photo moves from where it was drawn to its new frame.
 let shown = new Map<string, Rect>();
 let morph: {from: Map<string, Rect>; t0: number; dur: number} | null = null;
 let seenSeq = store.morphSeq;
 let frame = $state(0);
 let raf = 0;
 const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
 const ease = (x: number) => x >= 1 ? 1 : 1 - Math.pow(1 - x, 3);
 function photoRects(items: Item[]): Map<string, Rect> {
  const out = new Map<string, Rect>();
  for (const it of items) if (it.t === 'block') for (const c of blockLayout(it, store.aspectOf).cells) {
   const size = store.sizeOf(c.leaf.photo);
   if (!out.has(c.leaf.photo)) out.set(c.leaf.photo, placePhoto(c, c.leaf, size.w, size.h, it.fill, it.align, it.valign).clip);
  }
  return out;
 }
 /** Draws a photo filling r, cropped around its centre. */
 function drawCover(ctx: CanvasRenderingContext2D, img: Source, r: Rect) {
  if (r.w <= 0 || r.h <= 0) return;
  const s = Math.max(r.w / img.width, r.h / img.height), sw = r.w / s, sh = r.h / s;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, r.x, r.y, r.w, r.h);
 }
 $effect(() => {
  if (!canvas || !spread) return;
  void images.tick; void frame;
  const view = store.preview ? {...spread, items: store.preview} : spread;
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scale = canvas.width / g.w;
  const target = photoRects(view.items), now = performance.now();
  if (store.morphSeq !== seenSeq) {
   seenSeq = store.morphSeq;
   if (shown.size && !calm) morph = {from: new Map(shown), t0: now, dur: store.preview ? 170 : 240};
  }
  const e = morph ? ease((now - morph.t0) / morph.dur) : 1;
  if (e >= 1) morph = null;
  const base = {spec: design.spec, spread: view, scale, aspectOf: store.aspectOf, sizeOf: store.sizeOf,
   image: (id: string) => image('proxy', id) as Source | undefined, asset: (id: string) => image('asset', id) as Source | undefined,
   label: store.showNames && !morph ? (id: string) => store.photo(id)?.name : undefined};
  if (morph) {
   drawSpread(ctx, {...base, hide: new Set(view.items.filter(i => i.t === 'block').map(i => i.id))});
   const cur = new Map<string, Rect>();
   ctx.save(); ctx.scale(scale, scale);
   for (const [id, r] of target) {
    const f = morph.from.get(id) ?? {x: r.x + r.w / 2, y: r.y + r.h / 2, w: 0, h: 0};
    const m = {x: f.x + (r.x - f.x) * e, y: f.y + (r.y - f.y) * e, w: f.w + (r.w - f.w) * e, h: f.h + (r.h - f.h) * e};
    cur.set(id, m);
    const img = image('proxy', id) as Source | undefined;
    if (img) drawCover(ctx, img, m); else {ctx.fillStyle = '#d8d8d4'; ctx.fillRect(m.x, m.y, m.w, m.h);}
   }
   ctx.restore();
   shown = cur;
   cancelAnimationFrame(raf);
   raf = requestAnimationFrame(() => frame++);
  } else {
   drawSpread(ctx, {...base, hide: editing ? new Set([editing]) : undefined});
   shown = target;
   if (cropping) drawCropGhost(ctx, scale);
  }
 });

 function drawCropGhost(ctx: CanvasRenderingContext2D, scale: number) {
  for (const bi of info) for (const c of bi.cells) {
   if (c.leaf.id !== cropping) continue;
   const size = store.sizeOf(c.leaf.photo), p = placePhoto(c, c.leaf, size.w, size.h, bi.b.fill, bi.b.align, bi.b.valign);
   const img = image('proxy', c.leaf.photo);
   ctx.save(); ctx.scale(scale, scale);
   ctx.fillStyle = 'rgba(16,16,20,.55)'; ctx.fillRect(0, 0, g.w, g.h);
   if (img) {
    const d = p.dest;
    const draw = () => {ctx.save(); if (c.leaf.flip) {ctx.translate(d.x * 2 + d.w, 0); ctx.scale(-1, 1);} ctx.drawImage(img, d.x, d.y, d.w, d.h); ctx.restore();};
    ctx.globalAlpha = .38; draw(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.rect(p.clip.x, p.clip.y, p.clip.w, p.clip.h); ctx.clip(); draw();
   }
   ctx.restore();
  }
 }

 // Coordinates.
 function mm(e: {clientX: number; clientY: number}) {
  const r = canvas!.getBoundingClientRect();
  return {x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k};
 }
 const px = (r: Rect) => `left:${r.x * k}px;top:${r.y * k}px;width:${r.w * k}px;height:${r.h * k}px`;
 const tol = $derived(Math.max(1.2, 7 / k));

 function hitGap(x: number, y: number): {bi: BlockInfo; gap: Gap} | undefined {
  for (const bi of [...info].reverse()) for (const gap of bi.gaps) {
   const r = gap.dir === 'row' ? {x: gap.x - tol / 2 + gap.w / 2 - .01, y: gap.y, w: tol, h: gap.h} : {x: gap.x, y: gap.y - tol / 2 + gap.h / 2, w: gap.w, h: tol};
   if (contains(r, x, y)) return {bi, gap};
  }
  return undefined;
 }
 function hitCell(x: number, y: number): {bi: BlockInfo; cell: Cell} | undefined {
  const order = spread.items.slice().reverse();
  for (const it of order) {
   if (it.t !== 'block') continue;
   const bi = info.find(i => i.b === it || i.b.id === it.id);
   if (!bi) continue;
   for (const c of bi.cells) if (contains(c, x, y)) return {bi, cell: c};
  }
  return undefined;
 }
 function hitItem(x: number, y: number): Item | undefined {
  return spread.items.slice().reverse().find(it => contains(it, x, y));
 }

 // Drop handling.
 const sideWord = (side: Side) => ({left: t('插在左邊', 'Insert on the left'), right: t('插在右邊', 'Insert on the right'), top: t('插在上方', 'Insert above'), bottom: t('插在下方', 'Insert below')})[side];
 /** What a drop at x, y would do, with the outline and the words to show while hovering. */
 function analyse(x: number, y: number, p: DragPayload) {
  if (p.asset?.kind === 'background') return {whole: true, label: t('設為背景', 'Set as background')};
  if (p.asset) {const r = {x: x - 25, y: y - 25, w: 50, h: 50}; return {ghost: r, label: t('放上裝飾', 'Place element'), at: r};}
  const hit = hitCell(x, y);
  if (hit) {
   if (p.from?.leaf === hit.cell.leaf.id) return {};
   const side = dropSide(hit.cell, x, y), c = hit.cell, s = hit.bi.b.spacing, bw = Math.max(1.4, 5 / k);
   const cell = {x: c.x, y: c.y, w: c.w, h: c.h};
   if (side === 'center') return {swap: cell, target: hit, side, at: cell, label: p.from ? t('交換位置', 'Swap places') : t('替換這張', 'Replace this photo')};
   if (post) return p.from ? {} : {relay: true, at: cell, label: t('加入這一張並重新排版', 'Add to this slide and lay out again')};
   const bar = side === 'left' ? {x: c.x - s / 2 - bw / 2, y: c.y, w: bw, h: c.h} : side === 'right' ? {x: c.x + c.w + s / 2 - bw / 2, y: c.y, w: bw, h: c.h}
    : side === 'top' ? {x: c.x, y: c.y - s / 2 - bw / 2, w: c.w, h: bw} : {x: c.x, y: c.y + c.h + s / 2 - bw / 2, w: c.w, h: bw};
   return {bar, target: hit, side, at: cell, label: sideWord(side)};
  }
  const inBlock = post ? undefined : info.slice().reverse().find(bi => contains(bi.b, x, y));
  if (inBlock) {
   const c = inBlock.content, bw = Math.max(1.4, 5 / k);
   const side: Side = x < c.x ? 'left' : x > c.x + c.w ? 'right' : y < c.y ? 'top' : 'bottom';
   const bar = side === 'left' ? {x: c.x - bw, y: c.y, w: bw, h: c.h} : side === 'right' ? {x: c.x + c.w, y: c.y, w: bw, h: c.h} : side === 'top' ? {x: c.x, y: c.y - bw, w: c.w, h: bw} : {x: c.x, y: c.y + c.h, w: c.w, h: bw};
   return {bar, append: inBlock, side, at: c, label: sideWord(side)};
  }
  if (!free) {
   // In the grid a photo already on this spread stays where it is; new photos join the layout.
   if (p.from) return {};
   return {relay: true, label: spread.items.some(i => i.t === 'block') ? t('加入並重新排版', 'Add and lay out again') : post ? t('放進這一張', 'Lay out on this slide') : t('放進這個跨頁', 'Lay out on this spread')};
  }
  const r = newRect(x, y, p.photos.length);
  return {ghost: r, at: r, label: t('新增一組照片', 'New photo group')};
 }
 function newRect(x: number, y: number, n: number): Rect {
  const page = g.pages.find(pg => x >= pg.x && x <= pg.x + pg.w) ?? g.pages[0];
  const area = designArea(design.spec, page, g.fold);
  const w = Math.min(area.w, area.w * (n > 1 ? .9 : .55)), h = Math.min(area.h, area.h * (n > 1 ? .7 : .55));
  return {x: Math.max(0, Math.min(g.w - w, x - w / 2)), y: Math.max(0, Math.min(g.h - h, y - h / 2)), w, h};
 }
 // Holding a dragged photo over ‹ or › turns to the spread before or after, to drop it there.
 let prevBtn: HTMLButtonElement | undefined = $state(), nextBtn: HTMLButtonElement | undefined = $state();
 let springing = $state(0);
 let springTimer: ReturnType<typeof setTimeout> | undefined;
 function spring(d: number) {
  const stop = () => {springing = 0; clearTimeout(springTimer);};
  return {
   el: () => d < 0 ? prevBtn : nextBtn,
   over: (_x: number, _y: number, p: DragPayload) => {
    if (p.asset || springing === d) return true;
    springing = d; clearTimeout(springTimer);
    const fire = () => {go(d); springTimer = setTimeout(fire, 900);};
    springTimer = setTimeout(fire, 550);
    return true;
   },
   leave: stop, drop: stop,
  };
 }
 /** A photo dragged from another spread comes in as a new photo here; it leaves that spread on drop. */
 const here = (p: DragPayload): DragPayload => p.from && p.from.spread !== spread.id ? {...p, from: undefined} : p;
 function takeAway(from: DragPayload['from']) {
  if (!from || from.spread === spread.id) return;
  const src = [design.cover, ...design.spreads].find(s => s?.id === from.spread);
  const b = src?.items.find(i => i.id === from.block) as Block | undefined;
  if (!src || !b || !findLeaf(b.root, from.leaf)) return;
  if (!removeLeaf(b, from.leaf)) src.items = src.items.filter(i => i.id !== b.id);
  else rebalance(b, store.aspectOf, false);
 }
 function over(cx: number, cy: number, p: DragPayload) {
  p = here(p);
  const {x, y} = mm({clientX: cx, clientY: cy});
  const a = analyse(x, y, p) as Feedback;
  feedback = {bar: a.bar, swap: a.swap, ghost: a.ghost, whole: a.whole, relay: a.relay, label: a.label, at: a.at};
  return true;
 }
 function drop(cx: number, cy: number, dragged: DragPayload) {
  feedback = null;
  const p = here(dragged), away = dragged.from;
  const {x, y} = mm({clientX: cx, clientY: cy});
  const a = analyse(x, y, p) as {target?: {bi: BlockInfo; cell: Cell}; side?: Side | 'center'; append?: BlockInfo; ghost?: Rect; whole?: boolean; relay?: boolean};
  if (!p.asset && !a.target && !a.append && !a.ghost && !a.relay) return;
  const index = design.spreads.indexOf(spread);
  // A photo dragged from another spread on the timeline moves here rather than appearing twice.
  const moveFromTimeline = () => {if (p.origin === 'timeline' && !p.from) takeOut(design, index, p.photos, layoutContext()); takeAway(away);};
  if (a.relay) {
   store.morphSeq++;
   store.edit(() => {
    const ids = [...spreadPhotos(spread).filter(id => !p.photos.includes(id)), ...p.photos];
    moveFromTimeline();
    relayout(spread, ids, layoutContext(), index + 1);
    store.selection = null;
   });
   return;
  }
  store.edit(() => {
   if (!p.asset) moveFromTimeline();
   if (p.asset) {
    if (a.whole) spread.bg.asset = p.asset.id;
    else if (p.asset.kind === 'decor') {
     const asset = store.project!.assets.find(s => s.id === p.asset!.id);
     const ar = asset?.width && asset.height ? asset.width / asset.height : 1;
     const w = 50, h = w / ar;
     const d: Decor = {t: 'decor', id: uid(), asset: p.asset.id, x: x - w / 2, y: y - h / 2, w, h, opacity: 1};
     spread.items.push(d); store.selection = {t: 'decor', id: d.id};
    }
    return;
   }
   let incoming: Leaf[];
   if (p.from) {
    const srcBlock = spread.items.find(i => i.id === p.from!.block) as Block | undefined;
    const srcLeaf = srcBlock && findLeaf(srcBlock.root, p.from.leaf);
    if (!srcBlock || !srcLeaf) return;
    if (a.target && a.side === 'center') {
     swapPhotos(srcLeaf, a.target.cell.leaf);
     rebalance(srcBlock, store.aspectOf, false);
     if (a.target.bi.b !== srcBlock) rebalance(a.target.bi.b, store.aspectOf, false);
     return;
    }
    if (!removeLeaf(srcBlock, srcLeaf.id)) {
     if (a.target?.bi.b === srcBlock || a.append?.b === srcBlock) return;
     spread.items = spread.items.filter(i => i.id !== srcBlock.id);
    } else rebalance(srcBlock, store.aspectOf, false);
    incoming = [{...srcLeaf, cx: .5, cy: .5, zoom: 1, inset: undefined}];
   } else incoming = p.photos.map(makeLeaf);
   if (a.target && a.side && a.side !== 'center') {
    insertLeaf(a.target.bi.b, a.target.cell.leaf.id, a.side, incoming);
    rebalance(a.target.bi.b, store.aspectOf, false);
    store.selection = {t: 'leaf', block: a.target.bi.b.id, leaf: incoming[0].id};
   } else if (a.target && a.side === 'center') {
    replacePhoto(a.target.cell.leaf, incoming[0].photo);
    if (incoming.length > 1) insertLeaf(a.target.bi.b, a.target.cell.leaf.id, 'right', incoming.slice(1));
    rebalance(a.target.bi.b, store.aspectOf, false);
   } else if (a.append && a.side) {
    appendLeaves(a.append.b, incoming, a.side as Side);
    rebalance(a.append.b, store.aspectOf, false);
   } else if (a.ghost) {
    const root = incoming.length === 1 ? incoming[0] : {t: 'split' as const, id: uid(), dir: 'row' as const, kids: incoming, w: incoming.map(() => 1)};
    const b = makeBlock(a.ghost, root, {...store.user.defaults, spacing: design.spec.spacing});
    rebalance(b, store.aspectOf, true);
    spread.items.push(b);
    store.selection = {t: 'block', id: b.id};
   }
  });
 }

 // Pointer interaction on the canvas.
 type Action =
  | {type: 'move'; item: Item; sx: number; sy: number; x0: number; y0: number; moved: boolean}
  | {type: 'resize'; item: Item; corner: string; sx: number; sy: number; r0: Rect}
  | {type: 'gap'; b: Block; gap: Gap; last: number; span: number; alt: boolean; cell?: Cell}
  | {type: 'pan'; leaf: Leaf; overflowX: number; overflowY: number; last: {x: number; y: number}}
  | {type: 'corner'; parts: {gap: {split: Gap['split']; index: number}; span: number; axis: 'x' | 'y'}[]; start: {x: number; y: number}; done: {x: number; y: number}; size: {w: number; h: number}; sign: {x: number; y: number}};
 let action = $state.raw<Action | null>(null);

 function pointerdown(e: PointerEvent) {
  if (e.button !== 0 || !canvas) return;
  const {x, y} = mm(e);
  if (placingNote) {
   placingNote = false;
   const id = uid();
   store.edit(() => spread.notes.push({id, x, y, text: '', from: 'client', done: false, at: Date.now()}));
   oneditnote?.(id);
   return;
  }
  if (cropping) {
   const hit = hitCell(x, y);
   if (hit?.cell.leaf.id === cropping) {
    const size = store.sizeOf(hit.cell.leaf.photo), p = placePhoto(hit.cell, hit.cell.leaf, size.w, size.h, hit.bi.b.fill);
    action = {type: 'pan', leaf: hit.cell.leaf, overflowX: p.dest.w - p.clip.w, overflowY: p.dest.h - p.clip.h, last: {x, y}};
    capture(e); return;
   }
   cropping = null; store.commit();
  }
  if (editing) {editing = null; store.commit();}
  const top = hitItem(x, y);
  if (top && top.t !== 'block') {
   store.selection = top.t === 'text' ? {t: 'text', id: top.id} : {t: 'decor', id: top.id};
   action = {type: 'move', item: top, sx: x, sy: y, x0: top.x, y0: top.y, moved: false};
   capture(e); return;
  }
  const gap = hitGap(x, y);
  if (gap) {
   const b = gap.bi.b;
   freeze(b, store.aspectOf);
   const fresh = blockLayout(b, store.aspectOf);
   const live = fresh.gaps.find(gg => gg.split.id === gap.gap.split.id && gg.index === gap.gap.index) ?? gap.gap;
   const along = live.dir === 'row' ? x : y;
   const before = fresh.cells.find(c => live.dir === 'row' ? Math.abs(c.x + c.w - live.x) < .01 && c.y <= y && c.y + c.h >= y : Math.abs(c.y + c.h - live.y) < .01 && c.x <= x && c.x + c.w >= x);
   action = {type: 'gap', b, gap: live, last: along, span: splitSpan(fresh.cells, live.split, b.spacing), alt: e.altKey, cell: before};
   store.selection = {t: 'block', id: b.id};
   capture(e); return;
  }
  const hit = hitCell(x, y);
  if (hit) {
   store.selection = {t: 'leaf', block: hit.bi.b.id, leaf: hit.cell.leaf.id};
   const leafId = hit.cell.leaf.id, blockId = hit.bi.b.id, photo = hit.cell.leaf.photo;
   // Drag at once, or hold a moment to pick the photo up: it follows the pointer and its place is
   // marked until it lands on another photo (swap), beside one (insert) or another spread.
   armDrag(e, () => {lifted = leafId; return {photos: [photo], from: {spread: spread.id, block: blockId, leaf: leafId}};},
    {thumb: thumbUrls[photo], label: store.photo(photo)?.name}, {touchAxis: 'any', hold: true});
   return;
  }
  if (top && top.t === 'block') {
   store.selection = {t: 'block', id: top.id};
   if (!free) return;
   action = {type: 'move', item: top, sx: x, sy: y, x0: top.x, y0: top.y, moved: false};
   capture(e); return;
  }
  store.selection = null;
 }
 function capture(e: PointerEvent) { (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId); }
 function snapLines() {
  const xs = [g.trim.x, g.trim.x + g.trim.w, ...g.safe.flatMap(s => [s.x, s.x + s.w]), ...g.pages.map(p => p.x + p.w / 2), 0, g.w];
  const ys = [g.trim.y, g.trim.y + g.trim.h, ...g.safe.flatMap(s => [s.y, s.y + s.h]), g.h / 2, 0, g.h];
  if (g.fold !== undefined) xs.push(g.fold);
  return {xs, ys};
 }
 function snap(v: number, size: number, lines: number[]): {v: number; line?: number} {
  const th = Math.max(1, 6 / k);
  let best: {d: number; v: number; line: number} | undefined;
  for (const l of lines) for (const off of [0, size / 2, size]) {
   const d = Math.abs(v + off - l);
   if (d < th && (!best || d < best.d)) best = {d, v: l - off, line: l};
  }
  return best ? {v: best.v, line: best.line} : {v};
 }
 function pointermove(e: PointerEvent) {
  const {x, y} = mm(e);
  if (!action) {
   // Over a handle or the photo toolbar nothing on the canvas is hovered.
   if (e.target !== canvas) {hoverGap = null; return;}
   const gp = !cropping && !placingNote ? hitGap(x, y) : undefined;
   hoverGap = gp ? gp.gap : null;
   canvas!.style.cursor = gp ? (gp.gap.dir === 'row' ? 'col-resize' : 'row-resize') : cropping ? 'grab' : placingNote ? 'crosshair' : hitCell(x, y) ? 'grab' : 'default';
   return;
  }
  if (action.type === 'move') {
   const it = action.item;
   const nx = action.x0 + x - action.sx, ny = action.y0 + y - action.sy;
   if (!action.moved && Math.hypot(x - action.sx, y - action.sy) < 1) return;
   action.moved = true;
   const lines = snapLines();
   const sx = e.shiftKey ? {v: nx} : snap(nx, it.w, lines.xs), sy = e.shiftKey ? {v: ny} : snap(ny, it.h, lines.ys);
   it.x = sx.v; it.y = sy.v;
   snaps = {x: sx.line !== undefined ? [sx.line] : [], y: sy.line !== undefined ? [sy.line] : []};
  } else if (action.type === 'resize') {
   const it = action.item, r = action.r0, dx = x - action.sx, dy = y - action.sy, c = action.corner;
   let nx = r.x, ny = r.y, nw = r.w, nh = r.h;
   if (c.includes('l')) {nx = r.x + dx; nw = r.w - dx;}
   if (c.includes('r')) nw = r.w + dx;
   if (c.includes('t')) {ny = r.y + dy; nh = r.h - dy;}
   if (c.includes('b')) nh = r.h + dy;
   // Shift keeps the proportions (elements always keep theirs).
   if (it.t === 'decor' || e.shiftKey) {
    const ar = r.w / r.h;
    if (Math.abs(nw - r.w) / r.w > Math.abs(nh - r.h) / r.h) nh = nw / ar; else nw = nh * ar;
    if (c.includes('l')) nx = r.x + r.w - nw;
    if (c.includes('t')) ny = r.y + r.h - nh;
   }
   if (nw >= 8 && nh >= 6) Object.assign(it, {x: nx, y: ny, w: nw, h: nh});
  } else if (action.type === 'gap') {
   const along = action.gap.dir === 'row' ? x : y, delta = along - action.last;
   action.last = along;
   if (action.alt && action.cell) {
    const l = action.cell.leaf, size = action.gap.dir === 'row' ? action.cell.w : action.cell.h;
    l.inset = Math.max(.2, Math.min(1, (l.inset ?? 1) + delta * 2 / size));
   } else slideGap(action.gap, action.span, delta, 6);
  } else if (action.type === 'corner') {
   // From where the drag began; with Shift the photo keeps its proportions, the larger change leading.
   let dx = x - action.start.x, dy = y - action.start.y;
   const {size, sign} = action;
   if (e.shiftKey && action.parts.length === 2) {
    const gw = sign.x * dx, gh = sign.y * dy;
    if (Math.abs(gw) / size.w >= Math.abs(gh) / size.h) dy = sign.y * gw * size.h / size.w;
    else dx = sign.x * gh * size.w / size.h;
   }
   for (const part of action.parts) slideGap(part.gap, part.span, part.axis === 'x' ? dx - action.done.x : dy - action.done.y, 6);
   action.done = {x: dx, y: dy};
  } else if (action.type === 'pan') {
   const dx = x - action.last.x, dy = y - action.last.y;
   action.last = {x, y};
   const l = action.leaf;
   if (action.overflowX > .01) l.cx = Math.max(0, Math.min(1, l.cx - (l.flip ? -dx : dx) / action.overflowX));
   if (action.overflowY > .01) l.cy = Math.max(0, Math.min(1, l.cy - dy / action.overflowY));
  }
 }
 function pointerup() {
  if (action && (action.type !== 'move' || action.moved)) store.commit();
  action = null; snaps = {x: [], y: []};
 }
 function handleDown(e: PointerEvent, item: Item, corner: string) {
  e.stopPropagation();
  const {x, y} = mm(e);
  if (item.t === 'block' && !item.fill) freeze(item, store.aspectOf);
  action = corner === 'move' ? {type: 'move', item, sx: x, sy: y, x0: item.x, y0: item.y, moved: false} : {type: 'resize', item, corner, sx: x, sy: y, r0: {x: item.x, y: item.y, w: item.w, h: item.h}};
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
 }
 /** The gaps along each edge of a cell: dragging a photo's corner moves these. */
 function edgeGaps(gaps: Gap[], c: Rect) {
  const e = .05;
  const along = (g: Gap) => g.dir === 'row' ? g.y <= c.y + e && g.y + g.h >= c.y + c.h - e : g.x <= c.x + e && g.x + g.w >= c.x + c.w - e;
  const find = (f: (g: Gap) => boolean) => gaps.find(g => along(g) && f(g));
  return {
   l: find(g => g.dir === 'row' && Math.abs(g.x + g.w - c.x) < e), r: find(g => g.dir === 'row' && Math.abs(g.x - c.x - c.w) < e),
   t: find(g => g.dir === 'col' && Math.abs(g.y + g.h - c.y) < e), b: find(g => g.dir === 'col' && Math.abs(g.y - c.y - c.h) < e),
  };
 }
 function cornerDown(e: PointerEvent, corner: string) {
  e.stopPropagation();
  const s = store.selection;
  if (s?.t !== 'leaf') return;
  const b = spread.items.find(i => i.id === s.block) as Block | undefined;
  if (!b) return;
  freeze(b, store.aspectOf);
  const fresh = blockLayout(b, store.aspectOf), cell = fresh.cells.find(c => c.leaf.id === s.leaf);
  if (!cell) return;
  const edges = edgeGaps(fresh.gaps, cell), parts: {gap: Gap; span: number; axis: 'x' | 'y'}[] = [];
  const h = corner.includes('l') ? edges.l : edges.r, v = corner.includes('t') ? edges.t : edges.b;
  if (h) parts.push({gap: h, span: splitSpan(fresh.cells, h.split, b.spacing), axis: 'x'});
  if (v) parts.push({gap: v, span: splitSpan(fresh.cells, v.split, b.spacing), axis: 'y'});
  if (!parts.length) return;
  action = {type: 'corner', parts, start: mm(e), done: {x: 0, y: 0}, size: {w: cell.w, h: cell.h}, sign: {x: corner.includes('l') ? -1 : 1, y: corner.includes('t') ? -1 : 1}};
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
 }
 function dblclick(e: MouseEvent) {
  const {x, y} = mm(e);
  const top = hitItem(x, y);
  if (top?.t === 'text') {editing = top.id; store.selection = {t: 'text', id: top.id}; return;}
  const hit = hitCell(x, y);
  if (hit && hit.bi.b.fill) {cropping = hit.cell.leaf.id; store.selection = {t: 'leaf', block: hit.bi.b.id, leaf: hit.cell.leaf.id};}
 }
 function wheel(e: WheelEvent) {
  if (!cropping) return;
  e.preventDefault();
  for (const bi of info) for (const c of bi.cells) if (c.leaf.id === cropping) c.leaf.zoom = Math.max(1, Math.min(6, c.leaf.zoom * (1 - e.deltaY * .0015)));
 }
 function fitFrame(b: Block) { store.edit(() => rebalance(b, store.aspectOf, true)); }

 export function startCrop(leafId: string) {
  const bi = info.find(i => i.cells.some(c => c.leaf.id === leafId));
  if (bi && !bi.b.fill) store.edit(() => freeze(bi.b, store.aspectOf));
  cropping = leafId;
 }
 export function stopCrop() { if (cropping) {cropping = null; store.commit();} }
 export function addNote() { placingNote = true; }
 export function addText() {
  const page = g.pages[g.pages.length - 1];
  const area = designArea(design.spec, page, g.fold);
  const it = makeText({x: area.x + area.w * .15, y: area.y + area.h * .42, w: area.w * .7, h: 18}, t('雙擊編輯文字', 'Double-click to edit'));
  store.edit(() => spread.items.push(it));
  store.selection = {t: 'text', id: it.id};
 }

 function removeSelected() {
  const s = store.selection;
  if (!s) return;
  store.edit(() => {
   if (s.t === 'leaf') {
    const b = spread.items.find(i => i.id === s.block) as Block | undefined;
    if (!b) return;
    if (!removeLeaf(b, s.leaf)) spread.items = spread.items.filter(i => i.id !== b.id);
    else rebalance(b, store.aspectOf, false);
    // A slide closes the gap: the photos left take the template that suits their number.
    if (post) {const ids = spreadPhotos(spread); if (ids.length) relayout(spread, ids, layoutContext());}
   } else if (s.t === 'block' || s.t === 'text' || s.t === 'decor') spread.items = spread.items.filter(i => i.id !== s.id);
   store.selection = null;
  });
 }
 function key(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (el?.closest?.('input, textarea, select, [contenteditable="true"]') || store.browser.open || store.theater || store.modal) return;
  if (e.key === 'Escape') {if (cropping) stopCrop(); else if (placingNote) placingNote = false; else store.selection = null; return;}
  if ((e.key === 'Backspace' || e.key === 'Delete') && store.selection) {e.preventDefault(); removeSelected(); return;}
  if (e.key === 'PageDown' || e.key === ']') {e.preventDefault(); go(1); return;}
  if (e.key === 'PageUp' || e.key === '[') {e.preventDefault(); go(-1); return;}
  const s = store.selection;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // With nothing or a photo selected, ← → turn the page; a selected text box or element moves instead.
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && (!s || s.t === 'leaf') && !cropping) {e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); return;}
  if ((e.key === 'm' || e.key === 'M') && !cropping) {e.preventDefault(); mirrorSpread(); return;}
  if (e.key.startsWith('Arrow') && s && s.t !== 'leaf' && s.t !== 'print' && s.t !== 'slide') {
   const it = store.item(s.id);
   if (!it) return;
   e.preventDefault();
   const step = e.shiftKey ? 10 : 1;
   if (e.key === 'ArrowLeft') it.x -= step; if (e.key === 'ArrowRight') it.x += step;
   if (e.key === 'ArrowUp') it.y -= step; if (e.key === 'ArrowDown') it.y += step;
   store.commit();
  }
 }
 function mirrorSpread() {
  if (!spread.items.length) return;
  store.morphSeq++;
  store.edit(() => flip(spread));
 }
 function go(d: number) {
  const n = design.spreads.length;
  const min = design.cover ? -1 : 0;
  store.spreadIndex = Math.max(min, Math.min(n - 1, store.spreadIndex + d));
  store.selection = null; cropping = null; editing = null;
 }

 const selectedRect = $derived.by(() => {
  const s = store.selection;
  if (!s || s.t === 'print' || s.t === 'slide') return null;
  if (s.t === 'leaf') {
   const bi = info.find(i => i.b.id === s.block);
   const c = bi?.cells.find(cc => cc.leaf.id === s.leaf);
   if (!bi || !c) return null;
   const size = store.sizeOf(c.leaf.photo);
   return {leaf: placePhoto(c, c.leaf, size.w, size.h, bi.b.fill, bi.b.align, bi.b.valign).clip, item: bi.b as Item};
  }
  const it = store.item(s.id);
  return it ? {item: it} : null;
 });
 /** The selected photo: its block, cell, visible frame and which corners can be dragged. */
 const sel = $derived.by(() => {
  const s = store.selection;
  if (s?.t !== 'leaf') return null;
  const bi = info.find(i => i.b.id === s.block);
  const cell = bi?.cells.find(c => c.leaf.id === s.leaf);
  if (!bi || !cell) return null;
  const size = store.sizeOf(cell.leaf.photo);
  const clip = placePhoto(cell, cell.leaf, size.w, size.h, bi.b.fill, bi.b.align, bi.b.valign).clip;
  const e = edgeGaps(bi.gaps, cell);
  const corners = (['tl', 'tr', 'bl', 'br'] as const).filter(c => (c.includes('l') ? e.l : e.r) || (c.includes('t') ? e.t : e.b));
  return {b: bi.b, leaf: cell.leaf, cell: {x: cell.x, y: cell.y, w: cell.w, h: cell.h} as Rect, clip, corners};
 });
 /**
  * The photo toolbar goes where it covers nothing the photo needs: above it, else below it, else
  * inside it under the corner handles. It stays in the visible part of the stage, clear of the
  * hint along the bottom and of revision notes.
  */
 let barW = $state(330), barH = $state(38);
 const barAt = $derived.by(() => {
  if (!sel) return null;
  const room = Math.max(0, (box.h - ch) / 2) + 12, gap = 14, H = barH || 38, W = barW || 330;
  const x = Math.max(W / 2 - 14, Math.min(cw - W / 2 + 14, (sel.clip.x + sel.clip.w / 2) * k));
  const top = sel.clip.y * k, bottom = (sel.clip.y + sel.clip.h) * k;
  const ceil = 4 - room, floor = ch + room - 4 - (cropping || placingNote || drag.active ? 46 : 0);
  const outside = [top - gap - H, bottom + gap].filter(y => y >= ceil && y + H <= floor);
  const spots = [...outside, top + 18, bottom - 18 - H];
  const pins = spread.notes.map(n => ({x: n.x * k, y: n.y * k}));
  const clear = (y: number) => !pins.some(p => Math.abs(p.x - x) < W / 2 + 14 && p.y > y - 14 && p.y < y + H + 14);
  return {x, y: spots.find(clear) ?? spots[0]};
 });
 function setFill(v: boolean) {
  const b = sel?.b;
  if (!b) return;
  store.edit(() => {if (v) freeze(b, store.aspectOf); else b.fill = false;});
 }
 function flipLeaf() { const l = sel?.leaf; if (l) store.edit(() => {l.flip = !l.flip;}); }
 const gapPill = $derived(hoverGap ? {x: (hoverGap.x + hoverGap.w / 2) * k, y: (hoverGap.y + hoverGap.h / 2) * k, row: (hoverGap as Gap).dir === 'row'} : null);
 const empty = $derived(!spread.items.length);
 const warnings = $derived.by(() => {
  if (!store.showWarnings) return [];
  const out: {x: number; y: number; ratio: number; name: string}[] = [];
  for (const bi of info) for (const c of bi.cells) {
   const ph = store.photo(c.leaf.photo);
   if (!ph) continue;
   const p = placePhoto(c, c.leaf, ph.width, ph.height, bi.b.fill, bi.b.align, bi.b.valign);
   const ratio = 25.4 / p.scale / design.spec.dpi;
   if (ratio < 1) out.push({x: p.clip.x + p.clip.w, y: p.clip.y, ratio, name: ph.name});
  }
  return out;
 });
 // Albums turn their pages when the spread changes, as in theater mode and the preview window. The
 // turn plays over the stage, which hides meanwhile; adding, cutting or joining spreads starts afresh.
 const album = $derived(design.kind === 'album');
 const views = $derived(design.cover ? [design.cover, ...design.spreads] : design.spreads);
 const offset = $derived(design.cover ? 1 : 0);
 const structure = $derived(`${design.id}:${design.cover?.id ?? ''}:${design.spreads.map(s => s.id).join(',')}`);
 let turning = $state(false);
 const label = $derived(store.spreadIndex === -1 ? t('封面', 'Cover') : post ? `${t('第 ', 'Slide ')}${store.spreadIndex + 1}${t(' 張', '')}` : design.kind === 'card' ? pageLabel(pagesOf[store.spreadIndex] ?? [1], cardSideNames(design), ui.lang) : t('第 ', 'Pages ') + pageLabel(pagesOf[store.spreadIndex] ?? [1]) + t(' 頁', ''));
 const textItem = $derived(editing ? spread.items.find(i => i.id === editing) as TextItem | undefined : undefined);
 const singleShade = $derived(spread.kind === 'single' && spread.side ? spread.side : undefined);
</script>

<div class="designer">
 <div class="designer-bar">
  <div class="spread-nav">
   <button class="icon-btn" class:spring={springing === -1} bind:this={prevBtn} onclick={() => go(-1)} disabled={store.spreadIndex <= (design.cover ? -1 : 0)} title={post ? t('上一張 (←)', 'Previous slide (←)') : t('上一跨頁 (←)', 'Previous spread (←)')} aria-label={post ? t('上一張', 'Previous slide') : t('上一跨頁', 'Previous spread')}><Icon name="left"/></button>
   <span class="spread-label">{label} <small>{store.spreadIndex + 1} / {design.spreads.length}</small></span>
   <button class="icon-btn" class:spring={springing === 1} bind:this={nextBtn} onclick={() => go(1)} disabled={store.spreadIndex >= design.spreads.length - 1} title={post ? t('下一張 (→)', 'Next slide (→)') : t('下一跨頁 (→)', 'Next spread (→)')} aria-label={post ? t('下一張', 'Next slide') : t('下一跨頁', 'Next spread')}><Icon name="right"/></button>
  </div>
  {#if onoverview}<button class="chip ghost" onclick={onoverview} title={post ? t('看這篇貼文的每一張', 'See every slide of the post') : t('看整本的所有跨頁', 'See every spread of the book')}><Icon name="grid" size={15}/>{t('總覽', 'Overview')}</button>{/if}
  <span class="bar-sep"></span>
  <div class="bar-tools">
   <button class="chip ghost" onclick={addText} title={t('新增文字框 (T)', 'Add text box (T)')}><Icon name="text" size={15}/>{t('文字', 'Text')}</button>
   {#if !post}<button class="chip ghost" onclick={onpicker} title={t('從版型庫挑一個版型', 'Pick from the layout library')}><Icon name="layout" size={15}/>{t('版型庫', 'Library')}</button>{/if}
   <button class="chip ghost" class:on={placingNote} aria-pressed={placingNote} onclick={() => placingNote = !placingNote} title={t('在跨頁上點一下放置修改備註', 'Click on the spread to place a revision note')}><Icon name="note" size={15}/>{t('備註', 'Note')}</button>
   <button class="chip ghost" onclick={mirrorSpread} disabled={empty} title={t('左右鏡像整個跨頁 (M)', 'Mirror the whole spread (M)')}><Icon name="mirror" size={15}/>{t('鏡像', 'Mirror')}</button>
   <button class="chip ghost" class:on={free} aria-pressed={free} onclick={toggleFree} title={t('開啟後可以把照片組拖到任何位置、自由縮放外框', 'When on, photo groups can go anywhere and their frames resize freely')}><Icon name="free" size={15}/>{t('自由擺放', 'Free placement')}</button>
  </div>
  <span class="tabs-fill"></span>
  <div class="view-toggles" role="group" aria-label={t('顯示', 'Show')}>
   <button class="chip ghost small" class:on={store.showGuides} aria-pressed={store.showGuides} onclick={() => store.showGuides = !store.showGuides} title={t('出血、安全邊界和裝訂線', 'Bleed, safe area and gutter')}><Icon name="guides" size={14}/>{t('參考線', 'Guides')}</button>
   <button class="chip ghost small" class:on={store.showNames} aria-pressed={store.showNames} onclick={() => store.showNames = !store.showNames}>{t('檔名', 'Names')}</button>
   <button class="chip ghost small" class:on={store.showWarnings} aria-pressed={store.showWarnings} onclick={() => store.showWarnings = !store.showWarnings} title={t('放太大、印出來會糊的照片標上警示', 'Flag photos enlarged too far to print sharply')}>{t('解析度', 'Resolution')}</button>
  </div>
 </div>
 <div class="stage-host" bind:this={host}>
  <!-- Moves and releases are handled here, so drags that start on a handle (captured there) reach them too. -->
  <div class="spread-stage" class:previewing={!!store.preview} class:turning style:width="{cw}px" style:height="{ch}px" role="presentation" onpointermove={pointermove} onpointerup={pointerup} onpointercancel={pointerup}>
   <canvas bind:this={canvas} class="spread-canvas" style:width="{cw}px" style:height="{ch}px"
    onpointerdown={pointerdown} ondblclick={dblclick} onwheel={wheel}></canvas>
   <div class="overlay" aria-hidden="true">
    {#if singleShade}
     <div class="single-note">{singleShade === 'right' ? t('首頁（右頁起始）', 'First page (right start)') : t('末頁', 'Last page')}</div>
    {/if}
    {#if store.showGuides && !cropping}
     <svg class="guides" width={cw} height={ch} viewBox="0 0 {g.w} {g.h}" preserveAspectRatio="none">
      <path d="M0 0H{g.w}V{g.h}H0Z M{g.trim.x} {g.trim.y}V{g.trim.y + g.trim.h}H{g.trim.x + g.trim.w}V{g.trim.y}Z" fill="rgba(226,92,150,.14)" fill-rule="evenodd"/>
      <rect x={g.trim.x} y={g.trim.y} width={g.trim.w} height={g.trim.h} fill="none" stroke="#e25c96" stroke-width={1.2 / k} vector-effect="non-scaling-stroke"/>
      {#each g.safe as s (s.x)}<rect x={s.x} y={s.y} width={s.w} height={s.h} fill="none" stroke="#3fa66a" stroke-dasharray="5 4" stroke-width="1" vector-effect="non-scaling-stroke"/>{/each}
      {#if g.gutter}<rect x={g.gutter.x} y={g.trim.y} width={g.gutter.w} height={g.trim.h} fill="rgba(63,166,106,.08)"/>{/if}
      {#if g.fold !== undefined}<line x1={g.fold} x2={g.fold} y1="0" y2={g.h} stroke="rgba(0,0,0,.35)" stroke-dasharray="3 3" stroke-width="1" vector-effect="non-scaling-stroke"/>{/if}
      {#if g.spine}<rect x={g.spine.x} y={g.trim.y} width={g.spine.w} height={g.trim.h} fill="rgba(51,117,206,.08)" stroke="#3375ce" stroke-dasharray="4 3" stroke-width="1" vector-effect="non-scaling-stroke"/>{/if}
     </svg>
    {/if}
    {#each snaps.x as sx (sx)}<div class="snap-line v" style="left:{sx * k}px"></div>{/each}
    {#each snaps.y as sy (sy)}<div class="snap-line h" style="top:{sy * k}px"></div>{/each}
    {#if hoverGap}<div class="gap-hover" style={px(hoverGap)}></div>{/if}
    {#if gapPill && !action}<div class="gap-pill" style="left:{gapPill.x}px;top:{gapPill.y}px">{gapPill.row ? '⇔' : '⇕'} {t('拖曳調整兩邊大小', 'Drag to resize both sides')}</div>{/if}
    {#each info as bi (bi.b.id)}
     {#if store.selection && ((store.selection.t === 'block' && store.selection.id === bi.b.id) || (store.selection.t === 'leaf' && store.selection.block === bi.b.id))}
      <div class="zone-outline" style={px(bi.b)}></div>
     {/if}
    {/each}
    {#if selectedRect?.leaf}<div class="leaf-outline" style={px(selectedRect.leaf)}></div>{/if}
    {#if selectedRect && !cropping}
     {@const it = selectedRect.item}
     {#if it.t !== 'block'}<div class="item-outline" style={px(it)}></div>{/if}
     {#if it.t !== 'block' || free}
      <div class="handles" style={px(it)}>
       <!-- With a photo selected, the move handle is part of its toolbar so the two never cover each other. -->
       {#if it.t === 'block' && !sel}
        <button class="grab-bar" title={t('拖曳移動，雙擊讓外框貼合照片', 'Drag to move; double-click to fit the frame to the photos')} onpointerdown={e => handleDown(e, it, 'move')} ondblclick={() => fitFrame(it)}><Icon name="move" size={14}/></button>
       {/if}
       {#each ['tl', 'tr', 'bl', 'br'] as c (c)}<span role="presentation" class="handle {c}" class:text={it.t !== 'block'} title={it.t === 'decor' ? undefined : t('拖曳縮放；按住 Shift 維持比例', 'Drag to resize; hold Shift to keep the proportions')} onpointerdown={e => handleDown(e, it, c)}></span>{/each}
      </div>
     {:else if sel?.corners.length}
      <!-- In the grid, a photo's corners move the edges it shares with its neighbours. -->
      <div class="handles leaf-handles" style={px(sel.cell)}>
       {#each sel.corners as c (c)}<span role="presentation" class="handle round {c}" title={t('拖曳調整這張的大小；按住 Shift 維持比例', 'Drag to resize this photo; hold Shift to keep its proportions')} onpointerdown={e => cornerDown(e, c)}></span>{/each}
      </div>
     {/if}
    {/if}
    {#each warnings as w, i (i)}
     <span class="res-warning" class:severe={w.ratio < .4} style="left:{w.x * k - 22}px;top:{w.y * k + 4}px" title={`${w.name}: ${Math.round(w.ratio * 100)}% ${t('的建議解析度', 'of the recommended resolution')}`}>▲<small>{Math.round(w.ratio * 100)}%</small></span>
    {/each}
    {#each spread.notes as n, i (n.id)}
     <button class="note-pin" class:done={n.done} style="left:{n.x * k}px;top:{n.y * k}px" onpointerenter={() => hoverNote = n.id} onpointerleave={() => hoverNote = null} onclick={() => oneditnote?.(n.id)}>{i + 1}</button>
     {#if hoverNote === n.id && n.text}<div class="note-bubble" style="left:{n.x * k + 14}px;top:{n.y * k + 14}px">{n.text}</div>{/if}
    {/each}
    {#if lifted}
     {@const from = info.flatMap(bi => bi.cells).find(c => c.leaf.id === lifted)}
     {#if from}<div class="lifted-from" style={px(from)} data-testid="lifted-from"></div>{/if}
    {/if}
    {#if feedback?.bar}<div class="insert-bar" style={px(feedback.bar)}></div>{/if}
    {#if feedback?.swap}<div class="swap-target" style={px(feedback.swap)}></div>{/if}
    {#if feedback?.ghost}<div class="new-zone" style={px(feedback.ghost)}></div>{/if}
    {#if feedback?.whole || feedback?.relay}<div class="new-zone" style="inset:0"></div>{/if}
    {#if feedback?.label}
     {@const r = feedback.at}
     <!-- Near the top of the target, clear of the photo under the pointer. -->
     <div class="drop-label" style={r ? `left:${(r.x + r.w / 2) * k}px;top:${Math.min(r.y * k + 26, (r.y + r.h / 2) * k)}px` : 'left:50%;top:26px'}>{feedback.label}</div>
    {/if}
    {#if empty && !feedback}
     <div class="stage-empty"><Icon name="images" size={30} stroke={1.4}/><b>{t('把照片拖到這裡', 'Drag photos here')}</b><span>{t('從左側照片面板或下方時間軸拖進來，會自動排好版面。', 'From the photos panel or the timeline; they are laid out for you.')}</span></div>
    {/if}
   </div>
   {#if sel && !feedback && !textItem && !drag.active}
    <div class="leaf-bar" style="left:{barAt!.x}px;top:{barAt!.y}px" bind:offsetWidth={barW} bind:offsetHeight={barH} role="toolbar" aria-label={t('照片工具', 'Photo tools')} data-testid="leaf-bar">
     {#if free && cropping !== sel.leaf.id}
      <button class="chip ghost bar-grab" title={t('拖曳移動這組照片；雙擊讓外框貼合照片', 'Drag to move this photo group; double-click to fit the frame to the photos')}
       onpointerdown={e => handleDown(e, sel.b, 'move')} ondblclick={() => fitFrame(sel.b)} data-testid="bar-grab"><Icon name="move" size={14}/>{t('移動', 'Move')}</button>
      <span class="bar-div"></span>
     {/if}
     {#if cropping === sel.leaf.id}
      <Icon name="search" size={14}/>
      <input type="range" min="1" max="6" step=".01" bind:value={sel.leaf.zoom} onchange={() => store.commit()} aria-label={t('縮放', 'Zoom')}/>
      <button class="chip on" onclick={stopCrop}><Icon name="check" size={14}/>{t('完成', 'Done')}</button>
     {:else}
      <button class="chip ghost" onclick={() => startCrop(sel.leaf.id)} title={t('調整構圖（或雙擊照片）', 'Adjust the crop (or double-click the photo)')}><Icon name="crop" size={14}/>{t('裁切', 'Crop')}</button>
      {#if sel.b.fill}
       <button class="chip ghost" onclick={() => setFill(false)} title={t('整張照片都看得到，不裁切', 'Show the whole photo, no cropping')}><Icon name="fit" size={14}/>{t('完整', 'Fit')}</button>
      {:else}
       <button class="chip ghost" onclick={() => setFill(true)} title={t('照片填滿格子', 'Fill the frame')}><Icon name="fill" size={14}/>{t('填滿', 'Fill')}</button>
      {/if}
      <button class="chip ghost" class:on={sel.leaf.flip} onclick={flipLeaf} title={t('水平翻轉這張', 'Flip this photo')}><Icon name="mirror" size={14}/>{t('翻轉', 'Flip')}</button>
      <button class="chip ghost danger" onclick={removeSelected} title={t('從跨頁移出 (⌫)', 'Take off the spread (⌫)')}><Icon name="trash" size={14}/>{t('移出', 'Remove')}</button>
     {/if}
    </div>
   {/if}
   {#if textItem}
    <textarea class="text-editor" style="{px(textItem)};font:{textItem.italic ? 'italic ' : ''}{textItem.bold ? 700 : 400} {textItem.size * 25.4 / 72 * k}px {textItem.font};color:{textItem.color};text-align:{textItem.align};line-height:{textItem.leading}"
     bind:value={textItem.text} onblur={() => {editing = null; store.commit();}} onkeydown={e => {if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();}}
     {@attach el => {el.focus(); el.select();}}></textarea>
   {/if}
  </div>
  {#if album}
   {#key structure}
    <div class="designer-turn" aria-hidden="true" data-testid="designer-turn">
     <PageTurn spec={design.spec} views={views} index={store.spreadIndex + offset} pad={56} still={false} cls="designer-turn-book" onbusy={b => turning = b}/>
    </div>
   {/key}
  {/if}
 </div>
 {#if cropping}<p class="stage-hint">{t('拖曳調整構圖，滾輪或滑桿縮放；點外面或按 Esc 完成。', 'Drag to reposition, scroll or use the slider to zoom; click outside or press Esc when done.')}</p>
 {:else if placingNote}<p class="stage-hint">{t('在跨頁上點一下放置備註。', 'Click on the spread to place a note.')}</p>
 {:else if action?.type === 'corner' || (action?.type === 'resize' && action.item.t !== 'decor')}<p class="stage-hint">{t('按住 Shift 維持比例', 'Hold Shift to keep the proportions')}</p>
 {:else if lifted}<p class="stage-hint">{t('放到另一張上交換位置、放在旁邊插入，或停在 ‹ › 換跨頁', 'Drop on a photo to swap, beside one to insert, or hold over ‹ › for another spread')}</p>
 {:else if drag.active && drag.count > 0 && design.spreads.length > 1}<p class="stage-hint">{t('換跨頁：停在上方 ‹ › 會翻頁，或放到下方時間軸', 'Another spread: hold over ‹ › above, or drop on the timeline')}</p>
 {:else if !empty && !store.selection}<p class="stage-hint quiet">{t('拖曳或長按照片可移動 · 拖曳縫隙調整大小 · 雙擊裁切', 'Drag or hold a photo to move it · drag the gaps to resize · double-click to crop')}</p>{/if}
</div>
