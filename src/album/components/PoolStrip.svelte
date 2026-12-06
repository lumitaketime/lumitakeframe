<script lang="ts">
 // The album's spreads under the photo pool: drop photos from the board onto a spread to add
 // them (the spread is laid out again), or onto "New spread". Double-click opens the designer.
 import {onMount, tick} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {pageLabel, pageMap} from '../units.ts';
 import {dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {addPhotos, photoCount} from '../actions.ts';
 import {cardSideNames} from '../cards.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';

 let host: HTMLDivElement | undefined = $state();
 let row: HTMLDivElement | undefined = $state();
 let target = $state<string | null>(null);
 const design = $derived(store.design);
 const pages = $derived(design ? pageMap(design) : []);
 const sides = $derived(design?.kind === 'card' ? cardSideNames(design) : undefined);
 const height = 104;
 const widthOf = (kind: string) => {
  if (!design) return 140;
  const g = store.spreadSize(design, design.spreads.find(s => s.kind === kind) ?? design.spreads[0] ?? {kind: 'spread'} as never);
  return Math.round(height * g.w / g.h);
 };

 onMount(() => dropTarget({el: () => host, over, leave: () => target = null, drop}));
 function cardAt(x: number, y: number): string | null {
  const el = document.elementsFromPoint(x, y).find(e => (e as HTMLElement).dataset?.strip) as HTMLElement | undefined;
  return el?.dataset.strip ?? null;
 }
 function over(x: number, y: number, p: DragPayload) {
  target = p.photos.length && design ? cardAt(x, y) : null;
  // Scroll along when dragging near either end of the strip.
  const r = row?.getBoundingClientRect();
  if (r && row) {if (x < r.left + 60) row.scrollLeft -= 14; else if (x > r.right - 60) row.scrollLeft += 14;}
  return true;
 }
 async function drop(x: number, y: number, p: DragPayload) {
  const id = cardAt(x, y), d = design;
  target = null;
  if (!id || !d || !p.photos.length) return;
  if (id === 'new') {
   store.edit(() => {
    const s = store.addSpread(d.spreads.length, d.kind === 'card' ? d.spreads[0]?.kind ?? 'spread' : 'spread');
    addPhotos(s, p.photos);
    store.spreadIndex = d.spreads.length - 1;
   });
   await tick();
   row?.scrollTo({left: row.scrollWidth, behavior: 'smooth'});
  } else {
   const i = d.spreads.findIndex(s => s.id === id), s = i >= 0 ? d.spreads[i] : d.cover?.id === id ? d.cover : undefined;
   if (!s) return;
   store.edit(() => addPhotos(s, p.photos));
   store.spreadIndex = i;
  }
  store.notify(t(`已放入 ${p.photos.length} 張照片`, `Placed ${p.photos.length} photo(s)`));
 }
 function open(index: number) { store.spreadIndex = index; store.pool = false; store.view = 'designer'; store.selection = null; }
</script>

<div class="pool-strip" bind:this={host} class:drop-on={!!target}>
 {#if design}
  <div class="strip-head">
   <strong>{design.name}</strong>
   <span class="hint">{t('把照片拖到跨頁上即可放入；雙擊跨頁進入設計', 'Drag photos onto a spread to place them; double-click a spread to design it')}</span>
  </div>
  <div class="strip-row" bind:this={row}>
   {#if design.cover}
    <button class="strip-card" class:on={store.spreadIndex === -1} class:target={target === design.cover.id} data-strip={design.cover.id} onclick={() => store.spreadIndex = -1} ondblclick={() => open(-1)}>
     <SpreadCanvas spec={design.spec} spread={design.cover} width={widthOf('cover')}/>
     <small>{t('封面', 'Cover')}</small>
    </button>
   {/if}
   {#each design.spreads as s, i (s.id)}
    <button class="strip-card" class:on={store.spreadIndex === i} class:target={target === s.id} data-strip={s.id} onclick={() => store.spreadIndex = i} ondblclick={() => open(i)}>
     <SpreadCanvas spec={design.spec} spread={s} width={widthOf(s.kind)}/>
     <small>{sides ? pageLabel(pages[i], sides, ui.lang) : pageLabel(pages[i])}{#if photoCount(s)}{` · ${photoCount(s)} `}{t('張', 'photos')}{/if}</small>
    </button>
   {/each}
   <button class="strip-card new" class:target={target === 'new'} data-strip="new" style:width="{widthOf('spread')}px" onclick={() => store.edit(() => {store.addSpread(design.spreads.length); store.spreadIndex = design.spreads.length - 1;})}>
    <span>＋</span><small>{t('新跨頁', 'New spread')}</small>
   </button>
  </div>
 {:else}
  <p class="hint strip-empty">{t('在左側新增或選擇一本相簿，就能把照片從圖池拖進跨頁。', 'Create or choose an album on the left to drag photos from the pool into its spreads.')}</p>
 {/if}
</div>
