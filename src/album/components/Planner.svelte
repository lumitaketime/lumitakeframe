<script lang="ts">
 import {onMount} from 'svelte';
 import type {Spread} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {geometry, pageMap, pageLabel} from '../units.ts';
 import {dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {addPhotos, photoCount, shuffleLayout, shuffleSpread, newSpreadKind} from '../actions.ts';
 import {cardSideNames} from '../cards.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import Icon from './Icon.svelte';

 let {onpicker}: {onpicker: (index: number) => void} = $props();
 let host: HTMLDivElement | undefined = $state();
 let width = $state(900);
 let perRow = $state(3);
 let target = $state<string | null>(null);
 let moving = $state<{ids: string[]; at: number} | null>(null);
 const design = $derived(store.design!);
 const pages = $derived(pageMap(design));
 const cardW = $derived(Math.max(140, (width - 32 - (perRow - 1) * 22) / perRow));
 /** A card's height before it is first drawn: its label, picture and tools. Cards off screen skip
  *  painting (content-visibility), which keeps scrolling smooth with many large pictures. */
 const cardH = $derived.by(() => {const g = geometry(design.spec, design.spreads[0]?.kind ?? 'spread'); return Math.round(cardW * g.h / g.w + 60);});
 const sides = $derived(design.kind === 'card' ? cardSideNames(design) : undefined);

 onMount(() => {
  try {perRow = Number(localStorage.getItem('album-planner-zoom')) || 3;} catch {/* optional */}
  const ro = new ResizeObserver(([e]) => width = e.contentRect.width);
  ro.observe(host!);
  const off = dropTarget({el: () => host, over, leave: () => target = null, drop});
  return () => {ro.disconnect(); off();};
 });
 $effect(() => {try {localStorage.setItem('album-planner-zoom', String(perRow));} catch {/* optional */}});

 function cardAt(x: number, y: number): string | null {
  const el = document.elementsFromPoint(x, y).find(e => (e as HTMLElement).dataset?.spread) as HTMLElement | undefined;
  return el?.dataset.spread ?? null;
 }
 function over(x: number, y: number, p: DragPayload) { target = p.photos.length ? cardAt(x, y) : null; return true; }
 function drop(x: number, y: number, p: DragPayload) {
  const id = cardAt(x, y); target = null;
  if (!id || !p.photos.length) return;
  const s = design.spreads.find(sp => sp.id === id) ?? (design.cover?.id === id ? design.cover : undefined);
  if (!s) return;
  store.edit(() => addPhotos(s, p.photos));
 }
 function select(e: MouseEvent, s: Spread, index: number) {
  if (e.shiftKey && store.picked.length) {
   const ids = design.spreads.map(x => x.id), last = ids.indexOf(store.picked[store.picked.length - 1]);
   const [a, b] = [Math.min(last, index), Math.max(last, index)];
   store.picked = [...new Set([...store.picked, ...ids.slice(a, b + 1)])];
  } else if (e.metaKey || e.ctrlKey) store.picked = store.picked.includes(s.id) ? store.picked.filter(x => x !== s.id) : [...store.picked, s.id];
  else store.picked = [s.id];
  store.spreadIndex = index;
 }
 function open(index: number) { store.spreadIndex = index; store.view = 'designer'; store.selection = null; }
 function remove(ids: string[]) {
  if (!ids.length) return;
  store.edit(() => {design.spreads = design.spreads.filter(s => !ids.includes(s.id));});
  store.picked = [];
  store.notify(t(`已刪除 ${ids.length} 個跨頁`, `Deleted ${ids.length} spread(s)`), true);
 }
 function add(at: number) { store.edit(() => store.addSpread(at, newSpreadKind())); }

 // Reordering: drag a spread by its picture (with a mouse) or by the handle. Picked spreads move together.
 let dragged = false;
 function startMove(e: PointerEvent, s: Spread, armed = false) {
  if (e.button !== 0 || (armed && e.pointerType === 'touch')) return;
  if (!armed) {e.preventDefault(); e.stopPropagation();}
  const ids = store.picked.includes(s.id) ? design.spreads.filter(x => store.picked.includes(x.id)).map(x => x.id) : [s.id];
  const from = design.spreads.findIndex(x => x.id === s.id), sx = e.clientX, sy = e.clientY;
  let started = !armed;
  if (started) moving = {ids, at: from};
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
   if (!started) {
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    started = true; moving = {ids, at: from};
   }
   // Near the top and bottom the grid scrolls by itself.
   if (host) {const r = host.getBoundingClientRect(); if (ev.clientY < r.top + 40) host.scrollTop -= 14; else if (ev.clientY > r.bottom - 40) host.scrollTop += 14;}
   const cards = [...host!.querySelectorAll<HTMLElement>('[data-index]')];
   let at = cards.length;
   for (const c of cards) {
    const r = c.getBoundingClientRect();
    if (ev.clientY < r.bottom && (ev.clientY < r.top || ev.clientX < r.left + r.width / 2)) {at = Number(c.dataset.index); break;}
   }
   if (moving) moving.at = at;
  };
  const up = () => {
   el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
   const m = moving; moving = null;
   if (!m || !started) return;
   if (armed) {dragged = true; setTimeout(() => {dragged = false;}, 0);}
   const moved = design.spreads.filter(x => m.ids.includes(x.id));
   const before = design.spreads.slice(0, m.at).filter(x => !m.ids.includes(x.id)).length;
   const rest = design.spreads.filter(x => !m.ids.includes(x.id));
   const next = [...rest.slice(0, before), ...moved, ...rest.slice(before)];
   if (next.some((x, i) => x !== design.spreads[i])) {
    const current = store.spread;
    store.edit(() => {design.spreads = next;});
    // The spread being edited stays the one being edited.
    const i = current ? design.spreads.indexOf(current) : -1;
    if (i >= 0) store.spreadIndex = i;
   }
  };
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
 }
 const label = (i: number) => design.kind === 'social' ? `${t('第 ', 'Slide ')}${i + 1}${t(' 張', '')}` : design.kind === 'card' ? pageLabel(pages[i], sides, ui.lang) : pageLabel(pages[i]);
