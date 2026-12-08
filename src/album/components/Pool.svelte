<script lang="ts">
 // Photo pool: every photo of the project on one big board, like files on a desktop. Drag
 // photos anywhere, sort them into a grid by time, name or rating, and drag them onto the
 // spreads in the strip below. Drawn on one canvas, only what is on screen, with small
 // bitmaps when zoomed out, so thousands of photos stay smooth. Smart groups (groups.ts) gather
 // the photos into titled heaps by scene, similar shots, light and colour and more; the heaps
 // stay loose: drag photos between them, click a title to take the whole heap, double-click to
 // rename it, or dissolve them.
 import {onMount, untrack} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {image, images, mini, thumbUrls, trimMiniQueue} from '../cache.svelte.ts';
 import {startDrag} from '../drag.svelte.ts';
 import {importFiles, importing} from '../importer.svelte.ts';
 import {isPhotoFile} from '../images.ts';
 import {readDrop} from '../dropped.ts';
 import {pickFiles} from '../assets.ts';
 import {addPhotos, newSpreadKind} from '../actions.ts';
 import {CELL, PITCH, clusterAt, columnsFor, fitBox, fitView, gridPositions, inRect, placeNew, poolOrder, readingOrder, slotBounds, zoomAt, MAX_ZOOM, MIN_ZOOM, type PoolSort, type Pos, type View} from '../pool.ts';
 import type {Photo} from '../model.ts';
 import {featuresFor} from '../post.ts';
 import {pickLocal, type PhotoFeatures} from '../social.ts';
 import {smartCount} from '../autodesign.ts';
 import {chooseGrouping, groupKindName, groupPhotos, layoutGroups, regroup, usefulKinds, type GroupBy, type PhotoGroup} from '../groups.ts';

 interface Item { id: string; w: number; h: number; photo: Photo }
 type Gesture =
  | {t: 'none'}
  | {t: 'press'; id?: string; sx: number; sy: number; additive: boolean; keep: boolean; touch: boolean}
  | {t: 'move'; ids: string[]; sx: number; sy: number; dx: number; dy: number}
  | {t: 'marquee'; x0: number; y0: number; x1: number; y1: number; base: Set<string>}
  | {t: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean}
  | {t: 'pinch'; d0: number; cx: number; cy: number; v0: View}
  | {t: 'handed'};

 let host: HTMLDivElement | undefined = $state();
 let canvas: HTMLCanvasElement | undefined = $state();
 let size = $state({w: 0, h: 0});
 let show = $state<'all' | 'unused' | 'used'>('all');
 let minRating = $state(0);
 let names = $state(false);
 let multi = $state(false);
 let zoom = $state(1);
 let fileOver = $state(false);
 let count = $state({sel: 0});
 let actionsLow = $state(false);
 /** Smart groups: the menu, the analysis behind it, and a title being renamed. */
 let groupMenu = $state(false);
 let analysis = $state<{done: number; total: number} | null>(null);
 let smart = $state<{auto: {by: GroupBy; why: string}; kinds: {by: GroupBy; n: number}[]; picked: string[]} | null>(null);
 let renaming = $state<{id: string; name: string; x: number; y: number} | null>(null);
 let heapCount = $state(0);
 let features = new Map<string, PhotoFeatures>();

 // Plain (non-reactive) state for drawing, so moving photos never re-renders components.
 let items: Item[] = [];
 let itemById = new Map<string, Item>();
 let pos: Record<string, Pos> = {};
 let heaps: PhotoGroup[] = [];
 /** Where the heap titles were drawn, in screen pixels, for clicks. */
 let titles: {id: string; x: number; y: number; w: number; h: number}[] = [];
 let sel = new Set<string>();
 let used = new Map<string, number>();
 let view: View = {x: 0, y: 0, k: 1};
 let viewed = false;
 let gesture: Gesture = {t: 'none'};
 let hover: string | undefined;
 let space = false;
 let frame = 0;
 let anim: {from: Map<string, Pos>; t0: number; dur: number} | undefined;
 const pointers = new Map<number, {x: number; y: number}>();
 let colors = {stage: '#e9e9e6', control: '#dcdcd8', blue: '#3375ce', green: '#3fa66a', text: '#202021', muted: '#74747b', pink: '#e25c96'};

 const project = $derived(store.project!);
 const total = $derived(project.photos.length);
 const viewKey = $derived(`album-pool-view:${project.id}`);
 const dim = (p: Photo) => p.rating < minRating || (show === 'unused' && !!used.get(p.id)) || (show === 'used' && !used.get(p.id));

 // Board positions from the project; photos without one (new imports) are placed below the rest.
 $effect(() => {
  const p = store.project;
  if (!p) return;
  const board = $state.snapshot(p.board?.pos) ?? {};
  const photos = p.photos.map(ph => ({id: ph.id, w: ph.width, h: ph.height, rating: ph.rating, favorite: ph.favorite, name: ph.name}));
  const ids = photos.map(ph => ph.id), known = new Set(ids);
  const missing = ids.filter(id => !board[id]);
  const stale = Object.keys(board).filter(id => !known.has(id));
  heaps = ($state.snapshot(p.board?.groups) ?? []).map(g => ({...g, ids: g.ids.filter(id => known.has(id))})).filter(g => g.ids.length);
  heapCount = heaps.length;
  if (missing.length || (stale.length && ids.length)) {
   untrack(() => {
    const first = Object.keys(board).length === 0;
    const want = new Set(missing);
    const order = first ? poolOrder(p.photos, 'date').filter(id => want.has(id)) : missing;
    const added = placeNew(board, ids, order, columnsFor(ids.length, size.w || 1600, size.h || 900));
    store.quiet(() => {
     p.board ??= {pos: {}};
     for (const id of stale) delete p.board.pos[id];
     for (const [id, xy] of added) p.board.pos[id] = xy;
    });
   });
   return;
  }
  pos = board;
  items = untrack(() => p.photos.map(ph => ({id: ph.id, ...fitBox(ph.width / ph.height), photo: ph})));
  itemById = new Map(items.map(it => [it.id, it]));
  void photos;
  untrack(() => {if (!viewed && size.w) fitAll(false);});
  draw.request();
 });
 $effect(() => {used = store.usage; void show; void minRating; void names; void images.tick; draw.request();});
 $effect(() => {sel = new Set(store.photoSel); count.sel = sel.size; draw.request();});
 $effect(() => {
  void ui.dark;
  if (!host) return;
  const cs = getComputedStyle(host), v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  colors = {stage: v('--stage', colors.stage), control: v('--control', colors.control), blue: v('--blue', colors.blue), green: v('--green', colors.green), text: v('--text', colors.text), muted: v('--muted', colors.muted), pink: v('--pink', colors.pink)};
  draw.request();
 });

 const draw = {request() { if (!frame && canvas) frame = requestAnimationFrame(paint); }};
 const ease = (x: number) => 1 - Math.pow(1 - x, 3);
 /** Where a photo is drawn now: its board position, plus an animation or a drag in progress. */
 function at(id: string, now: number): Pos {
  const p = pos[id] ?? [0, 0];
  if (gesture.t === 'move' && sel.has(id)) return [p[0] + gesture.dx, p[1] + gesture.dy];
  const f = anim?.from.get(id);
  if (f && anim) {const e = ease(Math.min(1, (now - anim.t0) / anim.dur)); return [f[0] + (p[0] - f[0]) * e, f[1] + (p[1] - f[1]) * e];}
  return p;
 }

 function paint(now: number) {
  frame = 0;
  const c = canvas;
  if (!c || !size.w) return;
  const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(size.w * dpr), H = Math.round(size.h * dpr);
  if (c.width !== W || c.height !== H) {c.width = W; c.height = H;}
  const ctx = c.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = colors.stage; ctx.fillRect(0, 0, W, H);
  const k = view.k * dpr, ox = view.x * dpr, oy = view.y * dpr;
  const px = CELL * k;
  // Faint slot dots help line photos up by hand.
  if (view.k > .3) {
   ctx.fillStyle = colors.muted; ctx.globalAlpha = .18;
   const x0 = Math.floor((-view.x / view.k) / PITCH) * PITCH, y0 = Math.floor((-view.y / view.k) / PITCH) * PITCH;
   for (let x = x0; x * k + ox < W; x += PITCH) for (let y = y0; y * k + oy < H; y += PITCH) ctx.fillRect(Math.round((x - 14) * k + ox) - 1, Math.round((y - 14) * k + oy) - 1, 2 * dpr, 2 * dpr);
   ctx.globalAlpha = 1;
  }
  const vx0 = -ox / k, vy0 = -oy / k, vx1 = (W - ox) / k, vy1 = (H - oy) / k;
  const visible = new Set<string>();
  const quality = px > 300 * dpr ? 'proxy' : px > 130 * dpr ? 'thumb' : 'mini';
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = quality === 'mini' ? 'medium' : 'high';
  let selTop = Infinity;
  const pass = (selected: boolean) => {
   for (const it of items) {
    if (sel.has(it.id) !== selected) continue;
    const [cx, cy] = at(it.id, now);
    if (cx + it.w / 2 < vx0 || cx - it.w / 2 > vx1 || cy + it.h / 2 + 30 < vy0 || cy - it.h / 2 > vy1) continue;
    visible.add(it.id);
    const x = (cx - it.w / 2) * k + ox, y = (cy - it.h / 2) * k + oy, w = it.w * k, h = it.h * k;
    if (selected) selTop = Math.min(selTop, y / dpr);
    const faded = dim(it.photo);
    if (faded) ctx.globalAlpha = .16;
    const src = quality === 'mini' ? mini(it.id, it.w / it.h) : (image(quality, it.id) ?? mini(it.id, it.w / it.h));
    if (src) ctx.drawImage(src, x, y, w, h);
    else {ctx.fillStyle = colors.control; ctx.fillRect(x, y, w, h);}
    if (!faded) decorate(ctx, it, x, y, w, h, dpr, selected);
    ctx.globalAlpha = 1;
   }
  };
  pass(false); pass(true);
  paintTitles(ctx, now, dpr, k, ox, oy);
  // The bar for the selection moves to the bottom when it would cover the selected photos.
  const low = selTop < 66;
  if (low !== actionsLow) actionsLow = low;
  if (gesture.t === 'marquee') {
   const g = gesture, x = Math.min(g.x0, g.x1) * k + ox, y = Math.min(g.y0, g.y1) * k + oy;
   const w = Math.abs(g.x1 - g.x0) * k, h = Math.abs(g.y1 - g.y0) * k;
   ctx.fillStyle = colors.blue; ctx.globalAlpha = .1; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
   ctx.strokeStyle = colors.blue; ctx.lineWidth = dpr; ctx.strokeRect(x + .5, y + .5, w, h);
  }
  trimMiniQueue(id => visible.has(id));
  if (anim && now - anim.t0 < anim.dur) draw.request(); else anim = undefined;
 }
 /** Each heap's title above its photos, with a thin line as wide as the heap. */
 function paintTitles(ctx: CanvasRenderingContext2D, now: number, dpr: number, k: number, ox: number, oy: number) {
  titles = [];
  if (!heaps.length) return;
  const fs = Math.max(11, Math.min(19, 30 * view.k)) * dpr;
  for (const g of heaps) {
   let x0 = Infinity, y0 = Infinity, x1 = -Infinity, live = 0;
   for (const id of g.ids) {
    if (!pos[id]) continue;
    const [cx, cy] = at(id, now);
    x0 = Math.min(x0, cx - CELL / 2); x1 = Math.max(x1, cx + CELL / 2); y0 = Math.min(y0, cy - CELL / 2);
    if (!dimId(id)) live++;
   }
   if (x0 === Infinity) continue;
   const sx = x0 * k + ox, sy = y0 * k + oy - 10 * dpr, w = (x1 - x0) * k;
   if (sy < -40 * dpr || sx > ctx.canvas.width || sx + w < 0 || sy > ctx.canvas.height + fs) continue;
   ctx.globalAlpha = live ? 1 : .35;
   ctx.strokeStyle = colors.muted; ctx.lineWidth = dpr; ctx.globalAlpha *= .5;
   ctx.beginPath(); ctx.moveTo(sx, sy + 3 * dpr); ctx.lineTo(sx + w, sy + 3 * dpr); ctx.stroke();
   ctx.globalAlpha = live ? 1 : .35;
   ctx.font = `600 ${fs}px -apple-system, "PingFang TC", "Noto Sans TC", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
   let name = g.name;
   const room = Math.max(w, 120 * dpr);
   while (name.length > 3 && ctx.measureText(name).width > room - 40 * dpr) name = name.slice(0, -1);
   if (name !== g.name) name += '…';
   const tw = ctx.measureText(name).width;
   ctx.fillStyle = colors.stage; ctx.globalAlpha *= .85; ctx.fillRect(sx - 4 * dpr, sy - fs - 2 * dpr, tw + 8 * dpr, fs + 6 * dpr);
   ctx.globalAlpha = live ? 1 : .35;
   ctx.fillStyle = colors.text; ctx.fillText(name, sx, sy - 2 * dpr);
   ctx.font = `${fs * .82}px -apple-system, sans-serif`; ctx.fillStyle = colors.muted;
   ctx.fillText(String(g.ids.length), sx + tw + 8 * dpr, sy - 2 * dpr);
   ctx.globalAlpha = 1;
   titles.push({id: g.id, x: sx / dpr - 4, y: (sy - fs) / dpr - 4, w: (tw + 40 * dpr) / dpr, h: fs / dpr + 10});
  }
 }
 const dimId = (id: string) => {const it = itemById.get(id); return it ? dim(it.photo) : true;};
 const titleHit = (sx: number, sy: number) => titles.find(r => sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h);
 function decorate(ctx: CanvasRenderingContext2D, it: Item, x: number, y: number, w: number, h: number, dpr: number, selected: boolean) {
  const big = Math.max(w, h);
  if (selected || hover === it.id) {
   ctx.strokeStyle = colors.blue; ctx.lineWidth = (selected ? 3 : 1.5) * dpr;
   ctx.globalAlpha = selected ? 1 : .6;
   ctx.strokeRect(x - ctx.lineWidth / 2, y - ctx.lineWidth / 2, w + ctx.lineWidth, h + ctx.lineWidth);
   ctx.globalAlpha = 1;
  }
  const n = used.get(it.id);
  if (n && big > 44 * dpr) {
   const r = Math.min(9 * dpr, big * .08);
   ctx.fillStyle = colors.green; ctx.beginPath(); ctx.arc(x + w - r - 3 * dpr, y + r + 3 * dpr, r, 0, Math.PI * 2); ctx.fill();
   if (r > 6 * dpr) {ctx.fillStyle = '#fff'; ctx.font = `600 ${Math.round(r * 1.2)}px -apple-system, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(n > 1 ? String(n) : '✓', x + w - r - 3 * dpr, y + r + 3 * dpr + .5);}
  }
  if (big > 90 * dpr && (it.photo.rating || it.photo.favorite)) {
   const fs = Math.round(10 * dpr), label = '★'.repeat(it.photo.rating) + (it.photo.favorite ? ' ♥' : '');
   ctx.font = `${fs}px -apple-system, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
   const tw = ctx.measureText(label).width;
   ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(x + 4 * dpr, y + h - fs - 8 * dpr, tw + 8 * dpr, fs + 5 * dpr);
   ctx.fillStyle = '#ffd34d'; ctx.fillText(label, x + 8 * dpr, y + h - 6.5 * dpr);
  }
  if (names && big > 100 * dpr) {
   const fs = Math.round(11 * dpr);
   ctx.font = `${fs}px -apple-system, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
   ctx.fillStyle = colors.muted;
   let label = it.photo.name;
   while (label.length > 4 && ctx.measureText(label).width > Math.max(w, CELL * view.k * dpr)) label = label.slice(0, -2);
   ctx.fillText(label === it.photo.name ? label : label + '…', x + w / 2, y + h + 4 * dpr);
  }
 }

 // Coordinates.
 const local = (e: {clientX: number; clientY: number}) => {const r = canvas!.getBoundingClientRect(); return {sx: e.clientX - r.left, sy: e.clientY - r.top};};
 const world = (sx: number, sy: number): Pos => [(sx - view.x) / view.k, (sy - view.y) / view.k];
 function hit(sx: number, sy: number): string | undefined {
  const [wx, wy] = world(sx, sy);
  const test = (it: Item) => {const p = pos[it.id]; return p && Math.abs(wx - p[0]) <= it.w / 2 && Math.abs(wy - p[1]) <= it.h / 2 && !dim(it.photo);};
  for (let i = items.length - 1; i >= 0; i--) if (sel.has(items[i].id) && test(items[i])) return items[i].id;
  for (let i = items.length - 1; i >= 0; i--) if (!sel.has(items[i].id) && test(items[i])) return items[i].id;
  return undefined;
 }
 function setView(v: View, save = true) {
  view = v; zoom = v.k; viewed = true; draw.request();
  if (save) try {sessionStorage.setItem(viewKey, JSON.stringify(v));} catch {/* optional */}
 }
 function fitAll(animate = true) {
  const ids = items.filter(it => !dim(it.photo)).map(it => it.id);
  const v = fitView(slotBounds(pos, ids.length ? ids : items.map(i => i.id)), size.w, size.h);
  if (animate) glide(v); else setView(v);
 }
 /** Moves the view smoothly to v. */
 function glide(v: View) {
  const from = {...view}, t0 = performance.now();
  const step = (now: number) => {
   const e = ease(Math.min(1, (now - t0) / 260));
   setView({x: from.x + (v.x - from.x) * e, y: from.y + (v.y - from.y) * e, k: from.k + (v.k - from.k) * e}, e === 1);
   if (e < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
 }
 function zoomBy(f: number, sx = size.w / 2, sy = size.h / 2) { setView(zoomAt(view, f, sx, sy)); }
 function select(ids: Iterable<string>) { sel = new Set(ids); count.sel = sel.size; store.photoSel = [...sel]; draw.request(); }

 // Pointer handling: drag photos, draw a selection box, pan and pinch.
 function down(e: PointerEvent) {
  if (!canvas) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  const touch = e.pointerType === 'touch';
  if (touch && pointers.size === 2) {
   const [a, b] = [...pointers.values()];
   const m = local({clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2});
   gesture = {t: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), cx: m.sx, cy: m.sy, v0: {...view}};
   draw.request();
   return;
  }
  const {sx, sy} = local(e);
  if (e.button === 1 || (e.button === 0 && space)) {gesture = {t: 'pan', sx, sy, vx: view.x, vy: view.y, moved: false}; canvas.style.cursor = 'grabbing'; e.preventDefault(); return;}
  if (e.button !== 0) return;
  const title = titleHit(sx, sy), heap = title && heaps.find(g => g.id === title.id);
  if (heap) {
   const additive = e.shiftKey || e.metaKey || e.ctrlKey || multi;
   select(additive ? new Set([...sel, ...heap.ids]) : heap.ids);
   gesture = {t: 'press', id: heap.ids[0], sx, sy, additive: false, keep: false, touch};
   return;
  }
  const id = hit(sx, sy), additive = e.shiftKey || e.metaKey || e.ctrlKey || multi;
  if (id) {
   const was = sel.has(id);
   if (additive) {const next = new Set(sel); if (was) next.delete(id); else next.add(id); select(next);}
   else if (!was) select([id]);
   gesture = {t: 'press', id: additive && was ? undefined : id, sx, sy, additive, keep: was && !additive, touch};
  } else if (touch && !multi) gesture = {t: 'pan', sx, sy, vx: view.x, vy: view.y, moved: false};
  else gesture = {t: 'press', sx, sy, additive, keep: false, touch};
 }
 function move(e: PointerEvent) {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  const {sx, sy} = local(e);
  const g = gesture;
  if (g.t === 'pinch') {
   const [a, b] = [...pointers.values()];
   if (!a || !b) return;
   const m = local({clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2});
   const z = zoomAt(g.v0, Math.hypot(a.x - b.x, a.y - b.y) / g.d0, g.cx, g.cy);
   setView({k: z.k, x: z.x + m.sx - g.cx, y: z.y + m.sy - g.cy});
   return;
  }
  if (g.t === 'press') {
   if (Math.hypot(sx - g.sx, sy - g.sy) < (g.touch ? 8 : 4)) return;
   if (g.id) gesture = {t: 'move', ids: [...sel], sx: g.sx, sy: g.sy, dx: 0, dy: 0};
   else {const [x0, y0] = world(g.sx, g.sy); gesture = {t: 'marquee', x0, y0, x1: x0, y1: y0, base: g.additive ? new Set(sel) : new Set()};}
  }
  const h = gesture;
  if (h.t === 'move') {
   h.dx = (sx - h.sx) / view.k; h.dy = (sy - h.sy) / view.k;
   // Leaving the board hands the photos to the album strip, keeping the board as it was.
   if (sx < -4 || sy < -4 || sx > size.w + 4 || sy > size.h + 4) {handOff(e, h.ids); return;}
   canvas!.style.cursor = 'grabbing';
   draw.request();
  } else if (h.t === 'marquee') {
   [h.x1, h.y1] = world(sx, sy);
   const r = {x: Math.min(h.x0, h.x1), y: Math.min(h.y0, h.y1), w: Math.abs(h.x1 - h.x0), h: Math.abs(h.y1 - h.y0)};
   const live = items.filter(it => !dim(it.photo)).map(it => it.id);
   sel = new Set([...h.base, ...inRect(pos, live, id => store.aspectOf(id), r)]); count.sel = sel.size;
   draw.request();
  } else if (h.t === 'pan') {
   if (Math.hypot(sx - h.sx, sy - h.sy) > 3) h.moved = true;
   setView({k: view.k, x: h.vx + sx - h.sx, y: h.vy + sy - h.sy}, false);
  } else if (h.t === 'none' && !e.buttons) {
   const id = hit(sx, sy);
   if (id !== hover) {hover = id; draw.request();}
   canvas!.style.cursor = space ? 'grab' : id || titleHit(sx, sy) ? 'pointer' : 'default';
  }
 }
 function up(e: PointerEvent) {
  pointers.delete(e.pointerId);
  const g = gesture;
  gesture = {t: 'none'};
  if (canvas) canvas.style.cursor = space ? 'grab' : 'default';
  if (g.t === 'pinch') {if (pointers.size === 1) gesture = {t: 'handed'}; setView(view); return;}
  if (g.t === 'press') {
   if (g.id && g.keep) select([g.id]);
   else if (!g.id && !g.additive) select([]);
  } else if (g.t === 'move' && (g.dx || g.dy)) {
   const moved = g.ids.map(id => [id, [Math.round(pos[id][0] + g.dx), Math.round(pos[id][1] + g.dy)]] as [string, Pos]);
   pos = {...pos, ...Object.fromEntries(moved)};
   // Photos dropped on another heap join it; dropped away from every heap, they leave theirs.
   const before = heaps;
   if (heaps.length) {heaps = regroup(heaps, pos, g.ids); heapCount = heaps.length;}
   store.edit(() => {
    const b = project.board ??= {pos: {}};
    for (const [id, xy] of moved) b.pos[id] = xy;
    if (before.length) b.groups = heaps.map(h => ({id: h.id, name: h.name, ids: h.ids.slice()}));
   });
  } else if (g.t === 'marquee') select(sel);
  else if (g.t === 'pan') {setView(view); if (!g.moved && e.pointerType === 'touch' && !multi) select([]);}
  draw.request();
 }
 function handOff(e: PointerEvent, ids: string[]) {
  const ordered = readingOrder(pos, ids);
  gesture = {t: 'handed'};
  try {canvas?.releasePointerCapture(e.pointerId);} catch {/* already released */}
  addEventListener('pointerup', () => {gesture = {t: 'none'};}, {once: true});
  draw.request();
  startDrag(e, () => ({photos: ordered}), {thumb: thumbUrls[ordered[0]], label: ordered.length > 1 ? t(`${ordered.length} 張`, `${ordered.length} photos`) : store.photo(ordered[0])?.name});
 }
 function open(e: MouseEvent) {
  const {sx, sy} = local(e), title = titleHit(sx, sy);
  if (title) {
   const g = heaps.find(h => h.id === title.id);
   if (g) renaming = {id: g.id, name: g.name, x: title.x, y: title.y};
   return;
  }
  const id = hit(sx, sy);
  if (id) store.browser = {open: true, photo: id};
 }
 function rename(id: string, name: string) {
  renaming = null;
  const clean = name.trim();
  if (!clean) return;
  heaps = heaps.map(h => h.id === id ? {...h, name: clean} : h);
  store.edit(() => {const g = project.board?.groups?.find(h => h.id === id); if (g) g.name = clean;});
  draw.request();
 }

 // Smart groups.
 /** Measures the photos (once) and works out which groupings suit them. */
 async function analyse() {
  const photos = project.photos;
  if (analysis) return;
  if (!photos.some(p => !features.has(p.id))) {plan(); return;}
  analysis = {done: 0, total: photos.length};
  try {
   features = await featuresFor(photos, (done, total) => analysis = {done, total});
  } finally {analysis = null;}
  plan();
 }
 function plan() {
  const photos = project.photos;
  const picked = photos.length >= 6 ? pickLocal({pool: photos, count: smartCount(photos.length, 'minimal'), style: 'editorial', features, seed: 1, lang: ui.lang}, store.aspectOf).ids : [];
  const c = {features, aspectOf: store.aspectOf, lang: ui.lang, picked};
  const auto = chooseGrouping(photos, c);
  const kinds = usefulKinds(photos, c);
  if (!kinds.includes(auto.by)) kinds.unshift(auto.by);
  smart = {auto, picked, kinds: kinds.map(by => ({by, n: groupPhotos(photos, by, c).length}))};
 }
 function applyGroups(by: GroupBy) {
  if (!smart) return;
  const photos = project.photos;
  const groups = groupPhotos(photos, by, {features, aspectOf: store.aspectOf, lang: ui.lang, picked: smart.picked});
  if (groups.length < 1) return;
  const stamp = Date.now().toString(36);
  heaps = groups.map(g => ({...g, id: `${g.id}-${stamp}`}));
  heapCount = heaps.length;
  const order = heaps.flatMap(g => g.ids);
  // Wide enough for the heaps to sit side by side, with the gaps and titles between them.
  const next = layoutGroups(heaps.map(g => g.ids), columnsFor(Math.max(order.length, 12) * 1.8 + heaps.length * 3, size.w, size.h));
  store.edit(() => {const b = project.board ??= {pos: {}}; b.groups = heaps.map(h => ({id: h.id, name: h.name, ids: h.ids.slice()})); b.groupBy = by;});
  settle(next, true, order);
  groupMenu = false;
  store.notify(t(`已依「${groupKindName(by, 'zh')}」分成 ${heaps.length} 組：照片可拖到別組，點標題可整組選取，雙擊標題改名`, `Grouped by ${groupKindName(by, 'en').toLowerCase()} into ${heaps.length} heaps: drag photos between them, click a title to take a heap, double-click to rename`));
 }
 function dissolve() {
  heaps = []; heapCount = 0; groupMenu = false;
  store.edit(() => {if (project.board) {project.board.groups = []; delete project.board.groupBy;}});
  draw.request();
  store.notify(t('已取消分組，照片位置不變', 'Groups removed; the photos stay where they are'));
 }

 // Arranging.
 /** Photos the toolbar acts on: the selection when it has several, otherwise every photo. */
 const targets = () => sel.size > 1 ? items.filter(it => sel.has(it.id)).map(it => it.id) : items.map(it => it.id);
 function settle(next: Map<string, Pos>, all: boolean, order?: string[]) {
  anim = {from: new Map([...next.keys()].map(id => [id, at(id, performance.now())])), t0: performance.now(), dur: 420};
  pos = {...pos, ...Object.fromEntries(next)};
  store.edit(() => {
   const b = project.board ??= {pos: {}};
   for (const [id, xy] of next) b.pos[id] = xy;
   // The board's reading order becomes the custom order used by auto design and the image well.
   if (all && order) {const byId = new Map(project.photos.map(p => [p.id, p])); order.forEach((id, i) => {const p = byId.get(id); if (p) p.order = i;});}
  });
  draw.request();
  if (all) setTimeout(() => fitAll(), 60);
 }
 function arrange(by: PoolSort) {
  const ids = targets(), all = ids.length === items.length;
  if (all && heaps.length) {heaps = []; heapCount = 0; store.quiet(() => {if (project.board) project.board.groups = [];});}
  const chosen = new Set(ids);
  const order = poolOrder(project.photos.filter(p => chosen.has(p.id)), by, Math.floor(Math.random() * 1e9));
  const b = slotBounds(pos, ids);
  const cols = all ? columnsFor(ids.length, size.w, size.h) : Math.max(1, Math.min(ids.length, Math.round(((b?.w ?? CELL) + PITCH - CELL) / PITCH)));
  settle(gridPositions(order, cols, all || !b ? [CELL / 2, CELL / 2] : [b.x + CELL / 2, b.y + CELL / 2]), all, order);
  store.notify(all ? t('已重新排列，並設為自動排版的「自訂順序」', 'Arranged; auto design can now follow this custom order') : t(`已排列 ${ids.length} 張選取的照片`, `Arranged ${ids.length} selected photos`));
 }
 function tidy() {
  const ids = targets(), all = ids.length === items.length;
  if (all && heaps.length) {heaps = []; heapCount = 0; store.quiet(() => {if (project.board) project.board.groups = [];});}
  const order = readingOrder(pos, ids), b = slotBounds(pos, ids);
  if (!b) return;
  const cols = Math.max(1, Math.round((b.w + PITCH - CELL) / PITCH));
  settle(gridPositions(order, cols, [b.x + CELL / 2, b.y + CELL / 2]), all, order);
 }
 function toAlbum(newSpread: boolean) {
  const d = store.design;
  if (!d || !sel.size) return;
  const ids = readingOrder(pos, [...sel]);
  store.edit(() => {
   if (newSpread || !store.spread) {
    const s = store.addSpread(d.spreads.length, newSpreadKind());
    addPhotos(s, ids); store.spreadIndex = d.spreads.length - 1;
   } else addPhotos(store.spread, ids);
  });
  store.notify(t(`已放入 ${ids.length} 張照片`, `Placed ${ids.length} photos`));
 }
 async function importHere(files: File[], at?: Pos) {
  const added = await importFiles(files.filter(isPhotoFile));
  if (!added.length) return;
  const place = at ? clusterAt(added.map(p => p.id), at) : undefined;
  if (place) store.quiet(() => {const b = project.board ??= {pos: {}}; for (const [id, xy] of place) b.pos[id] = xy;});
  select(added.map(p => p.id));
 }

 onMount(() => {
  try {const v = JSON.parse(sessionStorage.getItem(viewKey) ?? 'null') as View | null; if (v && v.k) {view = v; zoom = v.k; viewed = true;}} catch {/* optional */}
  const ro = new ResizeObserver(([en]) => {
   size = {w: en.contentRect.width, h: en.contentRect.height};
   if (!viewed && items.length) fitAll(false);
   draw.request();
  });
  ro.observe(host!);
  const wheel = (e: WheelEvent) => {
   e.preventDefault();
   const {sx, sy} = local(e), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size.h : 1;
   if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * unit * .0022), sx, sy);
   else setView({k: view.k, x: view.x - (e.shiftKey ? e.deltaY : e.deltaX) * unit, y: view.y - (e.shiftKey ? 0 : e.deltaY) * unit});
  };
  // Safari reports trackpad pinches as gesture events.
  let g0 = 1;
  const gstart = (e: Event) => {e.preventDefault(); g0 = view.k;};
  const gchange = (e: Event) => {
   e.preventDefault();
   const ge = e as Event & {scale: number; clientX: number; clientY: number}, {sx, sy} = local(ge);
   setView(zoomAt(view, g0 * ge.scale / view.k, sx, sy));
  };
  canvas!.addEventListener('wheel', wheel, {passive: false});
  canvas!.addEventListener('gesturestart', gstart);
  canvas!.addEventListener('gesturechange', gchange);
  const key = (e: KeyboardEvent) => {
   const el = e.target as HTMLElement;
   if (el?.closest?.('input, textarea, select, [contenteditable="true"]') || store.modal || store.browser.open || store.theater) return;
   const mod = e.metaKey || e.ctrlKey;
   if (e.key === ' ') {if (!space) {space = true; if (canvas) canvas.style.cursor = 'grab';} e.preventDefault(); return;}
   if (mod && e.key.toLowerCase() === 'a') {e.preventDefault(); select(items.filter(it => !dim(it.photo)).map(it => it.id));}
   else if (e.key === 'Escape') select([]);
   else if (e.shiftKey && e.code === 'Digit1') {e.preventDefault(); fitAll();}
   else if (!mod && (e.key === '=' || e.key === '+')) zoomBy(1.25);
   else if (!mod && e.key === '-') zoomBy(.8);
   else if (e.key === 'Enter' && sel.size) {e.preventDefault(); toAlbum(e.shiftKey);}
  };
  const keyup = (e: KeyboardEvent) => {if (e.key === ' ') {space = false; if (canvas) canvas.style.cursor = 'default';}};
  addEventListener('keydown', key); addEventListener('keyup', keyup);
  return () => {
   ro.disconnect(); cancelAnimationFrame(frame); frame = 0;
   canvas?.removeEventListener('wheel', wheel);
   canvas?.removeEventListener('gesturestart', gstart); canvas?.removeEventListener('gesturechange', gchange);
   removeEventListener('keydown', key); removeEventListener('keyup', keyup);
  };
 });

 const sorts: [PoolSort, string, string][] = [['date', '拍攝時間', 'Time taken'], ['name', '檔名', 'Name'], ['rating', '評分', 'Rating'], ['import', '匯入順序', 'Import order'], ['random', '隨機', 'Shuffle']];
