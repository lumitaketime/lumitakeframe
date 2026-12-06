<script lang="ts">
 import {onMount} from 'svelte';
 import {store} from './store.svelte.ts';
 import {t, loadPrefs} from './i18n.svelte.ts';
 import {drag} from './drag.svelte.ts';
 import {tagKey} from './tags.ts';
 import {initPresenter} from './presenter.svelte.ts';
 import Home from './components/Home.svelte';
 import Workspace from './components/Workspace.svelte';

 let ready = $state(false);
 onMount(() => {
  loadPrefs();
  void store.loadUser().finally(() => ready = true);
  const stopPresenter = initPresenter();
  const key = (e: KeyboardEvent) => {
   if (!store.project) return;
   const el = e.target as HTMLElement;
   const typing = !!el?.closest?.('input, textarea, select, [contenteditable="true"]');
   const mod = e.metaKey || e.ctrlKey;
   if (mod && !typing && e.key.toLowerCase() === 'z') {e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return;}
   if (mod && !typing && e.key.toLowerCase() === 'y') {e.preventDefault(); store.redo(); return;}
   if (mod && e.key.toLowerCase() === 's') {e.preventDefault(); void store.flush(); return;}
   if (typing || store.browser.open || store.modal) return;
   if (e.key === 'Tab' && store.design?.spreads.length) {e.preventDefault(); store.theater = !store.theater; return;}
   if (store.theater) return;
   if (store.photoSel.length && !store.wall && tagKey(e, store.photoSel)) e.preventDefault();
  };
  // Save before the page goes away (closing the tab, switching apps on iPad).
  const hide = () => {if (document.visibilityState === 'hidden') void store.flush();};
  addEventListener('keydown', key);
  document.addEventListener('visibilitychange', hide);
  addEventListener('pagehide', hide);
  return () => {stopPresenter(); removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hide); removeEventListener('pagehide', hide);};
 });
</script>

{#if !ready}
 <div class="boot"><span class="spinner"></span></div>
{:else if store.project}
 {#key store.project.id}<Workspace/>{/key}
{:else}
 <Home/>
{/if}

{#if store.message}
 <div class="toast" role="status">
  <span>{store.message.text}</span>
  {#if store.message.undo && store.canUndo}<button class="chip" onclick={() => {store.undo(); store.message = null;}}>{t('復原', 'Undo')}</button>{/if}
  <button class="icon-btn" onclick={() => store.message = null} aria-label={t('關閉', 'Close')}>✕</button>
 </div>
{/if}

{#if drag.active}
 <div class="drag-ghost" style:left="{drag.x}px" style:top="{drag.y}px" aria-hidden="true">
  {#if drag.thumb}<img src={drag.thumb} alt=""/>{:else if drag.label}<span>{drag.label}</span>{/if}
  {#if drag.count > 1}<b>{drag.count}</b>{/if}
 </div>
{/if}
