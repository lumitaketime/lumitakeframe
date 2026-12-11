<script lang="ts">
 // Editing workspace. Top: the item being edited and the four steps of the work (sort photos,
 // design, client proofing, export). Left: photos. Middle: the spread. Right: layout variations
 // and properties. Bottom: the album's timeline (or the pool's strip of spreads).
 import {onMount, untrack} from 'svelte';
 import type {Wall} from '../model.ts';
 import {photoWall, show as makeShow, uid} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t, ui, toggleLang, setTheme} from '../i18n.svelte.ts';
 import {loadProjectFonts} from '../assets.ts';
 // Editors and dialogs that only some projects use load on first use (the `{#await import(…)}`
 // blocks below), so opening a project parses only what it shows.
 import Planner from './Planner.svelte';
 import Designer from './Designer.svelte';
 import type StripEditor from './StripEditor.svelte';
 import Inspector from './Inspector.svelte';
 import ImageWell from './ImageWell.svelte';
 import PoolStrip from './PoolStrip.svelte';
 import Suggest from './Suggest.svelte';
 import Timeline from './Timeline.svelte';
 import Coach from './Coach.svelte';
 import {resetTours, startTour} from '../coach.svelte.ts';
 import Icon from './Icon.svelte';
 import {display} from '../presenter.svelte.ts';
 import {aboutSheet, aiRequest} from '../home.svelte.ts';
 import Jobs from './Jobs.svelte';
 import {SOCIAL_RATIOS} from '../social.ts';

 let spec = $state<null | 'album' | 'card' | 'resize'>(null);
 /** The new Instagram post dialog and the phone preview of a post. */
 let social = $state(false);
 let igPreview = $state(false);
 let wizard = $state(false);
 /** The wizard opens on Claude's album design. */
 let wizardAi = $state(false);
 /** A new album's dialog leads to the AI design. */
 let specAi = $state(false);
 let picker = $state<number | null>(null);
 let exporting = $state(false);
 let adding = $state(false);
 let renaming = $state<string | null>(null);
 let draft = $state('');
 /** The list of albums, cards, wall art and slideshows, opened from the title. */
 let items = $state(false);
 let more = $state(false);
 let help = $state(false);
 let photosOpen = $state(true);
 let sideOpen = $state(true);
 let sideTab = $state<'layouts' | 'props'>('layouts');
 let focusNote = $state('');
 let presenting = $state(false);
 /** Item whose photos are being exported in order. */
 let renumbering = $state<string | null>(null);
 let designer: Designer | undefined = $state();
 /** Posts are edited as one long strip of slides instead of one spread at a time. */
 let strip: StripEditor | undefined = $state();
 const project = $derived(store.project!);
 const design = $derived(store.design);
 // On iPad-sized windows the photos panel covers the page; once something is being made, put it away.
 let narrowNow = false;
 $effect(() => {if (design?.id && narrowNow) untrack(() => {photosOpen = false;});});
 const editor = $derived(design?.kind === 'social' ? strip : designer);
 const wall = $derived(store.wall);
 const show = $derived(store.show);
 const current = $derived(design ?? wall ?? show);
 const designing = $derived(!!design && store.view === 'designer' && !store.pool && (design.spreads.length > 0 || !!design.cover));
 const step = $derived(store.pool ? 1 : presenting ? 3 : 2);

 $effect(() => {store.modal = !!(spec || social || wizard || picker !== null || exporting || adding || renumbering || help || igPreview || aboutSheet.open);});
 $effect(() => {if (focusNote) {sideTab = 'props'; sideOpen = true;}});
 // A project made from the home screen with "hand to AI": start an album and open the AI design.
 $effect(() => {
  if (!aiRequest.project || aiRequest.project !== project.id) return;
  aiRequest.project = '';
  untrack(() => {
   const album = project.designs.find(d => d.kind === 'album');
   if (album) {select(album.id); wizardAi = true; wizard = true;}
   else {specAi = true; spec = 'album';}
  });
 });
 onMount(() => {
  void loadProjectFonts();
  // First visit: a short tour of the four steps, once the screen has settled.
  const tour = setTimeout(() => startTour('start'), 700);
  // Side panels become overlays on iPad-sized windows; follow rotation and window resizes.
  const narrow = matchMedia('(max-width: 1100px)'), tiny = matchMedia('(max-width: 860px)');
  // A project with no photos yet keeps the photos panel open, since importing is the first thing to do.
  const fit = () => {narrowNow = narrow.matches; photosOpen = !narrow.matches || !store.project?.photos.length; sideOpen = !tiny.matches;};
  fit();
  narrow.addEventListener('change', fit); tiny.addEventListener('change', fit);
  const key = (e: KeyboardEvent) => {
   const el = e.target as HTMLElement;
   if (e.key === 'Escape' && (items || more)) {items = false; more = false; return;}
   if (el?.closest?.('input, textarea, select') || store.browser.open || store.modal || store.theater) return;
   if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey && store.design && store.view === 'designer') {e.preventDefault(); editor?.addText();}
   if (e.key === '?' && !e.metaKey && !e.ctrlKey) {e.preventDefault(); help = true;}
  };
  addEventListener('keydown', key);
  return () => {clearTimeout(tour); removeEventListener('keydown', key); narrow.removeEventListener('change', fit); tiny.removeEventListener('change', fit);};
 });

 function select(id: string) {
  store.currentId = id; store.selection = null; store.spreadIndex = 0; store.picked = []; items = false; presenting = false;
  // Posts are edited on their strip; go straight there.
  const d = store.project?.designs.find(x => x.id === id);
  if (d?.kind === 'social' && d.spreads.length) store.view = 'designer';
 }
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
  store.notify(t('已建立修訂版本；原版本保留不變，可在作品清單切換比較。', 'Revision created; the previous version is kept unchanged in the item list.'));
 }
 function addWall() {
  const w: Wall = {id: uid(), name: t('掛畫', 'Wall art') + ` ${project.walls.length + 1}`, room: 'builtin:living', wallColor: '#e9e4dc', prints: []};
  store.edit(() => {project.walls.push(w); store.currentId = w.id;});
  adding = false; items = false;
 }
 function addShow() {
  const s = makeShow(t('幻燈片', 'Slideshow') + ` ${project.shows.length + 1}`);
  store.edit(() => {project.shows.push(s); store.currentId = s.id;});
  adding = false; items = false;
 }
 /** A photo wall is a slideshow of framed prints; it opens with the best photos already hung. */
 function addPhotoWall() {
  const n = project.shows.filter(x => x.style === 'wall').length + 1;
  const s = {...makeShow(t('相片牆', 'Photo wall') + ` ${n}`), style: 'wall' as const, wall: photoWall(), duration: 5, bg: '#000000'};
  store.edit(() => {project.shows.push(s); store.currentId = s.id;});
  adding = false; items = false;
 }
 function openPicker(index: number) { store.spreadIndex = index; picker = index; }
 async function home() { await store.close(); }

 // The four steps.
 function toPhotos() { presenting = false; store.pool = true; }
 function toDesign() {
  presenting = false; store.pool = false;
  if (!design) return;
  store.view = design.spreads.length || design.cover ? 'designer' : 'planner';
  if (store.spreadIndex < 0 && !design.cover) store.spreadIndex = 0;
 }
 function toProof() { store.pool = false; if (design && (design.spreads.length || design.cover)) store.view = 'designer'; presenting = true; }
 function next() { if (step === 1) toDesign(); else if (step === 2) toProof(); else exporting = true; }
 const nextLabel = $derived(step === 1 ? t('下一步：排版', 'Next: Design') : step === 2 ? t('下一步：預覽校稿', 'Next: Preview') : t('輸出', 'Export'));
 const steps = $derived([
  {n: 1, zh: '整理照片', en: 'Photos', go: toPhotos},
  {n: 2, zh: '排版設計', en: 'Design', go: toDesign},
  {n: 3, zh: '預覽校稿', en: 'Preview', go: toProof},
  {n: 4, zh: '輸出', en: 'Export', go: () => {exporting = true;}},
 ]);

 const savedLabel = $derived(store.saving ? t('儲存中…', 'Saving…') : store.savedAt ? t('已儲存', 'Saved') : '');
 const pagesLabel = $derived(design?.kind === 'social' ? `Instagram ${design.social?.ratio ?? ''} · ${SOCIAL_RATIOS[design.social?.ratio ?? '4:5'].px.join(' × ')} px · ${design.spreads.length} ${t('張', 'slides')}` : design ? `${design.spec.name ?? ''}${design.spec.name ? ' · ' : ''}${design.spreads.length} ${t('跨頁', 'spreads')} · ${store.pages(design)} ${t('頁', 'pages')}` : wall ? t('掛畫', 'Wall art') : show ? t('幻燈片', 'Slideshow') : '');
 const screenLabel = $derived({follow: t('預覽：跟隨', 'Preview: following'), hold: t('預覽：定格', 'Preview: holding'), black: t('預覽：黑畫面', 'Preview: black'), logo: t('預覽：工作室', 'Preview: studio')}[display.screen]);
 const openNotes = $derived(design ? design.spreads.reduce((n, s) => n + s.notes.filter(x => !x.done).length, 0) : 0);
 const kindIcon = (kind: 'design' | 'card' | 'social' | 'wall' | 'show', revision?: number) => kind === 'social' ? 'social' : kind === 'card' ? 'card' : kind === 'wall' ? 'wall' : kind === 'show' ? 'film' : revision ? 'redo' : 'album';
