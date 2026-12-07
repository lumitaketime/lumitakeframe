<script lang="ts">
 // The album's photos in story order, grouped into spreads. Click between two photos to cut a new
 // spread there, click a cut to join the spreads again, drop photos anywhere on the line to place
 // them, drag a spread by its name to move it in the book. Every spread that changes is laid out
 // again on the spot.
 import {onMount} from 'svelte';
 import type {Block} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {thumbUrls} from '../cache.svelte.ts';
 import {armDrag, dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {spreadPhotos} from '../autodesign.ts';
 import {leaves} from '../layout.ts';
 import {joinSpreads, placePhotos, reorderSpreads, splitSpread} from '../timeline.ts';
 import {layoutContext as ctx, newSpreadKind} from '../actions.ts';
 import Icon from './Icon.svelte';

 let {onauto}: {onauto?: () => void} = $props();
 const KEY = 'album-timeline';
 let open = $state((() => {try {return localStorage.getItem(KEY) !== 'closed';} catch {return true;}})());
 $effect(() => {try {localStorage.setItem(KEY, open ? 'open' : 'closed');} catch {/* optional */}});

 const design = $derived(store.design!);
 /** Instagram posts are cut into slides rather than spreads. */
 const post = $derived(design.kind === 'social');
 const groups = $derived(design.spreads.map(s => spreadPhotos(s)));
 const total = $derived(groups.reduce((n, g) => n + g.length, 0));
 let strip: HTMLDivElement | undefined = $state();
 let marker = $state<{i: number; at: number} | null>(null);

 const width = (id: string) => Math.round(Math.max(30, Math.min(100, 56 * (store.aspectOf(id) || 1.5))));

 function where(i: number, photo: string): {block: string; leaf: string} | undefined {
  for (const it of design.spreads[i]?.items ?? []) if (it.t === 'block') {
   const l = leaves((it as Block).root).find(x => x.photo === photo);
   if (l) return {block: it.id, leaf: l.id};
  }
  return undefined;
 }
 function go(i: number, photo?: string) {
  store.pool = false;
  store.view = 'designer';
  store.spreadIndex = i;
  const w = photo ? where(i, photo) : undefined;
  store.selection = w ? {t: 'leaf', ...w} : null;
 }
 function cut(i: number, at: number) {
  store.morphSeq++;
  store.edit(() => {splitSpread(design, i, at, ctx()); store.spreadIndex = i; store.selection = null;});
  store.notify(post ? t('已切成兩張，兩張都重新排版了。', 'Cut into two slides; both were laid out again.') : t('已切成兩個跨頁，兩邊都重新排版了。', 'Cut into two spreads; both were laid out again.'), true);
 }
 function join(i: number) {
  store.morphSeq++;
  store.edit(() => {joinSpreads(design, i, ctx()); store.spreadIndex = i; store.selection = null;});
  store.notify(post ? t('已合併成一張。', 'Joined into one slide.') : t('已合併成一個跨頁。', 'Joined into one spread.'), true);
 }
 function addSpread() {
  store.edit(() => {store.addSpread(design.spreads.length, newSpreadKind()); store.spreadIndex = design.spreads.length - 1; store.selection = null;});
  store.pool = false; store.view = 'designer';
 }
 function down(e: PointerEvent, i: number, id: string) {
  armDrag(e, () => ({photos: [id], from: i === store.spreadIndex ? (() => {const w = where(i, id); return w ? {spread: design.spreads[i].id, ...w} : undefined;})() : undefined, origin: 'timeline'}),
   {thumb: thumbUrls[id], label: store.photo(id)?.name}, {touchAxis: 'vertical'});
 }

 // Dropping on the line: the spread under the pointer, before the first photo whose middle is right
 // of it. Between two spreads, the nearer one: the end of the one before or the start of the next.
 function locate(x: number): {i: number; at: number} | null {
  if (!strip) return null;
  const els = [...strip.querySelectorAll<HTMLElement>('[data-group]')];
  if (!els.length) return null;
  for (const [n, el] of els.entries()) {
   const r = el.getBoundingClientRect();
   if (x > r.right + 6) {
    const next = els[n + 1]?.getBoundingClientRect();
    if (next && x < next.left - 6) {
     const i = Number(el.dataset.group);
     return x - r.right < next.left - x ? {i, at: groups[i]?.length ?? 0} : {i: i + 1, at: 0};
    }
    continue;
   }
   if (x < r.left - 6) return n === 0 ? {i: Number(el.dataset.group), at: 0} : null;
   const thumbs = [...el.querySelectorAll<HTMLElement>('[data-thumb]')];
   const at = thumbs.filter(th => {const b = th.getBoundingClientRect(); return b.left + b.width / 2 < x;}).length;
   return {i: Number(el.dataset.group), at};
  }
  const i = Number(els[els.length - 1].dataset.group);
  return {i, at: groups[i]?.length ?? 0};
 }
 function over(x: number, _y: number, p: DragPayload) {
  if (p.asset || !p.photos.length) return false;
  marker = locate(x);
  // Near the edges the line scrolls by itself.
  if (strip) {const r = strip.getBoundingClientRect(); if (x < r.left + 40) strip.scrollLeft -= 14; else if (x > r.right - 40) strip.scrollLeft += 14;}
  return !!marker;
 }
 function drop(x: number, _y: number, p: DragPayload) {
  const m = locate(x);
  marker = null;
  if (!m || p.asset || !p.photos.length) return;
  store.morphSeq++;
  store.edit(() => {placePhotos(design, m.i, m.at, p.photos, ctx()); store.spreadIndex = m.i; store.selection = null;});
  store.pool = false; store.view = 'designer';
 }
 onMount(() => dropTarget({el: () => (open ? strip : undefined), over, leave: () => {marker = null;}, drop}));

 // Moving whole spreads: drag one by its name (or its frame) and drop it between two others.
 let shifting = $state<{i: number; at: number; x: number; y: number} | null>(null);
 let dragged = false;
 /** Where a spread dropped at x goes: before the first spread whose middle is right of x. */
 function slotAt(x: number): number {
  const els = [...(strip?.querySelectorAll<HTMLElement>('[data-group]') ?? [])];
  for (const el of els) {const r = el.getBoundingClientRect(); if (x < r.left + r.width / 2) return Number(el.dataset.group);}
  return design.spreads.length;
 }
 function groupDown(e: PointerEvent, i: number) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('.tl-thumb, .tl-gap')) return;
  const sx = e.clientX, sy = e.clientY, id = e.pointerId, touch = e.pointerType === 'touch';
  let started = false;
  const timer = touch ? setTimeout(() => {started = true; shifting = {i, at: i, x: sx, y: sy};}, 380) : undefined;
  const move = (ev: PointerEvent) => {
   if (ev.pointerId !== id) return;
   if (!started) {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    // On touch a sideways swipe scrolls the line; a long press picks the spread up.
    if (touch) {if (Math.hypot(dx, dy) > 10) stop(); return;}
    if (Math.hypot(dx, dy) < 6) return;
    started = true;
   }
   ev.preventDefault();
   shifting = {i, at: slotAt(ev.clientX), x: ev.clientX, y: ev.clientY};
   if (strip) {const r = strip.getBoundingClientRect(); if (ev.clientX < r.left + 40) strip.scrollLeft -= 14; else if (ev.clientX > r.right - 40) strip.scrollLeft += 14;}
  };
  const up = (ev: PointerEvent) => {
   if (ev.pointerId !== id) return;
   const sh = shifting;
   stop();
   if (!started || !sh) return;
   dragged = true; setTimeout(() => {dragged = false;}, 0);
   moveGroup(sh.i, sh.at);
  };
  const cancel = (ev: PointerEvent) => {if (ev.pointerId === id) stop();};
  // Once a spread is picked up by touch, the line stops scrolling under the finger.
  const hold = (ev: TouchEvent) => {if (started) ev.preventDefault();};
  function stop() {
   clearTimeout(timer); shifting = null;
   window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel);
   window.removeEventListener('touchmove', hold);
  }
  window.addEventListener('pointermove', move, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel);
  window.addEventListener('touchmove', hold, {passive: false});
 }
 function moveGroup(i: number, at: number) {
  const id = design.spreads[i]?.id;
  if (!id) return;
  let to: number | undefined;
  store.edit(() => {to = reorderSpreads(design, [id], at, ctx()); if (to !== undefined) {store.spreadIndex = to; store.selection = null;}});
  if (to !== undefined) store.notify(post ? t(`已移到第 ${to + 1} 張。`, `Moved to slide ${to + 1}.`) : t(`已移到第 ${to + 1} 個跨頁。`, `Moved to spread ${to + 1}.`), true);
 }

 // Keep the spread being edited in view.
 $effect(() => {
  const i = store.spreadIndex;
  if (!open || !strip) return;
  strip.querySelector<HTMLElement>(`[data-group="${i}"]`)?.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
 });
 const label = (i: number) => post ? `${t('第 ', 'Slide ')}${i + 1}${t(' 張', '')}` : design.spreads[i].kind === 'single' ? t('單頁', 'Page') : `${t('跨頁', 'Spread')} ${i + 1}`;
