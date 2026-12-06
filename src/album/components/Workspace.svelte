<script lang="ts">
 // Editing workspace: top bar, list of albums, cards, wall art and slideshows, the planner or
 // designer in the middle, the inspector on the right and the image well at the bottom.
 import {onMount} from 'svelte';
 import type {Wall} from '../model.ts';
 import {show as makeShow, uid} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t, ui, toggleLang, toggleTheme} from '../i18n.svelte.ts';
 import {loadProjectFonts} from '../assets.ts';
 import Planner from './Planner.svelte';
 import Designer from './Designer.svelte';
 import Inspector from './Inspector.svelte';
 import ImageWell from './ImageWell.svelte';
 import ImageBrowser from './ImageBrowser.svelte';
 import SpecDialog from './SpecDialog.svelte';
 import Wizard from './Wizard.svelte';
 import QuickPicker from './QuickPicker.svelte';
 import ExportDialog from './ExportDialog.svelte';
 import Theater from './Theater.svelte';
 import WallEditor from './WallEditor.svelte';
 import ShowEditor from './ShowEditor.svelte';
 import PresentPanel from './PresentPanel.svelte';
 import RenumberDialog from './RenumberDialog.svelte';
 import Pool from './Pool.svelte';
 import PoolStrip from './PoolStrip.svelte';
 import {display} from '../presenter.svelte.ts';

 let spec = $state<null | 'album' | 'card' | 'resize'>(null);
 let wizard = $state(false);
 let picker = $state<number | null>(null);
 let exporting = $state(false);
 let adding = $state(false);
 let renaming = $state<string | null>(null);
 let draft = $state('');
 let sidebar = $state(true);
 let inspector = $state(true);
 let focusNote = $state('');
 let presenting = $state(false);
 /** Item whose photos are being exported in order. */
 let renumbering = $state<string | null>(null);
 let designer: Designer | undefined = $state();
 const project = $derived(store.project!);
 const design = $derived(store.design);
 const wall = $derived(store.wall);
 const show = $derived(store.show);
 const current = $derived(design ?? wall ?? show);

 $effect(() => {store.modal = !!(spec || wizard || picker !== null || exporting || adding || renumbering);});
 onMount(() => {
  void loadProjectFonts();
  // Side panels become overlays on iPad-sized windows; follow rotation and window resizes.
  const narrow = matchMedia('(max-width: 1100px)'), tiny = matchMedia('(max-width: 860px)');
  const fit = () => {sidebar = !narrow.matches; inspector = !tiny.matches;};
  fit();
  narrow.addEventListener('change', fit); tiny.addEventListener('change', fit);
  const key = (e: KeyboardEvent) => {
   const el = e.target as HTMLElement;
   if (el?.closest?.('input, textarea, select') || store.browser.open || store.modal || store.theater) return;
   if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey && store.design && store.view === 'designer') {e.preventDefault(); designer?.addText();}
  };
  addEventListener('keydown', key);
  return () => {removeEventListener('keydown', key); narrow.removeEventListener('change', fit); tiny.removeEventListener('change', fit);};
 });

 function select(id: string) { store.currentId = id; store.selection = null; store.spreadIndex = 0; store.picked = []; if (innerWidth < 1100) sidebar = false; }
 function startRename(id: string, name: string) { renaming = id; draft = name; }
 function finishRename(item: {name: string}) {
  const n = draft.trim(); renaming = null;
  if (n && n !== item.name) store.edit(() => {item.name = n;});
 }
 function remove(id: string, name: string) {
  if (!confirm(t(`刪除「${name}」？（可按復原）`, `Delete "${name}"? (Undo is available)`))) return;
  store.edit(() => store.removeSubproject(id));
  store.notify(t(`已刪除「${name}」`, `Deleted "${name}"`), true);
 }
 function revision(id: string) {
  store.edit(() => store.duplicateDesign(id, undefined, true));
  store.notify(t('已建立修訂版本；原版本保留不變，可在左側切換比較。', 'Revision created; the previous version is kept unchanged in the list.'));
 }
 function addWall() {
  const w: Wall = {id: uid(), name: t('掛畫', 'Wall art') + ` ${project.walls.length + 1}`, room: 'builtin:living', wallColor: '#e9e4dc', prints: []};
  store.edit(() => {project.walls.push(w); store.currentId = w.id;});
  adding = false;
 }
 function addShow() {
  const s = makeShow(t('幻燈片', 'Slideshow') + ` ${project.shows.length + 1}`);
  store.edit(() => {project.shows.push(s); store.currentId = s.id;});
  adding = false;
 }
 function openPicker(index: number) { store.spreadIndex = index; picker = index; }
 async function home() { await store.close(); }
 const savedLabel = $derived(store.saving ? t('儲存中…', 'Saving…') : store.savedAt ? t('已儲存', 'Saved') : '');
 const pagesLabel = $derived(design ? `${design.spreads.length} ${t('跨頁', 'spreads')} · ${store.pages(design)} ${t('頁', 'pages')}` : '');
 const screenLabel = $derived({follow: t('客戶：跟隨', 'Client: following'), hold: t('客戶：定格', 'Client: holding'), black: t('客戶：黑畫面', 'Client: black'), logo: t('客戶：工作室', 'Client: studio')}[display.screen]);
 const openNotes = $derived(design ? design.spreads.reduce((n, s) => n + s.notes.filter(x => !x.done).length, 0) : 0);