</script>

<div class="workspace" class:no-photos={!photosOpen || store.pool} class:no-side={!sideOpen || !designing} class:pool-mode={store.pool} class:has-timeline={!!design && design.kind !== 'card' && !store.pool}>
 <header class="topbar">
  <button class="icon-btn" onclick={home} title={t('回到專案清單', 'Back to projects')} aria-label={t('回到專案清單', 'Back to projects')}><Icon name="home"/></button>
  <div class="title-wrap">
   <button class="title-btn" onclick={() => {items = !items; more = false;}} aria-expanded={items} aria-haspopup="true" data-coach="items">
    <span class="title-project">{project.name}</span>
    <span class="title-item">{current?.name ?? t('選擇作品', 'Choose an item')}<Icon name="down" size={14}/></span>
   </button>
   {#if items}
    <div class="pop-back" role="presentation" onclick={() => items = false}></div>
    <nav class="items-pop" aria-label={t('作品', 'Items')}>
     {#snippet entry(id: string, item: {name: string}, icon: string, kind: 'design' | 'wall' | 'show')}
      <div class="side-item" class:on={store.currentId === id}>
       {#if renaming === id}
        <input bind:value={draft} onkeydown={e => {if (e.key === 'Enter') finishRename(item); if (e.key === 'Escape') renaming = null;}} onblur={() => finishRename(item)} {@attach el => el.focus()}/>
       {:else}
        <button class="side-name" onclick={() => select(id)} ondblclick={() => startRename(id, item.name)}><Icon name={icon} size={16}/>{item.name}</button>
        <details class="side-menu">
         <summary aria-label={t('更多', 'More')}><Icon name="more" size={16}/></summary>
         <div class="menu">
          <button onclick={() => startRename(id, item.name)}>{t('重新命名', 'Rename')}</button>
          {#if kind === 'design'}
           <button onclick={() => revision(id)}>{t('建立修訂版本', 'New revision')}</button>
           <button onclick={() => store.edit(() => store.duplicateDesign(id))}>{t('複製', 'Duplicate')}</button>
           {#if project.designs.find(d => d.id === id)?.kind !== 'social'}<button onclick={() => {select(id); spec = 'resize';}}>{t('調整尺寸／換印廠', 'Resize / change lab')}</button>{/if}
          {/if}
          {#if kind !== 'wall'}<button onclick={e => {(e.currentTarget as HTMLElement).closest('details')?.removeAttribute('open'); items = false; renumbering = id;}}>{t('依此順序輸出照片…', 'Export photos in this order…')}</button>{/if}
          <button class="danger" onclick={() => remove(id, item.name)}>{t('刪除', 'Delete')}</button>
         </div>
        </details>
       {/if}
      </div>
     {/snippet}
     {#if project.designs.some(d => d.kind === 'album')}<h4>{t('相簿', 'Albums')}</h4>{/if}
     {#each project.designs.filter(d => d.kind === 'album') as d (d.id)}{@render entry(d.id, d, kindIcon('design', d.revision), 'design')}{/each}
     {#if project.designs.some(d => d.kind === 'card')}<h4>{t('卡片', 'Cards')}</h4>{/if}
     {#each project.designs.filter(d => d.kind === 'card') as d (d.id)}{@render entry(d.id, d, 'card', 'design')}{/each}
     {#if project.designs.some(d => d.kind === 'social')}<h4>{t('IG 貼文', 'Instagram posts')}</h4>{/if}
     {#each project.designs.filter(d => d.kind === 'social') as d (d.id)}{@render entry(d.id, d, 'social', 'design')}{/each}
     {#if project.walls.length}<h4>{t('掛畫', 'Wall art')}</h4>{/if}
     {#each project.walls as w (w.id)}{@render entry(w.id, w, 'wall', 'wall')}{/each}
     {#if project.shows.length}<h4>{t('幻燈片', 'Slideshows')}</h4>{/if}
     {#each project.shows as s (s.id)}{@render entry(s.id, s, 'film', 'show')}{/each}
     <button class="btn primary block" onclick={() => {items = false; adding = true;}}><Icon name="plus" size={16}/>{t('新增作品', 'New item')}</button>
     <p class="hint">{t('雙擊名稱可重新命名。要修改又想留住上一版時，用「建立修訂版本」。', 'Double-click a name to rename. To change a design and keep the previous version, use New revision.')}</p>
    </nav>
   {/if}
  </div>
  {#if current}<span class="title-meta">{pagesLabel}{#if openNotes} · <span class="notes-badge">{openNotes} {t('則備註', 'notes')}</span>{/if}</span>{/if}

  {#if design}
   <nav class="steps" aria-label={t('流程', 'Steps')} data-coach="steps">
    {#each steps as s (s.n)}
     <button class="step" class:on={step === s.n} class:done={s.n < step} aria-current={step === s.n ? 'step' : undefined} onclick={s.go}>
      <span class="step-n">{#if s.n < step}<Icon name="check" size={12} stroke={3}/>{:else}{s.n}{/if}</span><span class="step-label">{t(s.zh, s.en)}</span>
     </button>
    {/each}
   </nav>
  {:else}<span class="tabs-fill"></span>{/if}

  <div class="top-actions">
   <button class="icon-btn" onclick={() => store.undo()} disabled={!store.canUndo} title={t('復原 (⌘Z)', 'Undo (⌘Z)')} aria-label={t('復原', 'Undo')}><Icon name="undo"/></button>
   <button class="icon-btn" onclick={() => store.redo()} disabled={!store.canRedo} title={t('重做 (⇧⌘Z)', 'Redo (⇧⌘Z)')} aria-label={t('重做', 'Redo')}><Icon name="redo"/></button>
   <span class="bar-sep"></span>
   {#if display.connected}<button class="chip present-btn on" onclick={() => presenting = !presenting} title={t('預覽視窗', 'Preview window')}><Icon name="screen" size={15}/><span class="label">{screenLabel}</span><i class="present-dot {display.screen}" aria-hidden="true"></i></button>{/if}
   <button class="icon-btn" class:on={photosOpen && !store.pool} onclick={() => photosOpen = !photosOpen} disabled={store.pool} title={t('照片面板', 'Photos panel')} aria-label={t('照片面板', 'Photos panel')} aria-pressed={photosOpen}><Icon name="images"/></button>
   {#if designing}<button class="icon-btn" class:on={sideOpen} onclick={() => sideOpen = !sideOpen} title={t('版型與屬性面板', 'Layouts and properties panel')} aria-label={t('版型與屬性面板', 'Layouts and properties panel')} aria-pressed={sideOpen}><Icon name="layout"/></button>{/if}
   <button class="icon-btn" onclick={() => help = true} title={t('說明與快捷鍵 (?)', 'Help and shortcuts (?)')} aria-label={t('說明與快捷鍵', 'Help and shortcuts')} data-coach="help"><Icon name="help"/></button>
   <div class="more-wrap">
    <button class="icon-btn" onclick={() => {more = !more; items = false;}} aria-expanded={more} aria-label={t('更多', 'More')}><Icon name="more"/></button>
    {#if more}
     <div class="pop-back" role="presentation" onclick={() => more = false}></div>
     <div class="menu-pop" role="menu">
      <button role="menuitem" onclick={() => {more = false; store.browser = {open: true};}}><Icon name="cull" size={16}/>{t('選片：評分與標籤', 'Cull: rate and tag')}</button>
      {#if design?.kind === 'album'}<button role="menuitem" onclick={() => {more = false; wizard = true;}}><Icon name="wand" size={16}/>{t('自動排版整本', 'Auto design the album')}</button>
       <button role="menuitem" onclick={() => {more = false; wizardAi = true; wizard = true;}}><Icon name="sparkle" size={16}/>{t('交給 AI 排版…', 'Hand to AI…')}</button>{/if}
      {#if design?.kind === 'social'}<button role="menuitem" disabled={!design.spreads.length} onclick={() => {more = false; igPreview = true;}}><Icon name="eye" size={16}/>{t('IG 預覽', 'Post preview')}</button>{/if}
      {#if design}<button role="menuitem" disabled={!design.spreads.length} onclick={() => {more = false; store.theater = true;}}><Icon name="play" size={16}/>{t('劇院模式 (Tab)', 'Theater (Tab)')}</button>{/if}
      {#if show}<button role="menuitem" disabled={!show.slides.length} onclick={() => {more = false; store.theater = true;}}><Icon name="expand" size={16}/>{t('全螢幕播放 (Tab)', 'Play full screen (Tab)')}</button>{/if}
      <button role="menuitem" onclick={() => {more = false; presenting = true;}}><Icon name="screen" size={16}/>{t('預覽視窗', 'Preview window')}</button>
      <hr/>
      <button role="menuitem" onclick={toggleLang}><Icon name="globe" size={16}/>{ui.lang === 'zh' ? 'English' : '中文'}</button>
      <div class="menu-row"><Icon name={ui.dark ? 'moon' : 'sun'} size={16}/>{t('外觀', 'Appearance')}
       <div class="seg small">
        <button class:on={ui.theme === 'auto'} onclick={() => setTheme('auto')}>{t('自動', 'Auto')}</button>
        <button class:on={ui.theme === 'dark'} onclick={() => setTheme('dark')}>{t('深色', 'Dark')}</button>
        <button class:on={ui.theme === 'light'} onclick={() => setTheme('light')}>{t('淺色', 'Light')}</button>
       </div>
      </div>
      <p class="hint">{t('自動：排版時用深色，首頁跟隨系統。', 'Auto: dark while designing, the home screen follows the system.')}</p>
      <hr/>
      <button role="menuitem" onclick={() => {more = false; aboutSheet.open = true;}}><Icon name="info" size={16}/>{t('關於 Lumitake Album', 'About Lumitake Album')}</button>
     </div>
    {/if}
   </div>
   <Jobs compact/>
   {#if store.saveError}<button class="save-error" onclick={() => void store.flush()} data-testid="save-error" title={store.saveError === 'full' ? t('裝置空間不足。請清出空間或從首頁匯出備份；會自動重試。', 'Storage is full. Free some space or export a backup from Home; it retries on its own.') : t('會自動重試；按一下立即重試。', 'It retries on its own; click to retry now.')}><Icon name="warning" size={14}/>{store.saveError === 'full' ? t('空間不足，未儲存', 'Not saved: storage full') : t('未儲存 · 重試', 'Not saved · Retry')}</button>
   {:else}<span class="saved" aria-live="polite">{savedLabel}</span>{/if}
   {#if design}<button class="btn primary next-btn" onclick={next} disabled={step === 3 && !design.spreads.length}>{nextLabel}</button>{/if}
  </div>
 </header>

 {#if !store.pool && photosOpen}
  <aside class="photos-panel" aria-label={t('照片', 'Photos')} data-coach="photos"><ImageWell/></aside>
 {/if}

 <main class="main">
  {#if store.pool}
   {#await import('./Pool.svelte') then {default: Pool}}<Pool/>{/await}
  {:else if designing}
   {#if design?.kind === 'social'}
    {#await import('./StripEditor.svelte') then {default: StripEditor}}<StripEditor bind:this={strip} oneditnote={id => {focusNote = id;}} onoverview={() => store.view = 'planner'} onpreview={() => igPreview = true}/>{/await}
   {:else}
    <Designer bind:this={designer} onpicker={() => openPicker(store.spreadIndex)} oneditnote={id => {focusNote = id;}} onoverview={() => store.view = 'planner'}/>
   {/if}
  {:else if design}
   <Planner onpicker={openPicker}/>
   {#if design.kind === 'album' && !design.spreads.length}
    <div class="planner-start">
     <h2>{t('開始排這本相簿', 'Start this album')}</h2>
     <p class="hint">{project.photos.length
      ? t('讓自動排版依拍攝時間排好整本，再慢慢調整；或新增空白跨頁，把左側照片拖進來。', 'Let Auto design lay out the whole book by capture time, then refine; or add a blank spread and drag photos in from the left.')
      : t('先在左側匯入這次拍攝的照片。', 'First import this shoot\'s photos on the left.')}</p>
     <div class="row-buttons">
      <button class="btn primary" onclick={() => wizard = true} disabled={!project.photos.length}><Icon name="wand" size={16}/>{t('自動排版整本', 'Auto design the album')}</button>
      <button class="btn" onclick={() => {wizardAi = true; wizard = true;}} disabled={!project.photos.length} data-testid="start-ai"><Icon name="sparkle" size={16}/>{t('交給 AI 排版', 'Hand to AI')}</button>
      <button class="btn" onclick={() => {store.edit(() => store.addSpread(0)); store.spreadIndex = 0; store.view = 'designer';}}><Icon name="plus" size={16}/>{t('空白跨頁', 'Blank spread')}</button>
     </div>
    </div>
   {/if}
  {:else if wall}
   {#await import('./WallEditor.svelte') then {default: WallEditor}}<WallEditor/>{/await}
  {:else if show}
   {#await import('./ShowEditor.svelte') then {default: ShowEditor}}<ShowEditor/>{/await}
  {:else}
   <div class="welcome">
    <h2>{t('要做什麼？', 'What to make?')}</h2>
    {#if !project.photos.length}<p>{t('先在左側匯入照片。', 'Import photos on the left first.')}</p>{/if}
    <div class="card-grid" data-coach="make">
     <button class="choice" onclick={() => {specAi = false; spec = 'album';}}><Icon name="album" size={22}/><strong>{t('相簿', 'Album')}</strong><small>{t('跨頁相簿、雜誌冊、父母本', 'Albums, magazines and parent albums')}</small></button>
     <button class="choice" onclick={() => {specAi = true; spec = 'album';}} data-testid="make-ai-album"><Icon name="sparkle" size={22}/><strong>{t('AI 排相簿', 'AI album')}</strong><small>{t('整個資料夾交給 Claude 挑照片、分跨頁', 'Claude picks the photos and plans the spreads')}</small></button>
     <button class="choice" onclick={() => spec = 'card'}><Icon name="card" size={22}/><strong>{t('卡片', 'Card')}</strong><small>{t('謝卡、喜帖、明信片', 'Thank-you cards, invitations, postcards')}</small></button>
     <button class="choice" onclick={() => social = true}><Icon name="social" size={22}/><strong>{t('IG 貼文', 'Instagram post')}</strong><small>{t('輪播貼文，自動選圖與排版', 'Carousel posts, photos picked and laid out for you')}</small></button>
     <button class="choice" onclick={addWall}><Icon name="wall" size={22}/><strong>{t('掛畫', 'Wall art')}</strong><small>{t('客廳情境模擬、組合牆', 'Room previews and clusters')}</small></button>
     <button class="choice" onclick={addShow}><Icon name="film" size={22}/><strong>{t('幻燈片', 'Slideshow')}</strong><small>{t('配樂與節拍同步，輸出 MP4', 'Beat-synced music, MP4 export')}</small></button>
     <button class="choice" onclick={addPhotoWall}><Icon name="frames" size={22}/><strong>{t('相片牆', 'Photo wall')}</strong><small>{t('相框掛在牆上，緩慢滑過或淡入淡出', 'Framed prints on a wall, sliding by or fading')}</small></button>
    </div>
   </div>
  {/if}
 </main>

 {#if designing && sideOpen}
  <aside class="side-panel" aria-label={t('版型與屬性', 'Layouts and properties')} data-coach="post-panel">
   <div class="side-tabs" role="tablist">
    <button role="tab" aria-selected={sideTab === 'layouts'} class:on={sideTab === 'layouts'} onclick={() => sideTab = 'layouts'}>{design?.kind === 'social' ? t('IG 版面', 'Post') : t('版型變化', 'Layouts')}</button>
    <button role="tab" aria-selected={sideTab === 'props'} class:on={sideTab === 'props'} onclick={() => sideTab = 'props'}>{t('屬性', 'Properties')}</button>
   </div>
   <div class="side-body">
    {#if sideTab === 'layouts'}{#if design?.kind === 'social' && design.social}{#await import('./SocialPanel.svelte') then {default: SocialPanel}}<SocialPanel onpreview={() => igPreview = true}/>{/await}{:else}<Suggest/>{/if}{:else}<Inspector oncrop={id => editor?.startCrop(id)} bind:focusNote/>{/if}
   </div>
  </aside>
 {/if}

 {#if store.pool}
  <div class="bottom"><PoolStrip/></div>
 {:else if design && design.kind !== 'card'}
  <div class="bottom timeline-host"><Timeline onauto={design.kind === 'album' ? () => wizard = true : undefined}/></div>
 {/if}
</div>

{#if adding}
 <div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) adding = false;}}>
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="new-title">
   <div class="modal-head"><h2 id="new-title">{t('新增作品', 'New item')}</h2><button class="icon-btn" onclick={() => adding = false} aria-label={t('關閉', 'Close')}><Icon name="close"/></button></div>
   <div class="card-grid">
    <button class="choice" onclick={() => {adding = false; spec = 'album';}}><Icon name="album" size={22}/><strong>{t('相簿', 'Album')}</strong><small>{t('跨頁相簿、雜誌冊、父母本', 'Albums, magazines and parent albums')}</small></button>
    <button class="choice" onclick={() => {adding = false; spec = 'card';}}><Icon name="card" size={22}/><strong>{t('卡片', 'Card')}</strong><small>{t('謝卡、喜帖、明信片', 'Thank-you cards, invitations, postcards')}</small></button>
    <button class="choice" onclick={() => {adding = false; social = true;}}><Icon name="social" size={22}/><strong>{t('IG 貼文', 'Instagram post')}</strong><small>{t('1080 px 輪播貼文，自動選圖、排版與文案', '1080 px carousel posts with picked photos, layouts and a caption')}</small></button>
    <button class="choice" onclick={addWall}><Icon name="wall" size={22}/><strong>{t('掛畫', 'Wall art')}</strong><small>{t('客廳情境模擬、組合牆、框與畫布', 'Room previews, clusters, frames and canvas')}</small></button>
    <button class="choice" onclick={addShow}><Icon name="film" size={22}/><strong>{t('幻燈片', 'Slideshow')}</strong><small>{t('配樂與節拍同步，輸出 MP4', 'Beat-synced music, MP4 export')}</small></button>
    <button class="choice" onclick={addPhotoWall}><Icon name="frames" size={22}/><strong>{t('相片牆', 'Photo wall')}</strong><small>{t('相框掛在牆上，緩慢滑過或淡入淡出', 'Framed prints on a wall, sliding by or fading')}</small></button>
   </div>
  </div>
 </div>
{/if}
{#if spec}{#await import('./SpecDialog.svelte') then {default: SpecDialog}}<SpecDialog mode={spec} onclose={() => spec = null} onwizard={() => {wizardAi = specAi; specAi = false; wizard = true;}}/>{/await}{/if}
{#if social}{#await import('./SocialDialog.svelte') then {default: SocialDialog}}<SocialDialog onclose={() => social = false}/>{/await}{/if}
{#if igPreview && design?.kind === 'social'}{#await import('./SocialPreview.svelte') then {default: SocialPreview}}<SocialPreview onclose={() => igPreview = false}/>{/await}{/if}
{#if wizard && design}{#await import('./Wizard.svelte') then {default: Wizard}}<Wizard ai={wizardAi} onclose={() => {wizard = false; wizardAi = false;}}/>{/await}{/if}
{#if picker !== null && design && (picker === -1 ? design.cover : design.spreads[picker])}{#await import('./QuickPicker.svelte') then {default: QuickPicker}}<QuickPicker index={picker} onclose={() => picker = null}/>{/await}{/if}
{#if exporting && design}{#await import('./ExportDialog.svelte') then {default: ExportDialog}}<ExportDialog onclose={() => exporting = false} onphotos={() => {exporting = false; renumbering = design.id;}}/>{/await}{/if}
{#if renumbering}{#await import('./RenumberDialog.svelte') then {default: RenumberDialog}}<RenumberDialog source={renumbering} onclose={() => renumbering = null}/>{/await}{/if}
{#if store.browser.open}{#await import('./ImageBrowser.svelte') then {default: ImageBrowser}}<ImageBrowser/>{/await}{/if}
{#if store.theater && design}{#await import('./Theater.svelte') then {default: Theater}}<Theater/>{/await}{/if}
{#if presenting}{#await import('./PresentPanel.svelte') then {default: PresentPanel}}<PresentPanel onclose={() => presenting = false}/>{/await}{/if}
{#if help}{#await import('./HelpSheet.svelte') then {default: HelpSheet}}<HelpSheet onclose={() => help = false} ontour={() => {help = false; resetTours(); startTour('start', true);}}/>{/await}{/if}
{#if !store.modal}<Coach/>{/if}
