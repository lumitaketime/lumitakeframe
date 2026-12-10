<script lang="ts">
 import {onMount} from 'svelte';
 import {store} from './store.svelte.ts';
 import {t, ui, loadPrefs, setWorkspace} from './i18n.svelte.ts';
 import {desktop, inApp} from './desktop.ts';
 import {catchErrors} from './diagnostics.ts';
 import {drag} from './drag.svelte.ts';
 import {tagKey} from './tags.ts';
 import {initPresenter} from './presenter.svelte.ts';
 import {aboutSheet, homeRequest} from './home.svelte.ts';
 import {overall} from './jobs.svelte.ts';
 import Home from './components/Home.svelte';
 import Icon from './components/Icon.svelte';

 let ready = $state(false);
 // The editor loads on its own, after the home screen shows; idle time fetches it early so
 // opening a project rarely waits.
 let workspace: Promise<typeof import('./components/Workspace.svelte')> | undefined;
 const loadWorkspace = () => workspace ??= import('./components/Workspace.svelte');
 // About loads only when it is opened.
 const loadAbout = () => import('./components/About.svelte');
 onMount(() => {
  loadPrefs();
  void store.loadUser().finally(() => ready = true);
  const early = () => void loadWorkspace().catch(() => {workspace = undefined;});
  if ('requestIdleCallback' in window) requestIdleCallback(early, {timeout: 3000}); else setTimeout(early, 1200);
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
   // Tab: theater mode for a design, full-screen playback for a slideshow.
   if (e.key === 'Tab' && (store.design?.spreads.length || store.show?.slides.length)) {e.preventDefault(); store.theater = !store.theater; return;}
   if (store.theater) return;
   if (store.photoSel.length && !store.wall && tagKey(e, store.photoSel)) e.preventDefault();
  };
  // Save before the page goes away (closing the tab, switching apps on iPad).
  const hide = () => {if (document.visibilityState === 'hidden') void store.flush();};
  // In a browser, closing the tab with edits not yet stored asks first (the Mac app saves on close).
  const leave = (e: BeforeUnloadEvent) => {if (store.project && (store.dirty || store.saveError) && !inApp()) {void store.flush(); e.preventDefault();}};
  // Errors nothing else caught are kept in Help › Diagnostics, with a short notice.
  const stopErrors = catchErrors(() => store.notify(t('發生未預期的錯誤，已記錄在「說明 › 診斷資訊」。作品會繼續自動儲存。', 'Something went wrong; it was noted in Help › Diagnostics. Your work keeps saving.')));
  addEventListener('keydown', key);
  document.addEventListener('visibilitychange', hide);
  addEventListener('pagehide', hide);
  addEventListener('beforeunload', leave);
  const stopMenu = desktop ? menu(desktop) : undefined;
  return () => {stopPresenter(); stopMenu?.(); stopErrors(); removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hide); removeEventListener('pagehide', hide); removeEventListener('beforeunload', leave);};
 });
 // Automatic appearance: dark while a project is open, the system's choice on the home screen.
 $effect(() => {setWorkspace(!!store.project);});
 // The Mac app's menu follows the app's language.
 $effect(() => {desktop?.setLang(ui.lang);});
 $effect(() => {desktop?.setTheme?.(ui.theme);});
 // Exports running in the background: their share done on the Dock icon and in the window title.
 const exported = $derived(overall() < 0 ? -1 : Math.floor(overall() * 100));
 const title = typeof document === 'undefined' ? '' : document.title;
 $effect(() => {
  desktop?.setProgress?.(exported < 0 ? -1 : exported / 100);
  document.title = exported < 0 ? title : `${exported}% · ${title}`;
 });

 /** Commands from the Mac app's menu. A shortcut the page already handled never reaches the menu,
  *  but a recent one is ignored in case it does. */
 function menu(d: NonNullable<typeof desktop>): () => void {
  let handled = 0;
  const seen = (e: KeyboardEvent) => {if (e.defaultPrevented && (e.metaKey || e.ctrlKey)) handled = performance.now();};
  addEventListener('keydown', seen);
  const off = d.onMenu(cmd => {
   if (cmd === 'flush') {void store.flush().finally(() => d.flushed()); return;}
   if (cmd === 'save') {void store.flush(); return;}
   if (cmd === 'newProject') {homeRequest.action = 'new'; if (store.project) void store.close(); return;}
   if (cmd === 'about') {aboutSheet.open = true; return;}
   if (performance.now() - handled < 400) return;
   const el = document.activeElement as HTMLElement | null;
   const typing = !!el?.closest?.('input, textarea, [contenteditable="true"]');
   if (typing) {document.execCommand(cmd); return;}
   if (cmd === 'undo' && store.project) store.undo();
   else if (cmd === 'redo' && store.project) store.redo();
   else if (cmd === 'selectAll') (el ?? document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'a', code: 'KeyA', metaKey: true, bubbles: true, cancelable: true}));
  });
  return () => {off(); removeEventListener('keydown', seen);};
 }
</script>

{#if !ready}
 <div class="boot"><span class="spinner"></span></div>
{:else if store.project}
 {#await loadWorkspace()}<div class="boot"><span class="spinner"></span></div>{:then {default: Workspace}}{#key store.project.id}<Workspace/>{/key}{/await}
{:else}
 <Home/>
{/if}

{#if aboutSheet.open}
 {#await loadAbout() then {default: About}}<About onclose={() => aboutSheet.open = false}/>{/await}
{/if}

{#if store.message}
 <div class="toast" role="status">
  <span>{store.message.text}</span>
  {#if store.message.undo && store.canUndo}<button class="chip" onclick={() => {store.undo(); store.message = null;}}>{t('復原', 'Undo')}</button>{/if}
  <button class="icon-btn" onclick={() => store.message = null} aria-label={t('關閉', 'Close')}><Icon name="close" size={16}/></button>
 </div>
{/if}

{#if drag.active}
 <!-- Beside the pointer, not under it, so the spot being aimed at stays in sight; above it near the bottom of the window. -->
 <div class="drag-ghost" class:up={drag.y > innerHeight - 110} style:left="{drag.x}px" style:top="{drag.y}px" aria-hidden="true">
  {#if drag.thumb}<img src={drag.thumb} alt=""/>{:else if drag.label}<span>{drag.label}</span>{/if}
  {#if drag.count > 1}<b>{drag.count}</b>{/if}
 </div>
{/if}