</script>

<div class="pool">
 <div class="pool-tools">
  <button class="chip primary pool-smart" class:on={groupMenu} onclick={() => {groupMenu = !groupMenu; if (groupMenu) void analyse();}} disabled={!total} aria-expanded={groupMenu} data-testid="pool-group">✦ {t('智慧分組', 'Smart groups')}</button>
  <span class="pool-sep"></span>
  <span class="pool-label">{count.sel > 1 ? t(`排列選取的 ${count.sel} 張`, `Arrange ${count.sel} selected`) : t('排列全部', 'Arrange all')}</span>
  {#each sorts as [k, zh, en] (k)}<button class="chip" onclick={() => arrange(k)} disabled={!total}>{t(zh, en)}</button>{/each}
  <button class="chip" onclick={tidy} disabled={!total} title={t('照目前的位置對齊成格線，不改變先後', 'Snap to a grid, keeping the current order')}>⊞ {t('整齊對齊', 'Tidy')}</button>
  <span class="pool-sep"></span>
  <select bind:value={show} aria-label={t('顯示', 'Show')}>
   <option value="all">{t('全部照片', 'All photos')}</option>
   <option value="unused">{t('未放入目前作品', 'Not yet used')}</option>
   <option value="used">{t('已放入目前作品', 'Used')}</option>
  </select>
  <select bind:value={minRating} aria-label={t('評分', 'Rating')}>
   <option value={0}>{t('全部評分', 'Any rating')}</option>
   {#each [1, 2, 3, 4, 5] as r (r)}<option value={r}>{'★'.repeat(r)} {t('以上', '+')}</option>{/each}
  </select>
  <label class="toggle"><input type="checkbox" bind:checked={names}/> {t('檔名', 'Names')}</label>
  <label class="toggle pool-multi"><input type="checkbox" bind:checked={multi}/> {t('多選', 'Multi-select')}</label>
  <span class="tabs-fill"></span>
  <button class="icon-btn" onclick={() => zoomBy(.8)} disabled={zoom <= MIN_ZOOM} aria-label={t('縮小', 'Zoom out')}>−</button>
  <button class="chip pool-zoom" onclick={() => fitAll()} title={t('顯示全部 (Shift+1)', 'Show all (Shift+1)')}>{Math.round(zoom * 100)}%</button>
  <button class="icon-btn" onclick={() => zoomBy(1.25)} disabled={zoom >= MAX_ZOOM} aria-label={t('放大', 'Zoom in')}>＋</button>
  <button class="chip" onclick={async () => importHere(await pickFiles('image/*,.heic,.heif', true, true))} disabled={importing.active}>＋ {t('匯入資料夾', 'Import folder')}</button>
 </div>
 <div class="pool-board" class:file-over={fileOver} bind:this={host} role="application" aria-label={t('圖池：可自由擺放的照片', 'Photo pool: arrange photos freely')}
  ondragover={e => {if (e.dataTransfer?.types.includes('Files')) {e.preventDefault(); fileOver = true;}}}
  ondragleave={() => fileOver = false}
  ondrop={e => {
   e.preventDefault(); fileOver = false;
   const drop = readDrop(e.dataTransfer);
   const {sx, sy} = local(e);
   if (drop.any) void drop.files.then(files => importHere(files, world(sx, sy)));
  }}>
  <canvas bind:this={canvas} data-testid="pool-canvas" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} ondblclick={open} oncontextmenu={e => e.preventDefault()}></canvas>
  {#if !total}
   <div class="pool-empty">
    <p>{t('把整個專案的照片丟進來，像桌面一樣自由擺放，再慢慢拖進相簿。', 'Drop all of the project’s photos here, arrange them like a desktop, then drag them into the album.')}</p>
    <button class="btn primary" onclick={async () => importHere(await pickFiles('image/*,.heic,.heif', true, true))}>＋ {t('匯入資料夾', 'Import a folder')}</button>
   </div>
  {/if}
  {#if groupMenu}
   <div class="pool-groups" data-testid="pool-groups">
    <div class="pool-groups-head">
     <b>{t('智慧分組', 'Smart groups')}</b>
     <button class="icon-btn" onclick={() => groupMenu = false} aria-label={t('關閉', 'Close')}>✕</button>
    </div>
    <p class="hint">{t('依拍攝時間、畫面和資料把照片分堆，只是起點：照片可拖到別堆，標題可改名，也能隨時取消。', 'Sorts the photos into heaps by time, look and data. Only a starting point: drag photos between heaps, rename titles, or remove the groups any time.')}</p>
    {#if analysis}
     <p class="pool-groups-busy">{t('正在看照片…', 'Looking at the photos…')} {analysis.done} / {analysis.total}</p>
     <div class="bar"><i style:width="{analysis.total ? analysis.done / analysis.total * 100 : 0}%"></i></div>
    {:else if smart}
     <button class="pool-groups-auto" onclick={() => applyGroups(smart!.auto.by)} data-testid="pool-group-auto">
      <span>✦ {t('推薦', 'Suggested')}：<b>{groupKindName(smart.auto.by, ui.lang)}</b> · {smart.kinds.find(k => k.by === smart!.auto.by)?.n ?? ''} {t('組', 'heaps')}</span>
      <small>{smart.auto.why}</small>
     </button>
     <div class="pool-groups-list">
      {#each smart.kinds.filter(k => k.by !== smart!.auto.by) as k (k.by)}
       <button class="chip" onclick={() => applyGroups(k.by)} data-testid="pool-group-{k.by}">{groupKindName(k.by, ui.lang)} <small>{k.n}</small></button>
      {/each}
     </div>
     {#if heapCount}<button class="btn block" onclick={dissolve} data-testid="pool-group-off">{t('取消分組（照片位置不變）', 'Remove groups (photos stay put)')}</button>{/if}
    {/if}
   </div>
  {/if}
  {#if renaming}
   <input class="pool-rename" style:left="{renaming.x}px" style:top="{renaming.y}px" value={renaming.name} data-testid="pool-rename"
    aria-label={t('分組名稱', 'Group name')}
    onkeydown={e => {if (e.key === 'Enter') rename(renaming!.id, e.currentTarget.value); else if (e.key === 'Escape') renaming = null;}}
    onblur={e => {if (renaming) rename(renaming.id, e.currentTarget.value);}}
    {@attach el => {el.focus(); el.select();}}/>
  {/if}
  {#if count.sel && store.design}
   <div class="pool-actions" class:low={actionsLow || groupMenu} data-testid="pool-actions">
    <span>{t(`已選 ${count.sel} 張`, `${count.sel} selected`)}</span>
    {#if store.spread}<button class="chip" onclick={() => toAlbum(false)} title="Enter">＋ {t('加到目前跨頁', 'Add to current spread')}</button>{/if}
    <button class="chip primary" onclick={() => toAlbum(true)} title="Shift+Enter">＋ {t('放入新跨頁', 'New spread')}</button>
   </div>
  {/if}
  <p class="pool-hint">{t('拖曳移動 · 空白處拖曳框選 · 拖到下方跨頁即可放入相簿 · 滾輪捲動 · ⌘／Ctrl＋滾輪縮放 · 空白鍵＋拖曳平移 · 雙擊放大檢視 · 點分組標題整組選取、雙擊改名 · 0–5 評分', 'Drag to move · drag on empty space to select · drop on a spread below to place · scroll to pan · ⌘/Ctrl+scroll to zoom · Space+drag to pan · double-click to view · click a group title to take the heap, double-click to rename · 0–5 to rate')}</p>
 </div>
</div>