</script>

<div class="planner">
 <div class="planner-bar">
  <span class="muted">{#if design.kind === 'social'}{design.spreads.length} {t('張貼文', 'slides')}{:else}{design.spreads.length} {t('個跨頁', 'spreads')} · {store.pages(design)} {t('頁', 'pages')}{/if}</span>
  <label class="zoom">{t('每列', 'Per row')} <input type="range" min="1" max="4" step="1" bind:value={perRow}/> {perRow}</label>
  <button class="chip ghost" onclick={() => add(design.spreads.length)}><Icon name="plus" size={15}/>{design.kind === 'social' ? t('新增一張', 'Add slide') : t('新增跨頁', 'Add spread')}</button>
  {#if store.picked.length > 1}<button class="chip ghost danger" onclick={() => remove(store.picked)}><Icon name="trash" size={15}/>{t(`刪除 ${store.picked.length} 個`, `Delete ${store.picked.length}`)}</button>{/if}
  <span class="tabs-fill"></span>
  {#if design.spreads.length}<button class="chip primary" onclick={() => open(Math.max(design.cover ? -1 : 0, Math.min(store.spreadIndex, design.spreads.length - 1)))}><Icon name="back" size={15}/>{t('回到排版', 'Back to the spread')}</button>{/if}
 </div>
 <div class="planner-grid" bind:this={host} style:--card="{cardW}px" style:--card-h="{cardH}px">
  {#if design.cover}
   {@const c = design.cover}
   <div class="spread-card cover" class:current={store.spreadIndex === -1} data-spread={c.id}>
    <div class="card-head"><span>{t('封面', 'Cover')}</span></div>
    <button class="card-canvas" ondblclick={() => open(-1)} onclick={() => {store.spreadIndex = -1; store.picked = [];}}>
     <SpreadCanvas spec={design.spec} spread={c} width={cardW} names={store.showNames}/>
    </button>
   </div>
  {/if}
  {#each design.spreads as s, i (s.id)}
   {#if moving && moving.at === i}<div class="insert-marker"></div>{/if}
   <div class="spread-card" class:picked={store.picked.includes(s.id)} class:current={store.spreadIndex === i} class:target={target === s.id} class:single={s.kind === 'single'} class:single-right={s.kind === 'single' && s.side === 'right'} data-spread={s.id} data-index={i}>
    <div class="card-head"><span>{label(i)}</span><small>{photoCount(s)} {t('張', 'photos')}{s.notes.some(n => !n.done) ? ' · ✎' + s.notes.filter(n => !n.done).length : ''}</small></div>
    <button class="card-canvas" onclick={e => {if (!dragged) select(e, s, i);}} ondblclick={() => open(i)} onpointerdown={e => startMove(e, s, true)} title={t('點選；拖曳換位置；雙擊開啟', 'Click to pick, drag to move, double-click to open')} aria-label={t('開啟跨頁', 'Open spread') + ' ' + label(i)}>
     <SpreadCanvas spec={design.spec} spread={s} width={s.kind === 'single' && design.kind === 'album' ? cardW / 2 : cardW} names={store.showNames}/>
    </button>
    <div class="card-tools">
     <button class="tool handle" title={t('拖曳重新排序', 'Drag to reorder')} onpointerdown={e => startMove(e, s)}>⠿</button>
     <button class="tool" title={t('照片洗牌', 'Shuffle photos')} onclick={() => store.edit(() => shuffleSpread(s))}>⇄</button>
     <button class="tool" title={t('版型洗牌', 'Shuffle layout')} onclick={() => store.edit(() => shuffleLayout(s))}>⟳</button>
     {#if design.kind !== 'social'}<button class="tool" title={t('版型挑選器', 'Layout picker')} onclick={() => onpicker(i)}>▦</button>{/if}
     <button class="tool" title={t('在後面插入跨頁', 'Insert spread after')} onclick={() => add(i + 1)}>＋</button>
     <button class="tool danger" title={t('刪除跨頁', 'Delete spread')} onclick={() => remove([s.id])}>✕</button>
    </div>
   </div>
  {/each}
  {#if moving && moving.at >= design.spreads.length}<div class="insert-marker"></div>{/if}
  {#if !design.spreads.length}
   <div class="empty-planner">
    <p>{t('還沒有跨頁。用「自動排版」從照片產生整本，或新增空白跨頁。', 'No spreads yet. Use Auto design to build the whole book from your photos, or add a blank spread.')}</p>
   </div>
  {/if}
 </div>
</div>
