<script lang="ts">
 // How the post will look in a phone feed: the account line, the slides one at a time with dots,
 // and the caption. Swipe, click the arrows or use ← →.
 import {onMount} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import Icon from './Icon.svelte';

 let {onclose}: {onclose: () => void} = $props();
 const design = $derived(store.design!);
 const s = $derived(design.social);
 let at = $state(Math.max(0, store.spreadIndex));
 let full = $state(false);
 const account = $derived(store.user.studio || store.project?.name || t('你的工作室', 'Your studio'));
 const width = 360;
 function go(d: number) { at = Math.max(0, Math.min(design.spreads.length - 1, at + d)); }
 onMount(() => {
  const key = (e: KeyboardEvent) => {
   if (e.key === 'ArrowRight') {e.preventDefault(); go(1);}
   else if (e.key === 'ArrowLeft') {e.preventDefault(); go(-1);}
   else if (e.key === 'Escape') {e.preventDefault(); onclose();}
  };
  addEventListener('keydown', key, true);
  return () => removeEventListener('keydown', key, true);
 });
 let startX = 0;
 const caption = $derived(s?.caption.trim() ?? '');
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="ig-preview" role="dialog" aria-modal="true" aria-label={t('IG 預覽', 'Post preview')}>
  <button class="icon-btn ig-close" onclick={onclose} aria-label={t('關閉', 'Close')}><Icon name="close"/></button>
  <div class="ig-phone">
   <header class="ig-head"><span class="ig-avatar">{account.slice(0, 1).toUpperCase()}</span><b>{account}</b><span class="ig-more"><Icon name="more" size={18}/></span></header>
   <div class="ig-frame" role="presentation" onpointerdown={e => {startX = e.clientX;}} onpointerup={e => {const dx = e.clientX - startX; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);}}>
    {#if design.spreads[at]}<SpreadCanvas spec={design.spec} spread={design.spreads[at]} items={design.spreads[at].items} width={width} quality="proxy" empty={false}/>{/if}
    <span class="ig-count">{at + 1}/{design.spreads.length}</span>
    {#if at > 0}<button class="ig-arrow left" onclick={() => go(-1)} aria-label={t('上一張', 'Previous')}><Icon name="left" size={16}/></button>{/if}
    {#if at < design.spreads.length - 1}<button class="ig-arrow right" onclick={() => go(1)} aria-label={t('下一張', 'Next')}><Icon name="right" size={16}/></button>{/if}
   </div>
   <div class="ig-actions"><Icon name="heart" size={22}/><Icon name="note" size={22}/><span class="ig-dots">{#each design.spreads as sp, i (sp.id)}<i class:on={i === at}></i>{/each}</span></div>
   <div class="ig-caption" class:full>
    {#if caption || s?.hashtags.length}
     <p><b>{account}</b> {caption}{#if s?.hashtags.length}{' '}<span class="ig-tags">{s.hashtags.join(' ')}</span>{/if}</p>
     {#if !full && caption.length > 90}<button class="ig-more-btn" onclick={() => full = true}>{t('更多', 'more')}</button>{/if}
    {:else}
     <p class="hint">{t('還沒有文案；在右側「整篇貼文」寫下或讓 Claude 產生。', 'No caption yet; write one under Whole post, or let Claude draft it.')}</p>
    {/if}
   </div>
  </div>
  <p class="hint ig-note">{t('示意畫面；實際顯示依 Instagram 而定。', 'An approximation; Instagram decides the final look.')}</p>
 </div>
</div>
