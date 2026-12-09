<script lang="ts">
 // Slideshow editor: slides from photos, album spreads and wall art, timed to music beats,
 // with a live preview, full-screen playback and MP4 export. A show is either full-screen slides
 // or a photo wall: framed prints on a painted wall that slides past or swaps prints with a fade.
 import {onMount, untrack} from 'svelte';
 import type {PhotoWall, Show, Slide, WallLabel} from '../model.ts';
 import {photoWall, uid, wallLabel} from '../model.ts';
 import {readShots} from '../images.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {assetUrls, images, thumbUrls} from '../cache.svelte.ts';
 import {dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {sortPhotos} from '../autodesign.ts';
 import {ASPECTS, SlideImages, canEncodeVideo, drawFrame, edgeFor, exportVideo, holdAround, musicOf, recordVideo, slideAt, timeline, videoSize} from '../show.ts';
 import {download} from '../export/exporter.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import {live} from '../presenter.svelte.ts';
 import {FRAMES, FRAME_SETS, frameSwatch} from '../frames.ts';
 import Icon from './Icon.svelte';

 const show = $derived(store.show!);
 const project = $derived(store.project!);
 const music = $derived(musicOf(project, show));
 const tl = $derived(timeline(show, music));
 let canvas: HTMLCanvasElement | undefined = $state();
 let stage: HTMLDivElement | undefined = $state();
 let strip: HTMLDivElement | undefined = $state();
 let size = $state({w: 640, h: 360});
 let time = $state(0);
 let playing = $state(false);
 let selected = $state<string | null>(null);
 let insertAt = $state<number | null>(null);
 let exporting = $state<{done: number; total: number; stage: string} | null>(null);
 let templateName = $state('');
 let prepared = $state(0);
 // Pictures for the preview: the screen proxies in the editor; originals at the screen's size in
 // full screen, so a 4K or Retina display shows every pixel.
 let drawEdge = 720;
 const sources: SlideImages = new SlideImages(() => store.project, {live: true, onLoad: () => prepared++, edgeOf: (s): number => {
  const a = ASPECTS[show.aspect], k = drawEdge / Math.min(a.w, a.h);
  return edgeFor(show, s, sources, a.w * k, a.h * k);
 }});
 const cancel = {cancel: false};
 const aspect = $derived(ASPECTS[show.aspect]);
 const view = $derived.by(() => {
  const s = Math.min(size.w / aspect.w, size.h / aspect.h);
  return {w: Math.max(80, Math.round(aspect.w * s)), h: Math.max(45, Math.round(aspect.h * s))};
 });
 const slide = $derived(show.slides.find(s => s.id === selected));
 const current = $derived(show.slides.length ? slideAt(tl, time) : -1);

 onMount(() => {
  const ro = new ResizeObserver(([e]) => size = {w: e.contentRect.width - 16, h: e.contentRect.height - 16});
  ro.observe(stage!);
  const off = dropTarget({el: () => strip, over, leave: () => insertAt = null, drop});
  // A new photo wall starts with the best photos already hung.
  if (show.style === 'wall' && !show.slides.length && project.photos.length) addPhotos();
  return () => {ro.disconnect(); off(); stop(); sources.close(); live.playback = undefined; if (store.theater) store.theater = false;};
 });
 // The client screen plays the same slideshow on this window's clock; the music stays here.
 const share = () => {live.playback = {show: show.id, playing, time, at: Date.now()};};
 $effect(() => {if (!playing) share();});
 // Size the preview when its space changes, and repaint when the show or its pictures do; playback
 // paints each frame itself, so the canvas is not reallocated on every tick.
 $effect(() => {
  if (!canvas) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(view.w * dpr); canvas.height = Math.round(view.h * dpr);
  untrack(paint);
 });
 $effect(() => {
  void prepared; void images.tick; void JSON.stringify(show); void tl; void store.user.studio;
  untrack(paint);
 });
 function paint() {
  const c = full ? fullCanvas : canvas, ctx = c?.getContext('2d');
  if (!ctx || !c) return;
  const at = Math.min(time, Math.max(0, tl.total - .001));
  // In full screen, pictures are wanted at the screen's size (by its short side, as for a video).
  drawEdge = full ? Math.min(2160, Math.min(c.width, c.height)) : 720;
  void holdAround(sources, show, tl, at);
  if (!full) {
   ctx.setTransform(c.width / aspect.w, 0, 0, c.height / aspect.h, 0, 0);
   drawFrame(ctx, aspect.w, aspect.h, show, tl, at, sources, store.user.studio, project.name);
   return;
  }
  // Full screen: landscape shows fill a landscape screen; others keep their shape, centred on black.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
  if (aspect.w > aspect.h && c.width > c.height) {
   const k = Math.min(c.width, c.height) / 1080;
   ctx.setTransform(k, 0, 0, k, 0, 0);
   drawFrame(ctx, c.width / k, c.height / k, show, tl, at, sources, store.user.studio, project.name);
  } else {
   const k = Math.min(c.width / aspect.w, c.height / aspect.h);
   ctx.setTransform(k, 0, 0, k, (c.width - aspect.w * k) / 2, (c.height - aspect.h * k) / 2);
   drawFrame(ctx, aspect.w, aspect.h, show, tl, at, sources, store.user.studio, project.name);
  }
 }

 // Full-screen playback (Tab, the ⋯ menu or the button by the time): music and the preview
 // window follow as in the editor; Esc leaves.
 const full = $derived(store.theater && show.slides.length > 0);
 let fullCanvas: HTMLCanvasElement | undefined = $state();
 let fullEl: HTMLDivElement | undefined = $state();
 // Keys go to the player, not to the button that opened it.
 $effect(() => {fullEl?.focus();});
 let winW = $state(1280), winH = $state(800);
 let idle = $state(false), idleTimer = 0, entered = false;
 let loop = $state(localStorage.getItem('show-loop') === '1');
 function wake() {
  idle = false; clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {if (playing) idle = true;}, 2500);
 }
 $effect(() => {
  if (!full) return;
  untrack(() => {
   entered = false;
   document.documentElement.requestFullscreen?.().then(() => {entered = true;}).catch(() => undefined);
   if (!playing) play();
   wake();
  });
  const key = (e: KeyboardEvent) => {
   const onControl = !!(e.target as HTMLElement)?.closest?.('button, input, select');
   if (e.key === 'Escape') {e.preventDefault(); store.theater = false;}
   else if (e.key === ' ' && !onControl) {e.preventDefault(); if (playing) stop(); else play();}
   else if (e.key === 'ArrowRight' && !onControl) {e.preventDefault(); step(1);}
   else if (e.key === 'ArrowLeft' && !onControl) {e.preventDefault(); step(-1);}
   else return;
   wake();
  };
  // Esc in a browser's full screen leaves it without a key event; leave playback with it.
  const screen = () => {if (!document.fullscreenElement && entered) store.theater = false;};
  addEventListener('keydown', key, true);
  document.addEventListener('fullscreenchange', screen);
  return () => {
   removeEventListener('keydown', key, true);
   document.removeEventListener('fullscreenchange', screen);
   clearTimeout(idleTimer); idle = false;
   untrack(() => {
    stop();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    queueMicrotask(paint);
   });
  };
 });
 $effect(() => {
  if (!fullCanvas) return;
  void prepared; void JSON.stringify(show);
  const dpr = Math.min(2, devicePixelRatio || 1);
  fullCanvas.width = Math.round(winW * dpr); fullCanvas.height = Math.round(winH * dpr);
  untrack(paint);
 });
 /** Next or previous slide; back first returns to the start of the current one. */
 function step(d: number) {
  if (!show.slides.length) return;
  const i = Math.max(0, slideAt(tl, time));
  const target = d < 0 && time - (tl.starts[i] ?? 0) > 1.5 ? i : Math.max(0, Math.min(show.slides.length - 1, i + d));
  seek(tl.starts[target] ?? 0);
 }
 function toggleLoop() { loop = !loop; localStorage.setItem('show-loop', loop ? '1' : '0'); }

 // Preview playback; music plays through audio elements one track after another.
 let audio: HTMLAudioElement | null = null, raf = 0, clock = 0, trackStart = 0;
 function startTrack(at: number) {
  let offset = 0;
  for (const a of music) {
   const d = a.duration ?? 0;
   if (at < offset + d) {
    audio = new Audio(assetUrls[a.id]);
    audio.currentTime = at - offset; trackStart = offset;
    audio.onended = () => {if (playing) startTrack(offset + d + .001);};
    void audio.play().catch(() => undefined);
    return;
   }
   offset += d;
  }
  audio = null;
 }
 function play() {
  if (!show.slides.length) return;
  if (time >= tl.total - .05) time = 0;
  playing = true;
  clock = performance.now() - time * 1000;
  if (music.length) startTrack(time);
  share();
  let shared = performance.now();
  const tick = () => {
   if (!playing) return;
   time = audio && !audio.paused ? trackStart + audio.currentTime : (performance.now() - clock) / 1000;
   if (audio && !audio.paused) clock = performance.now() - time * 1000;
   if (time >= tl.total) {
    if (loop && full) {stop(); time = 0; play(); return;}
    time = tl.total; stop(); paint(); if (full) wake(); return;
   }
   // Correct the client's clock now and then, since the music clock leads.
   if (performance.now() - shared > 1000) {shared = performance.now(); share();}
   paint();
   raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
 }
 function stop() {
  playing = false; cancelAnimationFrame(raf);
  if (audio) {audio.onended = null; audio.pause(); audio = null;}
 }
 function seek(v: number) { const was = playing; stop(); time = v; paint(); if (was) play(); }

 // Building the slide list.
 function over(x: number, _y: number, p: DragPayload) {
  if (!p.photos.length) return false;
  const cards = [...strip!.querySelectorAll<HTMLElement>('[data-slide]')];
  let at = cards.length;
  for (const [i, c] of cards.entries()) {const r = c.getBoundingClientRect(); if (x < r.left + r.width / 2) {at = i; break;}}
  insertAt = at;
  return true;
 }
 function drop(_x: number, _y: number, p: DragPayload) {
  const at = insertAt ?? show.slides.length; insertAt = null;
  if (!p.photos.length) return;
  store.edit(() => {show.slides.splice(at, 0, ...p.photos.map((photo): Slide => ({id: uid(), t: 'photo', photo, fit: 'contain'})));});
 }
 function add(s: Slide) { store.edit(() => {show.slides.push(s);}); selected = s.id; }
 function addPhotos() {
  const ids = store.photoSel.length ? store.photoSel : sortPhotos(project.photos.filter(p => p.rating >= 4 || p.favorite), 'date').map(p => p.id);
  const list = ids.length ? ids : sortPhotos(project.photos, 'date').slice(0, 40).map(p => p.id);
  if (!list.length) {store.notify(t('先匯入照片', 'Import photos first')); return;}
  store.edit(() => {show.slides.push(...list.map((photo): Slide => ({id: uid(), t: 'photo', photo, fit: 'contain'})));});
  const n = list.length;
  store.notify(store.photoSel.length ? t(`已加入選取的 ${n} 張照片`, `Added ${n} selected photos`) : ids.length ? t(`已加入 ${n} 張高星等或最愛照片`, `Added ${n} top-rated or favourite photos`) : t(`已依拍攝時間加入 ${n} 張照片`, `Added ${n} photos by date`));
 }
 function addDesign(id: string) {
  const d = project.designs.find(x => x.id === id);
  if (!d) return;
  const list = [...(d.cover?.items.length ? [d.cover] : []), ...d.spreads.filter(s => s.items.length)];
  store.edit(() => {show.slides.push(...list.map((s): Slide => ({id: uid(), t: 'spread', design: d.id, spread: s.id})));});
 }
 function move(id: string, d: number) {
  const i = show.slides.findIndex(s => s.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= show.slides.length) return;
  store.edit(() => {const [s] = show.slides.splice(i, 1); show.slides.splice(j, 0, s);});
 }
 function remove(id: string) { store.edit(() => {show.slides = show.slides.filter(s => s.id !== id);}); if (selected === id) selected = null; }
 function saveTemplate() {
  const {aspect: a, mode, pattern, speed, duration, match, transition, fade, kenburns, bg, ink, style, wall} = $state.snapshot(show) as Show;
  store.user.showTemplates.push({id: uid(), name: templateName.trim() || t('我的幻燈片範本', 'My slideshow template'), show: {aspect: a, mode, pattern, speed, duration, match, transition, fade, kenburns, bg, ink, style: style ?? 'slides', ...(wall ? {wall} : {})}});
  void store.saveUser(); templateName = '';
  store.notify(t('已儲存範本', 'Template saved'));
 }
 function useTemplate(id: string) {
  const tpl = store.user.showTemplates.find(x => x.id === id);
  if (tpl) store.edit(() => Object.assign(show, structuredClone(tpl.show)));
 }
 async function exportMp4() {
  stop(); cancel.cancel = false;
  exporting = {done: 0, total: 1, stage: 'prepare'};
  try {
   const snap = $state.snapshot(show) as Show;
   const run = canEncodeVideo() ? exportVideo : recordVideo;
   const blob = await run(project, snap, store.user.studio, p => exporting = {...p}, cancel);
   if (blob) download(blob, `${project.name}_${show.name}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`.replace(/[\\/:*?"<>|]+/g, '-'));
  } catch (e) {
   const msg = e instanceof Error ? e.message : String(e);
   store.notify(msg === 'video codec 4k' ? t('這台裝置無法編碼 4K 影片，請改選 1080p。', 'This device cannot encode 4K video; choose 1080p.') : t('影片輸出失敗：', 'Video export failed: ') + msg);
  } finally {exporting = null;}
 }
 const clock2 = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
 const patterns = [['all', '每一拍', 'Every beat'], ['skip4', '跳過第 4 拍', 'Skip beat 4'], ['b13', '第 1、3 拍', 'Beats 1 & 3'], ['b24', '第 2、4 拍', 'Beats 2 & 4'], ['b12', '第 1、2 拍', 'Beats 1 & 2'], ['skip1', '跳過第 1 拍', 'Skip beat 1']] as const;
 const speeds = [[1, '很快', 'Very fast'], [.5, '快', 'Fast'], [.33, '中', 'Medium'], [.25, '慢', 'Slow']] as const;
 const designName = (id: string) => project.designs.find(d => d.id === id)?.name ?? '';

 // Photo wall settings.
 const pw = $derived(show.style === 'wall' ? show.wall ?? photoWall() : undefined);
 function setStyle(style: 'slides' | 'wall') {
  store.edit(() => {show.style = style; if (style === 'wall' && !show.wall) show.wall = photoWall();});
  if (style === 'wall' && !show.slides.length && project.photos.length) addPhotos();
 }
 function setWall(change: Partial<PhotoWall>) { store.edit(() => {show.wall = {...(show.wall ?? photoWall()), ...change};}); }
 type SceneId = NonNullable<PhotoWall['scene']>;
 const SCENES: [SceneId, string, string, string, string][] = [
  ['wall', '簡潔牆面', 'Plain wall', '乾淨的牆，柔和的光', 'A clean wall in soft light'],
  ['home', '居家畫廊', 'Home gallery', '櫃子上倚放相框，錯落掛畫', 'Frames leaning on a sideboard, hung in groups'],
  ['gallery', '美術館', 'Gallery', '白牆木地板，聚光燈與說明牌', 'White walls, spotlights and labels'],
  ['museum', '博物館', 'Museum', '深色牆面、護牆板與古典金框', 'Deep walls, panelling and gilt frames'],
 ];
 /** Picking a room also sets what suits it; each can still be changed. */
 function setScene(scene: SceneId) {
  const cur = show.wall ?? photoWall(), on = (l?: WallLabel) => ({...(l ?? wallLabel()), on: true});
  const presets: Record<SceneId, Partial<PhotoWall>> = {
   wall: {scene, hang: 'line', light: 'soft', color: '#ece9e3'},
   home: {scene, light: 'soft', color: '#e8e3da', furniture: cur.furniture ?? 'walnut', frames: 'mixed'},
   gallery: {scene, hang: 'line', light: 'spot', color: '#f2f1ed', frames: 'gallery', label: on(cur.label)},
   museum: {scene, hang: 'line', light: 'spot', color: '#5b2a2c', frames: 'classic', label: on(cur.label)},
  };
  setWall(presets[scene]);
 }
 function setLabel(change: Partial<WallLabel>) { setWall({label: {...(pw?.label ?? wallLabel()), ...change}}); }
 // Labels with camera or exposure: read them from the originals of photos imported before they were kept.
 const shotsTried = new Set<string>();
 $effect(() => {
  const l = pw?.label;
  if (!l?.on || !(l.camera || l.exposure)) return;
  const ids = new Set(show.slides.flatMap(s => s.t === 'photo' ? [s.photo] : []));
  const todo = project.photos.filter(p => ids.has(p.id) && !p.shot && !shotsTried.has(p.id));
  if (!todo.length) return;
  for (const p of todo) shotsTried.add(p.id);
  void readShots(project, todo, (p, shot) => {store.quiet(() => {p.shot = shot;}); prepared++;});
 });
 const WALL_COLORS = [['#ece9e3', '暖白', 'Warm white'], ['#f2f1ed', '畫廊白', 'Gallery white'], ['#dad6cf', '淺灰', 'Light grey'], ['#e3d8c7', '米色', 'Beige'],
  ['#b9c1b0', '鼠尾草綠', 'Sage'], ['#aab6c0', '霧藍', 'Mist blue'], ['#3b3c3e', '炭灰', 'Charcoal'], ['#26303b', '深藍', 'Navy'], ['#2e3a32', '墨綠', 'Forest'], ['#5b2a2c', '酒紅', 'Oxblood']] as const;
 const swatchMode = $derived(pw?.mat ?? 'auto'), swatchWall = $derived(pw?.color ?? '#ece9e3');
 const swatchUrls = $derived(pw ? Object.fromEntries(FRAMES.map(f => [f.id, frameSwatch(f, swatchMode, swatchWall)])) : {});
</script>

<svelte:window bind:innerWidth={winW} bind:innerHeight={winH}/>

<div class="show-editor">
 <div class="show-main">
  <div class="show-stage" bind:this={stage}>
   <canvas bind:this={canvas} style:width="{view.w}px" style:height="{view.h}px"></canvas>
  </div>
  <div class="transport">
   <button class="icon-btn" onclick={() => playing ? stop() : play()} disabled={!show.slides.length} aria-label={playing ? t('暫停', 'Pause') : t('播放', 'Play')}>{playing ? '❚❚' : '▶'}</button>
   <span class="time">{clock2(time)} / {clock2(tl.total)}</span>
   <input type="range" min="0" max={Math.max(.1, tl.total)} step=".01" value={time} oninput={e => seek(+e.currentTarget.value)} aria-label={t('時間', 'Time')}/>
   <span class="muted">{show.slides.length} {t('張投影片', 'slides')}{tl.music ? ` · ${t('音樂', 'music')} ${clock2(tl.music)}` : ''}</span>
   <button class="chip full-btn" onclick={() => store.theater = true} disabled={!show.slides.length} title={t('全螢幕播放 (Tab)', 'Play full screen (Tab)')}><Icon name="expand" size={15}/>{t('全螢幕播放', 'Full screen')}</button>
  </div>
  <div class="slide-strip" bind:this={strip}>
   {#each show.slides as s, i (s.id)}
    {#if insertAt === i}<div class="insert-marker"></div>{/if}
    <button class="slide-card" data-slide={s.id} class:on={selected === s.id} class:playing={current === i} onclick={() => {selected = s.id; seek(tl.starts[i] ?? 0);}}>
     {#if s.t === 'photo'}{#if thumbUrls[s.photo]}<img src={thumbUrls[s.photo]} alt=""/>{/if}
     {:else if s.t === 'spread'}
      {@const d = project.designs.find(x => x.id === s.design)}
      {@const sp = d?.spreads.find(x => x.id === s.spread) ?? (d?.cover?.id === s.spread ? d.cover : undefined)}
      {#if d && sp}<SpreadCanvas spec={d.spec} spread={sp} width={120}/>{:else}<span>?</span>{/if}
     {:else if s.t === 'wall'}<span>▣ {project.walls.find(w => w.id === s.wall)?.name}</span>
     {:else if s.t === 'title'}<span class="title-card">{s.title || project.name}</span>
     {:else}<span class="title-card">{store.user.studio || 'Logo'}</span>{/if}
     <small>{i + 1} · {(((tl.starts[i + 1] ?? tl.total) - (tl.starts[i] ?? 0))).toFixed(1)}s</small>
    </button>
   {:else}
    <div class="well-empty">{t('把照片從下方影像庫拖到這裡，或用右側按鈕加入投影片。', 'Drag photos here from the image well, or add slides with the buttons on the right.')}</div>
   {/each}
   {#if insertAt !== null && insertAt >= show.slides.length && show.slides.length}<div class="insert-marker"></div>{/if}
  </div>
 </div>
 <aside class="inspector show-panel">
  {#if slide}
   <section>
    <h3>{t('投影片', 'Slide')} {show.slides.indexOf(slide) + 1}</h3>
    {#if slide.t === 'title'}
     <label class="field">{t('標題', 'Title')}<input bind:value={slide.title} onchange={() => store.commit()} placeholder={project.name}/></label>
     <label class="field">{t('副標', 'Subtitle')}<input bind:value={slide.sub} onchange={() => store.commit()}/></label>
    {:else if slide.t === 'photo' && pw}
     {#if pw.label?.on}<label class="field">{t('說明牌文字', 'Label text')}<input bind:value={slide.caption} onchange={() => store.commit()} placeholder={t('留空則用檔名', 'File name when empty')}/></label>{/if}
    {:else if slide.t === 'photo' && !pw}
     <div class="seg"><button class:on={slide.fit === 'contain'} onclick={() => store.edit(() => {slide.fit = 'contain';})}>{t('完整顯示', 'Fit')}</button><button class:on={slide.fit === 'cover'} onclick={() => store.edit(() => {slide.fit = 'cover';})}>{t('填滿畫面', 'Fill')}</button></div>
    {:else if slide.t === 'spread'}<p class="hint">{designName(slide.design)}</p>{/if}
    <div class="row-buttons wrap">
     <button onclick={() => move(slide.id, -1)}>‹ {t('前移', 'Earlier')}</button>
     <button onclick={() => move(slide.id, 1)}>{t('後移', 'Later')} ›</button>
     <button class="danger" onclick={() => remove(slide.id)}>✕ {t('刪除', 'Delete')}</button>
    </div>
   </section>
  {/if}
  <section>
   <h3>{t('加入投影片', 'Add slides')}</h3>
   <div class="row-buttons wrap">
    <button onclick={addPhotos}>＋ {store.photoSel.length ? t(`選取的 ${store.photoSel.length} 張`, `${store.photoSel.length} selected`) : t('精選照片', 'Best photos')}</button>
    <button onclick={() => add({id: uid(), t: 'title', title: project.name, sub: ''})}>＋ {t('標題', 'Title')}</button>
    <button onclick={() => add({id: uid(), t: 'logo'})}>＋ {t('工作室', 'Studio')}</button>
   </div>
   {#if project.designs.length}
    <select onchange={e => {addDesign(e.currentTarget.value); e.currentTarget.value = '';}} aria-label={t('加入相簿跨頁', 'Add album spreads')}>
     <option value="">{t('＋ 加入整本相簿的跨頁…', '+ Add all spreads of…')}</option>
     {#each project.designs as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
    </select>
   {/if}
   {#if project.walls.length}
    <select onchange={e => {const id = e.currentTarget.value; if (id) add({id: uid(), t: 'wall', wall: id}); e.currentTarget.value = '';}} aria-label={t('加入掛畫', 'Add wall art')}>
     <option value="">{t('＋ 加入掛畫情境…', '+ Add wall art…')}</option>
     {#each project.walls as w (w.id)}<option value={w.id}>{w.name}</option>{/each}
    </select>
   {/if}
   {#if show.slides.length}<button class="small-btn danger" onclick={() => {if (confirm(t('清除所有投影片？', 'Remove all slides?'))) store.edit(() => {show.slides = [];});}}>{t('清除全部', 'Clear all')}</button>{/if}
  </section>
  <section>
   <h3>{t('音樂與節奏', 'Music & timing')}</h3>
   {#each music as a (a.id)}<div class="tag-row"><span>♫ {a.name}</span><small>{a.bpm} BPM</small><button class="small-btn" onclick={() => store.edit(() => {show.music = show.music.filter(x => x !== a.id);})}>✕</button></div>
   {:else}<p class="hint">{t('在下方「音樂」分頁加入你有授權的音樂檔，再點選加入。', 'Add music you are licensed to use in the Music tab below, then select it.')}</p>{/each}
   <div class="seg">
    <button class:on={show.mode === 'beat'} onclick={() => store.edit(() => {show.mode = 'beat';})} disabled={!music.length}>♪ {t('跟著節拍', 'On the beat')}</button>
    <button class:on={show.mode === 'timed'} onclick={() => store.edit(() => {show.mode = 'timed';})}>⏱ {t('固定秒數', 'Timed')}</button>
   </div>
   {#if show.mode === 'beat' && music.length}
    <label class="field">{t('切換節拍', 'Beat pattern')}<select bind:value={show.pattern} onchange={() => store.commit()}>{#each patterns as [v, zh, en] (v)}<option value={v}>{t(zh, en)}</option>{/each}</select></label>
    <label class="field">{t('速度', 'Speed')}<select bind:value={show.speed} onchange={() => store.commit()}>{#each speeds as [v, zh, en] (v)}<option value={v}>{t(zh, en)}</option>{/each}</select></label>
    {#if tl.starts.length && tl.total < tl.music - 2}<p class="hint">{t(`投影片在 ${clock2(tl.total)} 播完，音樂會淡出；可加入更多投影片或放慢速度。`, `Slides end at ${clock2(tl.total)} and the music fades out; add slides or slow down.`)}</p>{/if}
   {:else}
    <label class="field">{t('每張秒數', 'Seconds per slide')} <span>{show.duration.toFixed(1)}s</span><input type="range" min="1" max="12" step=".5" bind:value={show.duration} onchange={() => store.commit()} disabled={show.match && !!music.length}/></label>
    {#if music.length}<label class="toggle"><input type="checkbox" bind:checked={show.match} onchange={() => store.commit()}/> {t('配合音樂長度', 'Fit to the music length')}</label>{/if}
   {/if}
  </section>
  <section>
   <h3>{t('樣式', 'Style')}</h3>
   <div class="seg" role="group" aria-label={t('樣式', 'Style')}>
    <button class:on={!pw} onclick={() => setStyle('slides')}>{t('幻燈片', 'Slides')}</button>
    <button class:on={!!pw} onclick={() => setStyle('wall')} data-testid="style-wall"><Icon name="frames" size={14}/>{t('相片牆', 'Photo wall')}</button>
   </div>
   <label class="field">{t('畫面比例', 'Aspect')}<select bind:value={show.aspect} onchange={() => store.commit()}>{#each Object.keys(ASPECTS) as a (a)}<option value={a}>{a}{a === '9:16' ? t('（手機直式）', ' (phone)') : ''}</option>{/each}</select></label>
   {#if pw}
    <div class="field-title">{t('場景', 'Room')}</div>
    <div class="pw-scenes" role="group" aria-label={t('場景', 'Room')}>
     {#each SCENES as [id, zh, en, dz, de] (id)}
      <button class="pw-scene" class:on={(pw.scene ?? 'wall') === id} onclick={() => setScene(id)}><b>{t(zh, en)}</b><small>{t(dz, de)}</small></button>
     {/each}
    </div>
    <div class="seg" role="group" aria-label={t('動態', 'Motion')}>
     <button class:on={pw.motion === 'slide'} onclick={() => setWall({motion: 'slide'})}>{t('牆面滑動', 'Slide along')}</button>
     <button class:on={pw.motion === 'fade'} onclick={() => setWall({motion: 'fade'})}>{t('淡入淡出', 'Fade')}</button>
    </div>
    {#if pw.motion === 'fade'}<label class="field">{t('換框速度', 'Swap length')} <span>{(show.fade * 1.6).toFixed(1)}s</span><input type="range" min=".3" max="2" step=".1" bind:value={show.fade} onchange={() => store.commit()}/></label>{/if}
    {#if (pw.scene ?? 'wall') !== 'home'}
     <div class="seg" role="group" aria-label={t('排列', 'Hanging')}>
      <button class:on={(pw.hang ?? 'line') === 'line'} onclick={() => setWall({hang: 'line'})}>{t('排成一列', 'In a row')}</button>
      <button class:on={pw.hang === 'salon'} onclick={() => setWall({hang: 'salon'})}>{t('錯落成組', 'Staggered groups')}</button>
     </div>
    {:else}
     <div class="seg" role="group" aria-label={t('櫃子', 'Sideboard')}>
      {#each [['walnut', '胡桃木櫃', 'Walnut'], ['oak', '橡木櫃', 'Oak'], ['white', '白色櫃', 'White'], ['black', '黑色櫃', 'Black']] as const as [id, zh, en] (id)}
       <button class:on={(pw.furniture ?? 'walnut') === id} onclick={() => setWall({furniture: id})}>{t(zh, en)}</button>
      {/each}
     </div>
    {/if}
    <div class="seg" role="group" aria-label={t('燈光', 'Lighting')}>
     <button class:on={pw.light === 'even'} onclick={() => setWall({light: 'even'})}>{t('均勻光', 'Even')}</button>
     <button class:on={(pw.light ?? 'soft') === 'soft'} onclick={() => setWall({light: 'soft'})}>{t('柔光', 'Soft')}</button>
     <button class:on={pw.light === 'spot'} onclick={() => setWall({light: 'spot'})}>{t('展覽聚光', 'Spotlights')}</button>
    </div>
    {#if (pw.scene ?? 'wall') !== 'home' && (pw.hang ?? 'line') === 'line'}
     <label class="toggle"><input type="checkbox" checked={!!pw.label?.on} onchange={e => setLabel({on: e.currentTarget.checked})}/> {t('展覽說明牌', 'Exhibition labels')}</label>
     {#if pw.label?.on}
      <div class="pw-sets" role="group" aria-label={t('說明牌內容', 'Label shows')}>
       {#each [['name', '檔名', 'File name'], ['date', '拍攝日期', 'Date'], ['camera', '相機與鏡頭', 'Camera and lens'], ['exposure', '拍攝參數', 'Exposure']] as const as [key, zh, en] (key)}
        <button class="chip" class:on={pw.label[key]} aria-pressed={pw.label[key]} onclick={() => setLabel({[key]: !pw.label?.[key]})}>{t(zh, en)}</button>
       {/each}
      </div>
      <p class="hint">{t('選一張投影片，可為它的說明牌寫上自己的文字。', 'Select a slide to write its own label text.')}</p>
     {/if}
    {/if}
    <div class="field-title">{t('相框', 'Frames')}</div>
    <div class="pw-sets" role="group" aria-label={t('相框組合', 'Frame sets')}>
     {#each FRAME_SETS as fs (fs.id)}<button class="chip" class:on={pw.frames === fs.id} onclick={() => setWall({frames: fs.id})}>{t(fs.zh, fs.en)}</button>{/each}
    </div>
    <div class="pw-frames" data-testid="pw-frames">
     {#each FRAMES as f (f.id)}
      <button class="pw-frame" class:on={pw.frames === f.id} class:in-set={FRAME_SETS.find(s => s.id === pw.frames)?.frames.includes(f.id)} onclick={() => setWall({frames: f.id})} title={t(f.zh, f.en)}>
       <img src={swatchUrls[f.id]} alt=""/><span>{t(f.zh, f.en)}</span>
      </button>
     {/each}
    </div>
    <div class="seg small" role="group" aria-label={t('卡紙', 'Mat')}>
     <button class:on={pw.mat === 'auto'} onclick={() => setWall({mat: 'auto'})}>{t('卡紙：依相框', 'Mat: per frame')}</button>
     <button class:on={pw.mat === 'on'} onclick={() => setWall({mat: 'on'})}>{t('都加', 'All')}</button>
     <button class:on={pw.mat === 'off'} onclick={() => setWall({mat: 'off'})}>{t('不加', 'None')}</button>
    </div>
    <div class="field-title">{t('牆面', 'Wall')}</div>
    <div class="wall-colors">
     {#each WALL_COLORS as [c, zh, en] (c)}<button class="wall-color" class:on={pw.color === c} style:background={c} onclick={() => setWall({color: c})} title={t(zh, en)} aria-label={t(zh, en)}></button>{/each}
     <input type="color" value={pw.color} onchange={e => setWall({color: e.currentTarget.value})} aria-label={t('自訂牆面顏色', 'Custom wall colour')}/>
    </div>
   {:else}
   <label class="field">{t('轉場', 'Transition')}<select bind:value={show.transition} onchange={() => store.commit()}><option value="fade">{t('交叉淡化', 'Crossfade')}</option><option value="black">{t('淡入黑場', 'Dip to black')}</option><option value="cut">{t('直接切換', 'Cut')}</option></select></label>
   {#if show.transition !== 'cut'}<label class="field">{t('轉場長度', 'Transition length')} <span>{show.fade.toFixed(1)}s</span><input type="range" min=".2" max="2" step=".1" bind:value={show.fade} onchange={() => store.commit()}/></label>{/if}
   <label class="toggle"><input type="checkbox" bind:checked={show.kenburns} onchange={() => store.commit()}/> {t('緩慢推移（Ken Burns）', 'Slow pan and zoom')}</label>
   <div class="color-row"><span>{t('背景', 'Background')}</span><input type="color" bind:value={show.bg} onchange={() => store.commit()}/><span>{t('文字', 'Text')}</span><input type="color" bind:value={show.ink} onchange={() => store.commit()}/></div>
   {/if}
   {#if store.user.showTemplates.length}
    <select onchange={e => {useTemplate(e.currentTarget.value); e.currentTarget.value = '';}} aria-label={t('套用範本', 'Use template')}>
     <option value="">{t('套用已存範本…', 'Use a saved template…')}</option>
     {#each store.user.showTemplates as tpl (tpl.id)}<option value={tpl.id}>{tpl.name}</option>{/each}
    </select>
   {/if}
   <form class="pin-row" onsubmit={e => {e.preventDefault(); saveTemplate();}}><input bind:value={templateName} placeholder={t('範本名稱', 'Template name')}/><button class="btn">{t('存為範本', 'Save')}</button></form>
  </section>
  <section>
   <h3>{t('輸出影片', 'Export video')}</h3>
   <div class="seg" role="group" aria-label={t('影片解析度', 'Video resolution')}>
    <button class:on={show.res !== '4k'} onclick={() => store.edit(() => {show.res = '1080';})}>1080p</button>
    <button class:on={show.res === '4k'} onclick={() => store.edit(() => {show.res = '4k';})}>4K</button>
   </div>
   <p class="hint">{videoSize(show).w} × {videoSize(show).h} · 30 fps · {canEncodeVideo() ? 'MP4 (H.264)' : t('即時錄製（此瀏覽器不支援快速編碼）', 'real-time recording (fast encoding unavailable here)')}{show.res === '4k' ? t('・照片從原檔讀取', ' · photos read from originals') : ''}</p>
   {#if exporting}
    <div class="import-progress"><span>{exporting.stage === 'prepare' ? t('準備中', 'Preparing') : exporting.stage === 'audio' ? t('編碼音樂', 'Encoding audio') : `${Math.round(exporting.done / Math.max(1, exporting.total) * 100)}%`}</span><progress max={exporting.total} value={exporting.done}></progress><button class="chip" onclick={() => cancel.cancel = true}>{t('取消', 'Cancel')}</button></div>
   {:else}
    <button class="btn primary block" onclick={exportMp4} disabled={!show.slides.length}>⇩ {t('輸出 MP4', 'Export MP4')}</button>
   {/if}
  </section>
 </aside>
</div>

{#if full}
 <div class="show-full" class:idle bind:this={fullEl} role="dialog" aria-modal="true" aria-label={t('全螢幕播放', 'Full-screen playback')} tabindex="-1" onpointermove={wake} onpointerdown={wake} data-testid="show-full">
  <canvas bind:this={fullCanvas}></canvas>
  <div class="show-full-bar">
   <button class="icon-btn" onclick={() => step(-1)} aria-label={t('上一張', 'Previous')}><Icon name="left"/></button>
   <button class="icon-btn" onclick={() => playing ? stop() : play()} aria-label={playing ? t('暫停', 'Pause') : t('播放', 'Play')}>{playing ? '❚❚' : '▶'}</button>
   <button class="icon-btn" onclick={() => step(1)} aria-label={t('下一張', 'Next')}><Icon name="right"/></button>
   <span class="time">{clock2(time)} / {clock2(tl.total)}</span>
   <input type="range" min="0" max={Math.max(.1, tl.total)} step=".01" value={time} oninput={e => seek(+e.currentTarget.value)} aria-label={t('時間', 'Time')}/>
   <button class="chip" class:on={loop} onclick={toggleLoop} aria-pressed={loop}>{t('循環播放', 'Loop')}</button>
   <button class="chip" onclick={() => store.theater = false}>{t('離開 (Esc)', 'Exit (Esc)')}</button>
  </div>
 </div>
{/if}
