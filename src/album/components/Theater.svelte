<script lang="ts">
 // Full-screen presentation of the current design, for reviewing with a client in person.
 import {onMount} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {geometry, pageLabel, pageMap} from '../units.ts';
 import {cardSideNames} from '../cards.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import PageTurn from './PageTurn.svelte';
 import {setTurnStyle, turn, TURN_STYLES, turnName, type TurnStyle} from '../turn.svelte.ts';

 const design = $derived(store.design);
 let w = $state(1200), h = $state(800);
 const spread = $derived(design ? (store.spreadIndex === -1 ? design.cover : design.spreads[Math.max(0, Math.min(store.spreadIndex, design.spreads.length - 1))]) : undefined);
 const label = $derived.by(() => {
  if (!design || store.spreadIndex === -1) return t('封面', 'Cover');
  const pages = pageMap(design)[store.spreadIndex] ?? [];
  if (design.kind === 'social') return `${t('第 ', 'Slide ')}${store.spreadIndex + 1}${t(' 張', '')}`;
  return design.kind === 'card' ? pageLabel(pages, cardSideNames(design), ui.lang) : `${t('第', 'Pages ')}${pageLabel(pages)}${t(' 頁', '')}`;
 });
 const width = $derived.by(() => {
  if (!design || !spread) return 800;
  const g = geometry(design.spec, spread.kind);
  return Math.floor(Math.min(w * .92, (h - 120) * g.w / g.h));
 });
 onMount(() => {
  const size = () => {w = innerWidth; h = innerHeight;};
  size(); addEventListener('resize', size);
  const key = (e: KeyboardEvent) => {
   if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {e.preventDefault(); go(1);}
   else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {e.preventDefault(); go(-1);}
   else if (e.key === 'Escape') {e.preventDefault(); store.theater = false;}
  };
  addEventListener('keydown', key);
  document.documentElement.requestFullscreen?.().catch(() => undefined);
  return () => {removeEventListener('resize', size); removeEventListener('keydown', key); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);};
 });
 function go(d: number) {
  if (!design) return;
  store.spreadIndex = Math.max(design.cover ? -1 : 0, Math.min(design.spreads.length - 1, store.spreadIndex + d));
 }
 let touchX = 0;
 /** Albums turn their pages; the cover comes first when there is one. */
 const album = $derived(design?.kind === 'album');
 const views = $derived(design ? (design.cover ? [design.cover, ...design.spreads] : design.spreads) : []);
 const offset = $derived(design?.cover ? 1 : 0);
</script>

<div class="theater" role="dialog" tabindex="-1" aria-modal="true" aria-label={t('劇院模式', 'Theater mode')}
 ontouchstart={e => {if (!album) touchX = e.touches[0].clientX;}} ontouchend={e => {if (album) return; const dx = e.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);}}>
 {#if design && album && views.length}
  <div class="theater-stage">
   <PageTurn spec={design.spec} views={views} index={store.spreadIndex + offset} interactive cls="theater-canvas"
    onturn={i => store.spreadIndex = i - offset}/>
  </div>
 {:else if design && spread}
  {#key spread.id}<SpreadCanvas spec={design.spec} spread={spread} width={width} quality="proxy" cls="theater-canvas"/>{/key}
 {/if}
 <div class="theater-bar">
  <button class="icon-btn" onclick={() => go(-1)} aria-label={t('上一個', 'Previous')}>‹</button>
  <span>{design?.name} · {label}</span>
  <button class="icon-btn" onclick={() => go(1)} aria-label={t('下一個', 'Next')}>›</button>
  {#if album}
   <select class="theater-turn" value={turn.style} onchange={e => {setTurnStyle(e.currentTarget.value as TurnStyle); e.currentTarget.blur();}} aria-label={t('換頁效果', 'Page change')} data-testid="turn-style">
    {#each TURN_STYLES as s (s)}<option value={s}>{turnName(s, ui.lang)}</option>{/each}
   </select>
  {/if}
  <button class="chip" onclick={() => store.theater = false}>{t('離開 (Esc)', 'Exit (Esc)')}</button>
 </div>
</div>