</script>

<section class="timeline" class:closed={!open} aria-label={t('時間軸', 'Timeline')}>
 <div class="tl-head">
  <button class="tl-toggle" onclick={() => open = !open} aria-expanded={open}><Icon name={open ? 'down' : 'up'} size={14}/>{t('時間軸', 'Timeline')}</button>
  <span class="tl-stats">{design.spreads.length} {post ? t('張貼文', 'slides') : t('個跨頁', 'spreads')} · {total} {t('張照片', 'photos')}</span>
  {#if open}<span class="tl-hint">{post ? t('在兩張照片之間點一下可切出新的一張；點橘色切點合併；照片可直接拖進來。', 'Click between two photos to cut a new slide, click an orange cut to join, drag photos in.') : t('在兩張照片之間點一下可切出新跨頁；點橘色切點合併；照片可直接拖進來。', 'Click between two photos to cut a new spread, click an orange cut to join, drag photos in.')}</span>{/if}
  <span class="tabs-fill"></span>
  {#if onauto}<button class="chip ghost" onclick={onauto}><Icon name="wand" size={15}/>{t('自動排版整本', 'Auto design')}</button>{/if}
  <button class="chip ghost" onclick={addSpread}><Icon name="plus" size={15}/>{post ? t('空白一張', 'Blank slide') : t('空白跨頁', 'Blank spread')}</button>
 </div>
 {#if open}
  <div class="tl-strip" bind:this={strip}>
   {#if design.cover}
    <button class="tl-cover" class:on={store.spreadIndex === -1} onclick={() => go(-1)}>{t('封面', 'Cover')}</button>
   {/if}
   {#each design.spreads as s, i (s.id)}
    {#if i > 0}
     <button class="tl-cut" class:slot={shifting && shifting.at === i && shifting.i !== i && shifting.i !== i - 1} onclick={() => join(i - 1)} aria-label={post ? t(`合併第 ${i} 和 ${i + 1} 張`, `Join slides ${i} and ${i + 1}`) : t(`合併跨頁 ${i} 和 ${i + 1}`, `Join spreads ${i} and ${i + 1}`)} title={post ? t('點一下合併這兩張', 'Click to join these slides') : t('點一下合併這兩個跨頁', 'Click to join these spreads')}><span></span></button>
    {/if}
    <div class="tl-group" class:on={i === store.spreadIndex} class:lifted={shifting?.i === i} class:slot-before={i === 0 && shifting?.at === 0 && shifting.i !== 0}
     class:slot-after={i === design.spreads.length - 1 && shifting?.at === design.spreads.length && shifting.i !== i} data-group={i} role="group" onpointerdown={e => groupDown(e, i)}>
     <button class="tl-label" onclick={() => {if (!dragged) go(i);}} title={post ? t('點一下開啟；拖曳可以移動這一張', 'Click to open; drag to move this slide') : t('點一下開啟；拖曳可以把整個跨頁移到別的位置', 'Click to open; drag to move the whole spread')}>{label(i)}{#if s.notes.some(n => !n.done)}<i class="tl-note" aria-label={t('有修改備註', 'Has notes')}></i>{/if}</button>
     <div class="tl-photos">
      {#each groups[i] as id, j (id + j)}
       {#if j > 0}
        {#if marker && marker.i === i && marker.at === j}<span class="tl-marker"></span>{/if}
        <button class="tl-gap" onclick={() => cut(i, j)} aria-label={post ? t('在這裡切出新的一張', 'Cut a new slide here') : t('在這裡切出新跨頁', 'Cut a new spread here')} title={post ? t('在這裡切出新的一張', 'Cut a new slide here') : t('在這裡切出新跨頁', 'Cut a new spread here')}><span>+</span></button>
       {:else if marker && marker.i === i && marker.at === 0}<span class="tl-marker"></span>{/if}
       <button class="tl-thumb" data-thumb style:width="{width(id)}px" onclick={() => go(i, id)} onpointerdown={e => down(e, i, id)} title={store.photo(id)?.name}>
        {#if thumbUrls[id]}<img src={thumbUrls[id]} alt={store.photo(id)?.name ?? ''} draggable="false"/>{/if}
       </button>
      {:else}
       {#if post && s.slide?.pair === 'end' && groups[i - 1]?.length}
        <!-- The second half of a two-slide layout whose photos all belong to the first. -->
        <button class="tl-empty tl-continued" onclick={() => {if (!dragged) go(i);}}>{t('接續上一張', 'Continues')}</button>
       {:else}
        <button class="tl-empty" onclick={() => {if (!dragged) go(i);}}>{t('拖照片進來', 'Drop photos')}</button>
       {/if}
      {/each}
      {#if marker && marker.i === i && marker.at === groups[i].length && groups[i].length}<span class="tl-marker"></span>{/if}
     </div>
    </div>
   {/each}
   {#if shifting}<div class="tl-ghost" style:left="{shifting.x}px" style:top="{shifting.y}px">{label(shifting.i)} · {groups[shifting.i]?.length ?? 0} {t('張', 'photos')}</div>{/if}
   <button class="tl-add" onclick={addSpread} aria-label={post ? t('新增空白的一張', 'Add a blank slide') : t('新增空白跨頁', 'Add a blank spread')}><Icon name="plus" size={18}/></button>
  </div>
 {/if}
</section>
