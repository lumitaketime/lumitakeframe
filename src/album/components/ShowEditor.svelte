<script lang="ts">
 // Slideshow editor: slides from photos, album spreads and wall art, timed to music beats,
 // with a live preview and MP4 export.
 import {onMount} from 'svelte';
 import type {Show, Slide} from '../model.ts';
 import {uid} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {assetUrls, images, thumbUrls} from '../cache.svelte.ts';
 import {dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {sortPhotos} from '../autodesign.ts';
 import {ASPECTS, canEncodeVideo, drawFrame, exportVideo, musicOf, prepareSlides, recordVideo, slideAt, timeline, type Sources} from '../show.ts';
 import {download} from '../export/exporter.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import {live} from '../presenter.svelte.ts';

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
 const sources: Sources = new Map();
 let prepared = $state(0);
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
  return () => {ro.disconnect(); off(); stop(); live.playback = undefined;};
 });
 // The client screen plays the same slideshow on this window's clock; the music stays here.
 const share = () => {live.playback = {show: show.id, playing, time, at: Date.now()};};
 $effect(() => {if (!playing) share();});
 // Prepare slide images for the preview whenever slides change.
 $effect(() => {
  void JSON.stringify(show.slides); void images.tick;
  for (const [id] of sources) if (!show.slides.some(s => s.id === id)) sources.delete(id);
  void prepareSlides(project, $state.snapshot(show) as Show, 1280, sources, () => prepared++);
 });
 $effect(() => {
  if (!canvas) return;
  void prepared; void JSON.stringify(show);
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(view.w * dpr); canvas.height = Math.round(view.h * dpr);
  paint();
 });
 function paint() {
  const ctx = canvas?.getContext('2d');
  if (!ctx || !canvas) return;
  ctx.setTransform(canvas.width / aspect.w, 0, 0, canvas.height / aspect.h, 0, 0);
  drawFrame(ctx, aspect.w, aspect.h, show, tl, Math.min(time, Math.max(0, tl.total - .001)), sources, store.user.studio, project.name);
 }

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
   if (time >= tl.total) {time = tl.total; stop(); return;}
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
  store.notify(store.photoSel.length ? t(`已加入選取的 ${list.length} 張照片`, `Added ${list.length} selected photos`) : t(`已加入 ${list.length} 張高星等或最愛照片`, `Added ${list.length} top-rated or favourite photos`));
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
  const {aspect: a, mode, pattern, speed, duration, match, transition, fade, kenburns, bg, ink} = $state.snapshot(show) as Show;
  store.user.showTemplates.push({id: uid(), name: templateName.trim() || t('我的幻燈片範本', 'My slideshow template'), show: {aspect: a, mode, pattern, speed, duration, match, transition, fade, kenburns, bg, ink}});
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
   store.notify(t('影片輸出失敗：', 'Video export failed: ') + (e instanceof Error ? e.message : String(e)));
  } finally {exporting = null;}
 }
 const clock2 = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
 const patterns = [['all', '每一拍', 'Every beat'], ['skip4', '跳過第 4 拍', 'Skip beat 4'], ['b13', '第 1、3 拍', 'Beats 1 & 3'], ['b24', '第 2、4 拍', 'Beats 2 & 4'], ['b12', '第 1、2 拍', 'Beats 1 & 2'], ['skip1', '跳過第 1 拍', 'Skip beat 1']] as const;
 const speeds = [[1, '很快', 'Very fast'], [.5, '快', 'Fast'], [.33, '中', 'Medium'], [.25, '慢', 'Slow']] as const;
 const designName = (id: string) => project.designs.find(d => d.id === id)?.name ?? '';
</script>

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
    {:else if slide.t === 'photo'}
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
   <label class="field">{t('畫面比例', 'Aspect')}<select bind:value={show.aspect} onchange={() => store.commit()}>{#each Object.keys(ASPECTS) as a (a)}<option value={a}>{a}{a === '9:16' ? t('（手機直式）', ' (phone)') : ''}</option>{/each}</select></label>
   <label class="field">{t('轉場', 'Transition')}<select bind:value={show.transition} onchange={() => store.commit()}><option value="fade">{t('交叉淡化', 'Crossfade')}</option><option value="black">{t('淡入黑場', 'Dip to black')}</option><option value="cut">{t('直接切換', 'Cut')}</option></select></label>
   {#if show.transition !== 'cut'}<label class="field">{t('轉場長度', 'Transition length')} <span>{show.fade.toFixed(1)}s</span><input type="range" min=".2" max="2" step=".1" bind:value={show.fade} onchange={() => store.commit()}/></label>{/if}
   <label class="toggle"><input type="checkbox" bind:checked={show.kenburns} onchange={() => store.commit()}/> {t('緩慢推移（Ken Burns）', 'Slow pan and zoom')}</label>
   <div class="color-row"><span>{t('背景', 'Background')}</span><input type="color" bind:value={show.bg} onchange={() => store.commit()}/><span>{t('文字', 'Text')}</span><input type="color" bind:value={show.ink} onchange={() => store.commit()}/></div>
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
   <p class="hint">{aspect.w} × {aspect.h} · 30 fps · {canEncodeVideo() ? 'MP4 (H.264)' : t('即時錄製（此瀏覽器不支援快速編碼）', 'real-time recording (fast encoding unavailable here)')}</p>
   {#if exporting}
    <div class="import-progress"><span>{exporting.stage === 'prepare' ? t('準備中', 'Preparing') : exporting.stage === 'audio' ? t('編碼音樂', 'Encoding audio') : `${Math.round(exporting.done / Math.max(1, exporting.total) * 100)}%`}</span><progress max={exporting.total} value={exporting.done}></progress><button class="chip" onclick={() => cancel.cancel = true}>{t('取消', 'Cancel')}</button></div>
   {:else}
    <button class="btn primary block" onclick={exportMp4} disabled={!show.slides.length}>⇩ {t('輸出 MP4', 'Export MP4')}</button>
   {/if}
  </section>
 </aside>
</div>