</script>

<div class="workspace" class:no-sidebar={!sidebar} class:no-inspector={!inspector || !design || store.view !== 'designer' || store.pool} class:pool-mode={store.pool}>
 <header class="topbar">
  <button class="icon-btn" onclick={() => sidebar = !sidebar} aria-label={t('作品清單', 'Items')} aria-expanded={sidebar}>☰</button>
  <button class="crumb" onclick={home} title={t('回到專案清單', 'Back to projects')}>‹ {project.name}</button>
  {#if current}<span class="crumb-current">{current.name}{#if pagesLabel}<small> · {pagesLabel}</small>{/if}{#if openNotes}<small class="notes-badge"> · ✎ {openNotes}</small>{/if}</span>{/if}
  {#if design}
   <div class="seg view-seg">
    <button class:on={!store.pool && store.view === 'planner'} onclick={() => {store.pool = false; store.view = 'planner';}}>▦ {t('規劃', 'Planner')}</button>
    <button class:on={!store.pool && store.view === 'designer'} onclick={() => {store.pool = false; store.view = 'designer'; if (store.spreadIndex < 0 && !design.cover) store.spreadIndex = 0;}} disabled={!design.spreads.length && !design.cover}>✎ {t('設計', 'Designer')}</button>
   </div>
  {/if}
  <span class="tabs-fill"></span>
  <button class="icon-btn" onclick={() => store.undo()} disabled={!store.canUndo} title={t('復原 (⌘Z)', 'Undo (⌘Z)')} aria-label={t('復原', 'Undo')}>↶</button>
  <button class="icon-btn" onclick={() => store.redo()} disabled={!store.canRedo} title={t('重做 (⇧⌘Z)', 'Redo (⇧⌘Z)')} aria-label={t('重做', 'Redo')}>↷</button>
  <button class="chip present-btn" class:on={presenting} onclick={() => presenting = !presenting} title={t('客戶螢幕：投影機、電視或第二螢幕', 'Client screen: projector, TV or second monitor')} aria-expanded={presenting}>⧉<span class="label"> {display.connected ? screenLabel : t('客戶螢幕', 'Client screen')}</span>{#if display.connected}<i class="present-dot {display.screen}" aria-hidden="true"></i>{/if}</button>
  <button class="chip pool-btn" class:on={store.pool} onclick={() => store.pool = !store.pool} title={t('圖池：所有照片像桌面一樣自由擺放，再拖進相簿', 'Photo pool: arrange every photo freely, then drag them into the album')} aria-pressed={store.pool}>⧇<span class="label"> {t('圖池', 'Pool')}</span></button>
  <button class="chip" onclick={() => store.browser = {open: true}} title={t('影像瀏覽器：評分與標籤', 'Image browser: rate and tag')}>◉ {t('選片', 'Cull')}</button>
  {#if design?.kind === 'album'}<button class="chip" onclick={() => wizard = true}>✦ {t('自動排版', 'Auto design')}</button>{/if}
  {#if design}
   <button class="chip" onclick={() => store.theater = true} title={t('劇院模式 (Tab)', 'Theater (Tab)')} disabled={!design.spreads.length}>▶ {t('劇院', 'Theater')}</button>
   <button class="chip primary" onclick={() => exporting = true} disabled={!design.spreads.length}>⇩ {t('匯出', 'Export')}</button>
  {/if}
  <span class="saved" aria-live="polite">{savedLabel}</span>
  <button class="icon-btn" onclick={toggleLang} aria-label="Language">{ui.lang === 'zh' ? 'EN' : '中'}</button>
  <button class="icon-btn" onclick={toggleTheme} aria-label={t('深色模式', 'Dark mode')}>{ui.dark ? '☀' : '☾'}</button>
  {#if design && store.view === 'designer'}<button class="icon-btn" onclick={() => inspector = !inspector} aria-label={t('屬性面板', 'Inspector')} aria-expanded={inspector}>⚙</button>{/if}
 </header>

 {#if sidebar}
  <div class="side-backdrop" role="presentation" onclick={() => sidebar = false}></div>
  <nav class="sidebar" aria-label={t('作品', 'Items')}>
   <button class="btn primary block" onclick={() => adding = true}>＋ {t('新增', 'New')}</button>
   {#snippet entry(id: string, item: {name: string}, icon: string, kind: 'design' | 'wall' | 'show')}
    <div class="side-item" class:on={store.currentId === id}>
     {#if renaming === id}
      <input bind:value={draft} onkeydown={e => {if (e.key === 'Enter') finishRename(item); if (e.key === 'Escape') renaming = null;}} onblur={() => finishRename(item)} {@attach el => el.focus()}/>
     {:else}
      <button class="side-name" onclick={() => select(id)} ondblclick={() => startRename(id, item.name)}><span>{icon}</span>{item.name}</button>
      <details class="side-menu">
       <summary aria-label={t('更多', 'More')}>⋯</summary>
       <div class="menu">
        <button onclick={() => startRename(id, item.name)}>{t('重新命名', 'Rename')}</button>
        {#if kind === 'design'}
         <button onclick={() => revision(id)}>{t('建立修訂版本', 'New revision')}</button>
         <button onclick={() => store.edit(() => store.duplicateDesign(id))}>{t('複製', 'Duplicate')}</button>
         <button onclick={() => {select(id); spec = 'resize';}}>{t('調整尺寸／換印廠', 'Resize / change lab')}</button>
        {/if}
        {#if kind !== 'wall'}<button onclick={e => {(e.currentTarget as HTMLElement).closest('details')?.removeAttribute('open'); renumbering = id;}}>{t('依此順序輸出照片…', 'Export photos in this order…')}</button>{/if}
        <button class="danger" onclick={() => remove(id, item.name)}>{t('刪除', 'Delete')}</button>
       </div>
      </details>
     {/if}
    </div>
   {/snippet}
   {#if project.designs.some(d => d.kind === 'album')}<h4>{t('相簿', 'Albums')}</h4>{/if}
   {#each project.designs.filter(d => d.kind === 'album') as d (d.id)}{@render entry(d.id, d, d.revision ? '↻' : '▤', 'design')}{/each}
   {#if project.designs.some(d => d.kind === 'card')}<h4>{t('卡片', 'Cards')}</h4>{/if}
   {#each project.designs.filter(d => d.kind === 'card') as d (d.id)}{@render entry(d.id, d, '✉', 'design')}{/each}
   {#if project.walls.length}<h4>{t('掛畫', 'Wall art')}</h4>{/if}
   {#each project.walls as w (w.id)}{@render entry(w.id, w, '▣', 'wall')}{/each}
   {#if project.shows.length}<h4>{t('幻燈片', 'Slideshows')}</h4>{/if}
   {#each project.shows as s (s.id)}{@render entry(s.id, s, '▶', 'show')}{/each}
   <p class="hint side-hint">{t('雙擊名稱可重新命名。客戶要求修改時，用「建立修訂版本」保留上一版。', 'Double-click a name to rename. When a client asks for changes, use New revision to keep the previous version.')}</p>
  </nav>
 {/if}

 <main class="main">
  {#if store.pool}
   <Pool/>
  {:else if design && store.view === 'designer' && (design.spreads.length || design.cover)}
   <Designer bind:this={designer} onpicker={() => openPicker(store.spreadIndex)} oneditnote={id => {focusNote = id; inspector = true;}}/>
  {:else if design}
   <Planner onpicker={openPicker}/>
   {#if design.kind === 'album' && !design.spreads.length}
    <div class="planner-start">
     <button class="btn primary" onclick={() => wizard = true} disabled={!project.photos.length}>✦ {t('用自動排版產生整本', 'Build the whole album with Auto design')}</button>
     {#if !project.photos.length}<p class="hint">{t('先在下方匯入照片。', 'Import photos below first.')}</p>{/if}
    </div>
   {/if}
  {:else if wall}
   <WallEditor/>
  {:else if show}
   <ShowEditor/>
  {:else}
   <div class="welcome">
    <h2>{t('開始第一個作品', 'Start your first item')}</h2>
    <p>{t('1. 在下方匯入照片　2. 按 ◉ 選片評分　3. 新增相簿並用自動排版', '1. Import photos below  2. Rate them with ◉ Cull  3. Create an album and use Auto design')}</p>
    <div class="row-buttons">
     <button class="btn primary" onclick={() => spec = 'album'}>▤ {t('新增相簿', 'New album')}</button>
     <button class="btn" onclick={() => spec = 'card'}>✉ {t('新增卡片', 'New card')}</button>
     <button class="btn" onclick={addWall}>▣ {t('新增掛畫', 'New wall art')}</button>
     <button class="btn" onclick={addShow}>▶ {t('新增幻燈片', 'New slideshow')}</button>
    </div>
   </div>
  {/if}
 </main>

 {#if design && store.view === 'designer' && inspector && !store.pool}
  <Inspector oncrop={id => designer?.startCrop(id)} bind:focusNote/>
 {/if}

 <div class="bottom">{#if store.pool}<PoolStrip/>{:else}<ImageWell/>{/if}</div>
</div>

{#if adding}
 <div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) adding = false;}}>
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="new-title">
   <div class="modal-head"><h2 id="new-title">{t('新增作品', 'New item')}</h2><button class="icon-btn" onclick={() => adding = false} aria-label={t('關閉', 'Close')}>✕</button></div>
   <div class="card-grid">
    <button class="choice" onclick={() => {adding = false; spec = 'album';}}><strong>▤ {t('相簿', 'Album')}</strong><small>{t('跨頁相簿、雜誌冊、父母本', 'Albums, magazines and parent albums')}</small></button>
    <button class="choice" onclick={() => {adding = false; spec = 'card';}}><strong>✉ {t('卡片', 'Card')}</strong><small>{t('謝卡、喜帖、明信片', 'Thank-you cards, invitations, postcards')}</small></button>
    <button class="choice" onclick={addWall}><strong>▣ {t('掛畫', 'Wall art')}</strong><small>{t('客廳情境模擬、組合牆、框與畫布', 'Room previews, clusters, frames and canvas')}</small></button>
    <button class="choice" onclick={addShow}><strong>▶ {t('幻燈片', 'Slideshow')}</strong><small>{t('配樂與節拍同步，輸出 MP4', 'Beat-synced music, MP4 export')}</small></button>
   </div>
  </div>
 </div>
{/if}
{#if spec}<SpecDialog mode={spec} onclose={() => spec = null} onwizard={() => wizard = true}/>{/if}
{#if wizard && design}<Wizard onclose={() => wizard = false}/>{/if}
{#if picker !== null && design && (picker === -1 ? design.cover : design.spreads[picker])}<QuickPicker index={picker} onclose={() => picker = null}/>{/if}
{#if exporting && design}<ExportDialog onclose={() => exporting = false} onphotos={() => {exporting = false; renumbering = design.id;}}/>{/if}
{#if renumbering}<RenumberDialog source={renumbering} onclose={() => renumbering = null}/>{/if}
{#if store.browser.open}<ImageBrowser/>{/if}
{#if store.theater && design}<Theater/>{/if}
{#if presenting}<PresentPanel onclose={() => presenting = false}/>{/if}
