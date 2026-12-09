<script lang="ts">
 // Client window for a projector, TV or second monitor. It shows the spread, photos, wall art
 // or slideshow that the presenter chooses, read from the same local project, and never
 // changes the project. Spreads can be turned here too: the main window follows while this
 // window follows it, and stays put while it holds.
 import {onMount} from 'svelte';
 import type {Photo, Show} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t, loadPrefs} from '../i18n.svelte.ts';
 import * as db from '../db.ts';
 import {addAsset, assetUrls, closeCache, currentProject, image, images, openCache} from '../cache.svelte.ts';
 import {registerFont} from '../fonts.ts';
 import {closeImage, decodeOriginal, sessionOriginals} from '../images.ts';
 import {builtinRoomImage, drawPrint, drawWall, outer, roomInfo} from '../wall.ts';
 import {ASPECTS, SlideImages, drawFrame, edgeFor, holdAround, musicOf, timeline} from '../show.ts';
 import {CHANNEL, actualSize, bounds, gridOf, playhead, rulerLength, settleAsked, type DisplayState, type Scene, type ToClient, type ToPresenter} from '../present.ts';
 import {turn, type TurnStyle} from '../turn.svelte.ts';
 import type {Source} from '../render.ts';
 import PageTurn from './PageTurn.svelte';

 let st = $state.raw<DisplayState | null>(null);
 let size = $state({w: innerWidth, h: innerHeight});
 let full = $state(false);
 let idle = $state(true);
 let waiting = $state(false);
 let canvas: HTMLCanvasElement | undefined = $state();
 let channel: BroadcastChannel | undefined;
 let loaded = '';
 const fonts = new Set<string>();

 const scene = $derived<Scene>(st?.scene ?? {t: 'none'});
 /** What to draw: a waiting screen, black, the studio screen or one of the scenes. */
 const visible = $derived(!st ? 'wait' : st.screen === 'black' ? 'black' : st.screen === 'logo' || scene.t === 'none' || !store.project ? 'logo' : scene.t);
 const canvasScene = $derived(visible === 'photo' || visible === 'photos' || visible === 'wall' || visible === 'show');

 /** A spread turned to in this window, until the main window shows it (or moves on by itself). */
 let here = $state<{design: string; spread: string} | null>(null);
 let asked: string[] = [], lastSpread = '', lastScreen = '';
 const spreadView = $derived.by(() => {
  if (scene.t !== 'spread') return undefined;
  const d = store.project?.designs.find(x => x.id === scene.design);
  if (!d) return undefined;
  const views = d.cover ? [d.cover, ...d.spreads] : d.spreads;
  const want = here?.design === d.id ? here.spread : scene.spread;
  const s = views.find(x => x.id === want) ?? views.find(x => x.id === scene.spread);
  if (!s) return undefined;
  // Albums turn their pages; posts and cards slide from one to the next.
  const style: TurnStyle | undefined = d.kind === 'album' ? undefined : turn.style === 'none' ? 'none' : 'slide';
  return {d, s, views, index: views.indexOf(s), style};
 });
 function send(m: ToPresenter) { try {channel?.postMessage(m);} catch {/* closing */} }
 function turnTo(i: number) {
  const v = spreadView;
  if (!v) return;
  const to = v.views[Math.max(0, Math.min(v.views.length - 1, i))];
  if (!to || to.id === v.s.id) return;
  here = {design: v.d.id, spread: to.id};
  if (st?.screen === 'follow') {asked.push(to.id); send({type: 'goto', design: v.d.id, spread: to.id});}
 }
 /** Takes in a state from the main window: answered turns settle, and a move of its own wins. */
 function follow(s: DisplayState) {
  const shown = s.scene.t === 'spread' ? s.scene.spread : '';
  if (s.screen !== lastScreen) {here = null; asked = [];}
  else if (here) {
   const r = settleAsked(asked, shown, lastSpread);
   asked = r.asked;
   if (r.follow) here = null;
  }
  lastSpread = shown; lastScreen = s.screen;
 }

 onMount(() => {
  loadPrefs();
  document.documentElement.dataset.theme = 'dark';
  document.title = 'Lumitake Album — ' + t('預覽視窗', 'Preview window');
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (e: MessageEvent<ToClient>) => {
   const m = e.data;
   if (m.type === 'close') {window.close(); return;}
   if (m.type === 'state') {follow(m.state); st = m.state; waiting = false; void load(m.state.project, m.state.saved);}
  };
  const status = () => send({type: 'status', w: innerWidth, h: innerHeight, fullscreen: !!document.fullscreenElement});
  send({type: 'hello'}); status();
  const beat = setInterval(status, 2000);
  const wait = setTimeout(() => {if (!st) waiting = true;}, 4000);
  const resize = () => {size = {w: innerWidth, h: innerHeight}; status();};
  const fs = () => {full = !!document.fullscreenElement; status();};
  const key = (e: KeyboardEvent) => {
   if (e.key === 'f' || e.key === 'F') {toggleFull(); return;}
   if (visible !== 'spread' || !spreadView || e.metaKey || e.ctrlKey || e.altKey) return;
   const d = e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0;
   if (d) {e.preventDefault(); wake(); turnTo(spreadView.index + d);}
   else if (e.key === 'Home' || e.key === 'End') {e.preventDefault(); turnTo(e.key === 'Home' ? 0 : spreadView.views.length - 1);}
  };
  const bye = () => send({type: 'bye'});
  addEventListener('resize', resize);
  document.addEventListener('fullscreenchange', fs);
  addEventListener('keydown', key);
  addEventListener('pagehide', bye);
  return () => {
   clearInterval(beat); clearTimeout(wait); clearTimeout(idleTimer);
   removeEventListener('resize', resize); document.removeEventListener('fullscreenchange', fs);
   removeEventListener('keydown', key); removeEventListener('pagehide', bye);
   bye(); channel?.close(); showSources.close();
  };
 });

 /** Reads the project again when the presenter saves; switches the image cache with the project. */
 async function load(id: string | null, saved: number) {
  const key = `${id}:${saved}`;
  if (key === loaded) return;
  loaded = key;
  if (!id) {if (store.project) {store.project = null; closeCache();} return;}
  const p = await db.loadProject(id);
  if (!p || loaded !== key) return;
  if (currentProject() !== id) {await openCache(id); fonts.clear(); showSources.keep([]);}
  await store.loadUser().catch(() => undefined);
  for (const a of p.assets) {
   if (a.kind === 'font' ? fonts.has(a.id) : assetUrls[a.id]) continue;
   const blob = await db.getBlob(db.blobKey(id, 'asset', a.id)).catch(() => undefined);
   if (!blob) continue;
   if (a.kind === 'font' && a.family) {await registerFont(a.family, await blob.arrayBuffer()); fonts.add(a.id);}
   else addAsset(a.id, blob);
  }
  if (loaded === key) store.project = p;
 }

 function toggleFull() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
 }
 // The cursor and the hint show only while the mouse moves.
 let idleTimer: ReturnType<typeof setTimeout> | undefined;
 function wake() { idle = false; clearTimeout(idleTimer); idleTimer = setTimeout(() => idle = true, 2500); }

 // A sharper copy of a single photo from its original, scaled to the screen.
 let sharp = $state.raw<{id: string; img: HTMLCanvasElement} | null>(null);
 const photoId = $derived(scene.t === 'photo' ? scene.photo : '');
 $effect(() => {
  const id = photoId;
  if (!id) return;
  let dead = false;
  const timer = setTimeout(async () => {
   const p = store.project, photo = p?.photos.find(x => x.id === id);
   if (!p || !photo || sharp?.id === id) return;
   const original = st?.original;
   if (original) sessionOriginals().set(id, original);
   try {
    const r = await decodeOriginal(p, photo);
    if (dead || !r.original) {closeImage(r.image); return;}
    const dpr = Math.min(2, devicePixelRatio || 1);
    const k = Math.min(1, size.w * dpr / r.image.width, size.h * dpr / r.image.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(r.image.width * k)); c.height = Math.max(1, Math.round(r.image.height * k));
    const cx = c.getContext('2d')!;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(r.image, 0, 0, c.width, c.height);
    closeImage(r.image);
    sharp = {id, img: c};
   } catch {/* The screen proxy stays. */}
   finally {if (original) sessionOriginals().delete(id);}
  }, 250);
  return () => {dead = true; clearTimeout(timer);};
 });

 function drawPhotos(ctx: CanvasRenderingContext2D, ids: string[], W: number, H: number) {
  const photos = ids.map(id => store.photo(id)).filter((p): p is Photo => !!p);
  if (!photos.length) return;
  const m = Math.round(Math.min(W, H) * .03), gap = photos.length > 1 ? Math.round(Math.min(W, H) * .015) : 0;
  const aspect = photos.reduce((s, p) => s + p.width / p.height, 0) / photos.length;
  const {cols, rows} = gridOf(photos.length, W - m * 2, H - m * 2, aspect);
  const cw = (W - m * 2 - gap * (cols - 1)) / cols, ch = (H - m * 2 - gap * (rows - 1)) / rows;
  photos.forEach((p, i) => {
   const c = i % cols, r = Math.floor(i / cols);
   // Centre a shorter last row.
   const inRow = r === rows - 1 ? photos.length - r * cols : cols;
   const shift = (cols - inRow) * (cw + gap) / 2;
   const s = Math.min(cw / p.width, ch / p.height), w = p.width * s, h = p.height * s;
   const x = m + shift + c * (cw + gap) + (cw - w) / 2, y = m + r * (ch + gap) + (ch - h) / 2;
   const img = (photos.length === 1 && sharp?.id === p.id ? sharp.img : image('proxy', p.id)) as Source | undefined;
   if (img) ctx.drawImage(img, x, y, w, h);
   else {ctx.fillStyle = '#1b1b1d'; ctx.fillRect(x, y, w, h);}
  });
 }
 function drawWallScene(ctx: CanvasRenderingContext2D, s: DisplayState, wallId: string, W: number, H: number) {
  const p = store.project, w = p?.walls.find(x => x.id === wallId);
  if (!p || !w) return;
  const img = (id: string) => image('proxy', id) as Source | undefined;
  const sizeOf = (id: string) => {const ph = store.photo(id); return ph ? {w: ph.width, h: ph.height} : undefined;};
  if (s.wallView === 'actual') {
   // Real size for projecting onto a wall: black around the prints sends no light.
   const k = s.pxPerCm, a = actualSize(bounds(w.prints.map(outer)), k, W, H);
   ctx.save(); ctx.translate(a.x, a.y);
   for (const pr of w.prints) drawPrint(ctx, pr, pr.content ? img(pr.content.photo) : undefined, pr.content ? sizeOf(pr.content.photo) : undefined, k);
   ctx.restore();
   return;
  }
  const info = roomInfo(p, w);
  const room = info.builtin ? builtinRoomImage(info.builtin, w.wallColor, () => images.tick++) : image('asset', w.room) as Source | undefined;
  const k = Math.min(W / info.width, H / info.height);
  ctx.save(); ctx.translate((W - info.width * k) / 2, (H - info.height * k) / 2);
  drawWall(ctx, {room, info, wall: w, image: img, sizeOf}, k);
  ctx.restore();
 }

 // Photos and wall art redraw when the scene, the project or a loaded image changes.
 $effect(() => {
  if (!canvas || !canvasScene || visible === 'show') return;
  void images.tick; void sharp;
  const s = st, dpr = Math.min(2, devicePixelRatio || 1), W = size.w, H = size.h;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx || !s) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';
  if (scene.t === 'photo') drawPhotos(ctx, [scene.photo], W, H);
  else if (scene.t === 'photos') drawPhotos(ctx, scene.photos, W, H);
  else if (scene.t === 'wall') drawWallScene(ctx, s, scene.wall, W, H);
 });

 // Slideshows play here in step with the presenter's clock; the music plays in the presenter window.
 let showEdge = 1080;
 const showSources: SlideImages = new SlideImages(() => store.project, {live: true, edgeOf: (s): number => {
  const sh = showData?.sh;
  if (!sh) return 1280;
  const a = ASPECTS[sh.aspect], k = showEdge / Math.min(a.w, a.h);
  return edgeFor(sh, s, showSources, a.w * k, a.h * k);
 }});
 const showData = $derived.by(() => {
  if (scene.t !== 'show') return undefined;
  const p = store.project, sh = p?.shows.find(x => x.id === scene.show);
  if (!p || !sh) return undefined;
  return {sh, tl: timeline(sh, musicOf(p, sh)), aspect: ASPECTS[sh.aspect]};
 });
 $effect(() => {
  if (!canvas || visible !== 'show') return;
  let raf = 0;
  const frame = () => {
   raf = requestAnimationFrame(frame);
   const c = canvas, d = showData, s = scene;
   if (!c || s.t !== 'show') return;
   const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(size.w * dpr), H = Math.round(size.h * dpr);
   if (c.width !== W || c.height !== H) {c.width = W; c.height = H;}
   const ctx = c.getContext('2d');
   if (!ctx) return;
   ctx.setTransform(1, 0, 0, 1, 0, 0);
   ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
   if (!d) return;
   const k = Math.min(W / d.aspect.w, H / d.aspect.h);
   ctx.setTransform(k, 0, 0, k, (W - d.aspect.w * k) / 2, (H - d.aspect.h * k) / 2);
   const time = Math.min(playhead(s, Date.now(), d.tl.total), Math.max(0, d.tl.total - .001));
   showEdge = Math.min(2160, Math.min(d.aspect.w, d.aspect.h) * k);
   void holdAround(showSources, d.sh, d.tl, time);
   drawFrame(ctx, d.aspect.w, d.aspect.h, d.sh, d.tl, time, showSources, store.user.studio, store.project?.name ?? '');
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
 });

 const ruler = $derived(st?.calibrate ? rulerLength(st.ruler, st.pxPerCm, size.w) : 0);
</script>

<div class="display" class:idle role="presentation" data-sharp={sharp?.id ?? ''} onmousemove={wake} ondblclick={toggleFull}>
 {#if visible === 'wait'}
  <div class="display-logo">
   <p>Lumitake Album · {t('預覽視窗', 'Preview window')}</p>
   <small>{waiting ? t('找不到主畫面。請在編輯視窗按「預覽視窗」開啟這個畫面。', 'No main window found. Open this screen from “Preview window” in the editor.') : t('連線中…', 'Connecting…')}</small>
  </div>
 {:else if visible === 'logo'}
  <div class="display-logo">
   <h1>{store.user.studio || store.project?.name || 'Lumitake Album'}</h1>
   {#if store.user.studio && store.project}<p>{store.project.name}</p>{/if}
  </div>
 {:else if visible === 'spread'}
  {#if spreadView}
   <div class="display-center">
    <!-- Pages turn as the main window moves on, and by hand here: drag a page corner, click an edge, swipe or use the arrow keys. -->
    {#key spreadView.d.id}<PageTurn spec={spreadView.d.spec} views={spreadView.views} index={spreadView.index} margin={.94} interactive style={spreadView.style} cls="display-spread" onturn={turnTo}/>{/key}
   </div>
   {#if !idle && spreadView.views.length > 1}
    {#if spreadView.index > 0}<button class="display-nav prev" onclick={() => turnTo(spreadView!.index - 1)} ondblclick={e => e.stopPropagation()} aria-label={t('上一頁', 'Previous')} data-testid="display-prev">‹</button>{/if}
    {#if spreadView.index < spreadView.views.length - 1}<button class="display-nav next" onclick={() => turnTo(spreadView!.index + 1)} ondblclick={e => e.stopPropagation()} aria-label={t('下一頁', 'Next')} data-testid="display-next">›</button>{/if}
   {/if}
  {/if}
 {:else if canvasScene}
  <canvas bind:this={canvas} class="display-canvas" style:width="{size.w}px" style:height="{size.h}px"></canvas>
 {/if}

 {#if st?.calibrate && ruler}
  <div class="display-ruler" style:width="{ruler * st.pxPerCm}px" style:--tick="{st.pxPerCm * 10}px">
   <span class="ruler-text">{t(`量這條線在牆上的實際長度，輸入到主畫面（應為 ${ruler} cm）`, `Measure this line on the wall and enter it on the main screen (should be ${ruler} cm)`)}</span>
   <span class="ruler-end">0</span><span class="ruler-end right">{ruler} cm</span>
  </div>
 {/if}
 {#if !idle && !full && visible !== 'wait'}
  <div class="display-hint">{visible === 'spread'
   ? t('拖曳頁角、點左右兩側、滑動或按 ← → 翻頁 · 雙擊空白處或按 F 全螢幕', 'Turn pages by dragging a corner, clicking either side, swiping or with ← → · double-click empty space or press F for full screen')
   : t('雙擊或按 F 進入全螢幕 · 內容由主畫面控制', 'Double-click or press F for full screen · controlled from the main window')}</div>
 {/if}
</div>
