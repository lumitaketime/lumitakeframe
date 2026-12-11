<script lang="ts">
 // The opening screen: pick up the latest project, start one from a folder of photos (picked or
 // dropped anywhere on the window), find any other project, and, in Settings, the studio name,
 // the optional AI assistant, user-data backups and storage.
 import {onMount, untrack} from 'svelte';
 import type {Project} from '../model.ts';
 import {uid} from '../model.ts';
 import {store, type UserData} from '../store.svelte.ts';
 import {t, ui, toggleLang, setTheme} from '../i18n.svelte.ts';
 import * as db from '../db.ts';
 import {readPackage, writePackage} from '../package.ts';
 import {download} from '../export/files.ts';
 import {buildLabel} from '../diagnostics.ts';
 import {AUTHOR, YEAR} from '../about.ts';
 import Jobs from './Jobs.svelte';
 import {cancelProject, jobs} from '../jobs.svelte.ts';
 import {pickFiles} from '../assets.ts';
 import {inApp} from '../desktop.ts';
 import {draggingFiles, folderOf, isPhotoFile, readDrop} from '../dropped.ts';
 import {aboutSheet, aiRequest, homeRequest} from '../home.svelte.ts';
 import AiSettings from './AiSettings.svelte';
 import Icon from './Icon.svelte';

 const PHOTOS = 'image/*,.heic,.heif';
 const app = inApp();
 /** Where photos are processed and kept ("這台 Mac 上處理", "這台裝置上處理"). */
 const here = () => app ? t('這台 Mac ', 'this Mac') : t('這台裝置', 'this device');

 let projects = $state<Project[]>([]);
 let loaded = $state(false);
 /** Thumbnail URLs per project: up to four for the latest, one for the rest. */
 let covers = $state<Record<string, string[]>>({});
 let query = $state('');
 let sort = $state<'updated' | 'name' | 'created'>('updated');
 let menuFor = $state<string | null>(null);
 /** Whether the open project menu has more room above its button than below. */
 let menuUp = $state(false);
 let renaming = $state<string | null>(null);
 let draft = $state('');
 let busy = $state('');
 let settings = $state(false);
 let storage = $state<{usage: number; quota: number; persisted: boolean} | undefined>();
 let ipad = $state(false);

 // The new-project dialog, with the photos to import once it is created.
 let creating = $state(false);
 let name = $state('');
 let keep = $state(false);
 /** Hand the new project's photos to the AI album design once it opens. */
 let toAi = $state(false);
 let files = $state.raw<File[]>([]);
 let folder = $state('');
 let previews = $state<string[]>([]);
 /** The name last filled in from a folder, replaced when another folder is chosen. */
 let filled = '';

 // Dragging files over the window: where they would go.
 let dragging = $state(false);
 let dropOn = $state<string | null>(null);
 let dragTimer = 0;

 const latest = $derived(projects[0] as Project | undefined);
 const searching = $derived(query.trim().length > 0);
 const listed = $derived.by(() => {
  const q = query.trim().toLowerCase();
  const list = q ? projects.filter(p => p.name.toLowerCase().includes(q)) : projects.slice(1);
  const by = sort === 'name' ? (a: Project, b: Project) => a.name.localeCompare(b.name, ui.lang === 'zh' ? 'zh-Hant' : 'en')
   : sort === 'created' ? (a: Project, b: Project) => b.created - a.created : (a: Project, b: Project) => b.updated - a.updated;
  return list.slice().sort(by);
 });

 onMount(() => {
  ipad = /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  keep = ipad;
  void refresh();
  return () => {
   for (const list of Object.values(covers)) for (const u of list) URL.revokeObjectURL(u);
   for (const u of previews) URL.revokeObjectURL(u);
   clearTimeout(dragTimer);
  };
 });
 // File › New Project in the Mac app.
 $effect(() => {
  if (homeRequest.action !== 'new') return;
  homeRequest.action = '';
  untrack(() => startNew([], ''));
 });

 async function refresh() {
  projects = (await db.listProjects().catch(() => [])).sort((a, b) => b.updated - a.updated);
  loaded = true;
  storage = await db.storageInfo().catch(() => undefined);
  for (const [i, p] of projects.entries()) {
   const want = i === 0 ? 4 : 1;
   if ((covers[p.id]?.length ?? 0) >= Math.min(want, p.photos.length)) continue;
   const picks = [...p.photos.filter(ph => ph.role === 'cover'), ...p.photos.filter(ph => ph.role !== 'cover').sort((a, b) => b.rating - a.rating)].slice(0, want);
   const urls: string[] = [];
   for (const ph of picks) {
    const blob = await db.getBlob(db.blobKey(p.id, 'thumb', ph.id)).catch(() => undefined);
    if (blob) urls.push(URL.createObjectURL(blob));
   }
   for (const u of covers[p.id] ?? []) URL.revokeObjectURL(u);
   covers[p.id] = urls;
  }
 }

 /** Opens a project, then imports photos into it while the editor comes up. */
 async function openWith(id: string, photos: File[] = []) {
  // Another project's export reads that project's images: opening this one stops it.
  const other = jobs.list.find(j => j.project !== id);
  if (other && !confirm(t(`「${other.title}」還在輸出。開啟其他專案會取消這個輸出，要繼續嗎？`, `"${other.title}" is still exporting. Opening another project cancels it. Go on?`))) return;
  const importer = photos.length ? import('../importer.svelte.ts') : undefined;
  await store.open(id);
  if (importer) void (await importer).importFiles(photos);
 }
 function startNew(photos: File[], from: string) {
  creating = true; settings = false; menuFor = null;
  setFiles(photos, from);
 }
 function setFiles(photos: File[], from: string) {
  for (const u of previews) URL.revokeObjectURL(u);
  files = photos; folder = from;
  // Only types every browser shows; HEIC files count but are not previewed here.
  previews = photos.filter(f => /^image\/(jpeg|png|webp)$/i.test(f.type)).slice(0, 5).map(f => URL.createObjectURL(f));
  if (from && (!name.trim() || name === filled)) {name = from; filled = from;}
 }
 async function choosePhotos(fromFolder: boolean) {
  const picked = await pickFiles(PHOTOS, true, fromFolder);
  const photos = picked.filter(isPhotoFile);
  if (!picked.length) return;
  if (!photos.length) {store.notify(t('這裡沒有可匯入的照片（支援 JPEG、HEIC、PNG、WebP、AVIF）', 'No photos to import here (JPEG, HEIC, PNG, WebP and AVIF work)')); return;}
  startNew(photos, folderOf(picked));
 }
 function closeNew() {
  creating = false; name = ''; filled = ''; toAi = false;
  setFiles([], '');
 }
 async function create() {
  const photos = files, ai = toAi && photos.length > 0;
  const id = await store.create(name.trim() || folder || t('未命名專案', 'Untitled project'), keep);
  if (ai) aiRequest.project = id;
  closeNew();
  await openWith(id, photos);
 }
 async function addPhotos(p: Project) {
  menuFor = null;
  const photos = (await pickFiles(PHOTOS, true)).filter(isPhotoFile);
  if (photos.length) await openWith(p.id, photos);
 }

 function over(e: DragEvent) {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  dragging = true;
  dropOn = creating ? null : (e.target as Element | null)?.closest?.('[data-drop]')?.getAttribute('data-drop') ?? null;
  clearTimeout(dragTimer);
  dragTimer = window.setTimeout(() => {dragging = false; dropOn = null;}, 250);
 }
 async function drop(e: DragEvent) {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  const target = creating ? undefined : projects.find(p => p.id === dropOn);
  dragging = false; dropOn = null;
  const d = readDrop(e.dataTransfer);
  const all = await d.files;
  const pkg = all.find(f => /\.lumialbum$/i.test(f.name));
  if (pkg && !target && !creating) {await openPackage(pkg); return;}
  const photos = all.filter(isPhotoFile);
  if (!photos.length) {store.notify(t('沒有可匯入的照片（支援 JPEG、HEIC、PNG、WebP、AVIF）', 'No photos to import (JPEG, HEIC, PNG, WebP and AVIF work)')); return;}
  if (target) await openWith(target.id, photos);
  else startNew(photos, d.folder);
 }
 function keydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  if (menuFor) menuFor = null;
  else if (renaming) renaming = null;
  else if (settings) settings = false;
  else if (creating) closeNew();
 }

 async function rename(p: Project) {
  const n = draft.trim();
  renaming = null;
  if (!n || n === p.name) return;
  p.name = n; p.updated = Date.now();
  await db.saveProject($state.snapshot(p) as Project);
  await refresh();
 }
 async function remove(p: Project) {
  menuFor = null;
  if (!confirm(t(`確定刪除「${p.name}」？專案內的照片預覽、作品與存在${here()}的原檔都會刪除（原始照片檔案不受影響）。`, `Delete "${p.name}"? Its previews, designs and any originals stored on ${here()} are removed (your photo files are not touched).`))) return;
  cancelProject(p.id);
  await db.deleteProject(p.id);
  for (const u of covers[p.id] ?? []) URL.revokeObjectURL(u);
  delete covers[p.id];
  await refresh();
 }
 /** Copies a project and its stored images under a new id. */
 async function copyProject(src: Project, blobs: [string, Blob][], newName: string): Promise<string> {
  const id = uid();
  const copy: Project = {...structuredClone($state.snapshot(src) as Project), id, name: newName, created: Date.now(), updated: Date.now()};
  for (const [key, blob] of blobs) await db.putBlob(id + key.slice(key.indexOf('/')), blob);
  await db.saveProject(copy);
  return id;
 }
 async function duplicate(p: Project) {
  menuFor = null;
  busy = t('複製中…', 'Duplicating…');
  try {await copyProject(p, await db.blobsWithPrefix(p.id + '/'), `${p.name} - ${t('副本', 'Copy')}`); await refresh();}
  catch {store.notify(t('複製失敗：儲存空間可能不足', 'Could not duplicate: storage may be full'));}
  finally {busy = '';}
 }
 async function exportPackage(p: Project) {
  menuFor = null;
  busy = t('打包中…', 'Packing…');
  try {
   const blobs = (await db.blobsWithPrefix(p.id + '/')).map(([key, blob]) => ({key: key.slice(key.indexOf('/') + 1), blob}));
   download(writePackage($state.snapshot(p) as Project, blobs), `${p.name.replace(/[\\/:*?"<>|]+/g, '-')}.lumialbum`);
   if (!p.storeOriginals) store.notify(t('套件不含原檔；在另一台裝置匯出印刷檔前需重新連結原始照片。', 'The package has no originals; relink the original photos on the other device before print export.'));
  } finally {busy = '';}
 }
 async function importPackage() {
  const [file] = await pickFiles('.lumialbum,application/octet-stream', false);
  if (file) await openPackage(file);
 }
 async function openPackage(file: File) {
  busy = t('匯入中…', 'Importing…');
  try {
   const {manifest, blob} = await readPackage(file);
   const src = manifest.project;
   const exists = projects.some(p => p.id === src.id);
   const id = exists ? uid() : src.id;
   for (const e of manifest.entries) await db.putBlob(`${id}/${e.key}`, blob(e));
   await db.saveProject({...src, id, name: exists ? `${src.name} (${t('匯入', 'imported')})` : src.name, updated: Date.now()});
   await refresh();
   store.notify(t(`已匯入「${src.name}」`, `Imported "${src.name}"`));
  } catch {store.notify(t('無法讀取這個檔案，請選擇 .lumialbum 專案套件', 'Could not read that file; choose a .lumialbum package'));}
  finally {busy = '';}
 }
 function exportUser() {
  const data = JSON.stringify({app: 'lumitake-album-user', version: 1, user: $state.snapshot(store.user)}, null, 1);
  download(new Blob([data], {type: 'application/json'}), 'lumitake-album-settings.json');
 }
 async function importUser() {
  const [file] = await pickFiles('application/json,.json', false);
  if (!file) return;
  try {
   const data = JSON.parse(await file.text()) as {app?: string; user?: Partial<UserData>};
   if (data.app !== 'lumitake-album-user' || !data.user) throw new Error('format');
   const u = data.user;
   const merge = <T extends {id: string}>(a: T[], b: T[] = []) => [...a, ...b.filter(x => !a.some(y => y.id === x.id))];
   store.user = {...store.user, specs: merge(store.user.specs, u.specs), presets: merge(store.user.presets, u.presets), pinned: merge(store.user.pinned, u.pinned),
    showTemplates: merge(store.user.showTemplates, u.showTemplates), defaults: u.defaults ?? store.user.defaults, studio: store.user.studio || u.studio || ''};
   await store.saveUser();
   store.notify(t('已匯入印廠規格、預設與釘選版型', 'Imported lab specs, presets and pinned designs'));
  } catch {store.notify(t('不是有效的設定檔', 'Not a valid settings file'));}
 }
 async function persist() {
  const ok = await db.askPersistence();
  storage = await db.storageInfo();
  store.notify(ok ? t('瀏覽器會保留這些資料，不會自動清除', 'The browser will keep this data') : t('瀏覽器未同意；建議定期匯出專案套件備份', 'Not granted; export project packages regularly as a backup'));
 }

 const gb = (n: number) => n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`;
 /** "Today 14:32", "Yesterday", "3 days ago", then the date. */
 function when(ms: number): string {
  const d = new Date(ms), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 864e5);
  const locale = ui.lang === 'zh' ? 'zh-TW' : 'en';
  if (days <= 0) return t('今天 ', 'Today ') + d.toLocaleTimeString(locale, {hour: 'numeric', minute: '2-digit'});
  if (days === 1) return t('昨天', 'Yesterday');
  if (days < 7) return t(`${days} 天前`, `${days} days ago`);
  return d.toLocaleDateString(locale, {year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric'});
 }
 const photosLabel = (p: Project) => p.photos.length ? t(`${p.photos.length} 張照片`, `${p.photos.length} photos`) : t('還沒有照片', 'No photos yet');
 /** What a project holds, by kind, for its chips. */
 function made(p: Project): {icon: string; label: string; n: number}[] {
  const n = (k: string) => p.designs.filter(d => d.kind === k).length;
  return [
   {icon: 'album', label: t('相簿', 'Album'), n: n('album')},
   {icon: 'social', label: t('IG 貼文', 'IG post'), n: n('social')},
   {icon: 'card', label: t('卡片', 'Card'), n: n('card')},
   {icon: 'wall', label: t('掛畫', 'Wall art'), n: p.walls.length},
   {icon: 'film', label: t('幻燈片', 'Slideshow'), n: p.shows.length},
  ].filter(k => k.n > 0);
 }
</script>

<svelte:window ondragover={over} ondrop={drop} onkeydown={keydown}/>

{#snippet projectMenu(p: Project)}
 <div class="more-wrap">
  <button class="icon-btn" class:on={menuFor === p.id} onclick={e => {menuUp = e.currentTarget.getBoundingClientRect().bottom > innerHeight - 300; menuFor = menuFor === p.id ? null : p.id;}} aria-expanded={menuFor === p.id} aria-label={t('專案選項', 'Project options') + ' ' + p.name} title={t('專案選項', 'Project options')}><Icon name="more"/></button>
  {#if menuFor === p.id}
   <div class="pop-back" role="presentation" onclick={() => menuFor = null}></div>
   <div class="menu-pop" class:up={menuUp} role="menu">
    <button role="menuitem" onclick={() => addPhotos(p)}><Icon name="images" size={16}/>{t('加入照片…', 'Add photos…')}</button>
    <button role="menuitem" onclick={() => {menuFor = null; renaming = p.id; draft = p.name;}}><Icon name="text" size={16}/>{t('重新命名', 'Rename')}</button>
    <button role="menuitem" onclick={() => duplicate(p)}><Icon name="copy" size={16}/>{t('複製一份', 'Duplicate')}</button>
    <button role="menuitem" onclick={() => exportPackage(p)}><Icon name="export" size={16}/>{t('匯出專案套件…', 'Export package…')}</button>
    <p class="hint">{t('專案套件（.lumialbum）可搬到另一台裝置，或當作備份。', 'A package (.lumialbum) moves the project to another device or keeps it as a backup.')}</p>
    <hr/>
    <button role="menuitem" class="danger" onclick={() => remove(p)}><Icon name="trash" size={16}/>{t('刪除…', 'Delete…')}</button>
   </div>
  {/if}
 </div>
{/snippet}

{#snippet title(p: Project, tag: 'h2' | 'strong')}
 {#if renaming === p.id}
  <input class="rename" bind:value={draft} aria-label={t('專案名稱', 'Project name')} onkeydown={e => {if (e.key === 'Enter') void rename(p); if (e.key === 'Escape') {e.stopPropagation(); renaming = null;}}} onblur={() => rename(p)} {@attach el => {el.focus(); el.select();}}/>
 {:else}<svelte:element this={tag} class="project-name" title={p.name}>{p.name}</svelte:element>{/if}
{/snippet}

<div class="home">
 <header class="home-bar">
  <span class="wordmark"><img src="./album-icon.svg" alt=""/>Lumitake<span>Album</span></span>
  {#if projects.length > 5}
   <div class="search-box home-search"><Icon name="search" size={15}/><input type="search" bind:value={query} placeholder={t('搜尋專案', 'Search projects')} aria-label={t('搜尋專案', 'Search projects')}/></div>
  {/if}
  <nav>
   {#if projects.length}
    <button class="chip ghost" onclick={importPackage} title={t('開啟從其他裝置匯出的 .lumialbum 專案套件', 'Open a .lumialbum package exported on another device')}>{t('開啟專案套件…', 'Open package…')}</button>
    <button class="btn primary" onclick={() => startNew([], '')}>＋ {t('新增專案', 'New project')}</button>
   {/if}
   <button class="icon-btn" class:on={settings} onclick={() => settings = true} aria-label={t('設定', 'Settings')} title={t('設定', 'Settings')}><Icon name="settings"/></button>
  </nav>
 </header>

 <main class="home-main">
  {#if busy}<p class="home-busy" role="status"><span class="spinner"></span>{busy}</p>{/if}
  <Jobs onopen={id => openWith(id)}/>

  {#if loaded && !projects.length}
   <section class="home-welcome" data-testid="first-run">
    <div class="welcome-drop" class:hot={dragging}>
     <Icon name="folder" size={34}/>
     <h1>{t('拖入照片資料夾', 'Drop a photo folder')}</h1>
     <div class="row-buttons">
      <button class="btn primary" onclick={() => choosePhotos(true)}>{t('選擇資料夾…', 'Choose folder…')}</button>
      <button class="btn" onclick={() => startNew([], '')}>＋ {t('新增專案', 'New project')}</button>
      <button class="btn" onclick={importPackage}>{t('開啟專案套件…', 'Open package…')}</button>
     </div>
    </div>
   </section>
  {/if}

  {#if latest && !searching}
   {@const kinds = made(latest)}
   <section class="resume" class:drop={dropOn === latest.id} data-drop={latest.id} aria-label={t('最近編輯', 'Last edited')}>
    <button class="resume-cover" data-n={Math.min(covers[latest.id]?.length ?? 0, 4)} onclick={() => openWith(latest.id)} aria-label={t('開啟', 'Open') + ' ' + latest.name} tabindex="-1">
     {#each covers[latest.id] ?? [] as src (src)}<img {src} alt=""/>{:else}<Icon name="images" size={36}/>{/each}
    </button>
    <div class="resume-body">
     <span class="eyebrow">{t('最近編輯', 'Last edited')}</span>
     {@render title(latest, 'h2')}
     <p class="meta">{photosLabel(latest)} · {t('上次編輯', 'Edited')} {when(latest.updated)}{latest.storeOriginals ? ' · ' + t('含原檔', 'originals stored') : ''}</p>
     <div class="kinds">
      {#each kinds as k (k.icon)}<span class="kind"><Icon name={k.icon} size={14}/>{k.label}{k.n > 1 ? ' × ' + k.n : ''}</span>
      {:else}<span class="kind none">{latest.photos.length ? t('還沒有作品：開啟後選要做什麼', 'Nothing made yet: open it and choose what to make') : t('開啟後先匯入照片', 'Open it and import photos first')}</span>{/each}
     </div>
     <div class="row-buttons">
      <button class="btn primary" onclick={() => openWith(latest.id)}>{t('繼續編輯', 'Continue')}</button>
      <button class="btn" onclick={() => addPhotos(latest)}><Icon name="plus" size={16}/>{t('加入照片…', 'Add photos…')}</button>
      {@render projectMenu(latest)}
     </div>
    </div>
    {#if dropOn === latest.id}<span class="drop-label">{t('放開以加入這個專案', 'Drop to add to this project')}</span>{/if}
   </section>
  {/if}

  {#if projects.length > 1 || searching}
   <section class="projects">
    <div class="projects-head">
     <h2>{searching ? t('搜尋結果', 'Results') : t('其他專案', 'Other projects')} <small>{listed.length}</small></h2>
     {#if listed.length > 1}
      <select class="sort" bind:value={sort} aria-label={t('排序', 'Sort')}>
       <option value="updated">{t('最近編輯', 'Last edited')}</option>
       <option value="created">{t('建立時間', 'Date created')}</option>
       <option value="name">{t('名稱', 'Name')}</option>
      </select>
     {/if}
    </div>
    <div class="project-grid">
     {#each listed as p (p.id)}
      <article class="project-card" class:drop={dropOn === p.id} data-drop={p.id}>
       <button class="project-cover" onclick={() => openWith(p.id)} aria-label={t('開啟', 'Open') + ' ' + p.name}>
        {#if covers[p.id]?.[0]}<img src={covers[p.id][0]} alt=""/>{:else}<Icon name="images" size={28}/>{/if}
        {#if dropOn === p.id}<span class="drop-label">{t('放開以加入', 'Drop to add')}</span>{/if}
       </button>
       <div class="project-info">
        <div>
         {@render title(p, 'strong')}
         <small>{photosLabel(p)} · {when(p.updated)}</small>
        </div>
        {@render projectMenu(p)}
       </div>
      </article>
     {:else}
      <p class="muted">{t(`找不到「${query.trim()}」`, `Nothing matches "${query.trim()}"`)}</p>
     {/each}
    </div>
   </section>
  {/if}
 </main>
 <footer class="home-footer"><button class="home-about" onclick={() => aboutSheet.open = true} title={t('關於、授權與第三方元件', 'About, license and third-party parts')}>Lumitake Album · <span data-testid="build">{buildLabel()}</span> · © {YEAR} {AUTHOR}</button></footer>
</div>

{#if dragging && !dropOn}
 <div class="home-drop" aria-hidden="true"><div><Icon name="folder" size={32}/><span>{creating ? t('放開以加入照片', 'Drop to add the photos') : t('放開以建立新專案', 'Drop to start a new project')}</span></div></div>
{/if}

{#if creating}
 <div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) closeNew();}}>
  <div class="modal new-project" role="dialog" aria-modal="true" aria-labelledby="new-title"><form onsubmit={e => {e.preventDefault(); void create();}}>
   <h2 id="new-title">{t('新增專案', 'New project')}</h2>
   <label class="field">{t('專案名稱', 'Project name')}<input bind:value={name} placeholder={t('例如：海邊婚紗 2026-10-10', 'e.g. Beach wedding 2026-10-10')} {@attach el => el.focus()}/></label>
   <div class="np-photos" class:has={files.length > 0}>
    {#if files.length}
     <div class="np-thumbs">{#each previews as src (src)}<img {src} alt=""/>{/each}{#if !previews.length}<Icon name="images" size={28}/>{/if}</div>
     <div class="np-count">
      <strong>{t(`${files.length} 張照片`, `${files.length} photos`)}</strong>
      <small>{folder ? t(`來自「${folder}」，`, `From "${folder}"; `) : ''}{t('建立後開始匯入', 'imported once it is created')}</small>
     </div>
     <button type="button" class="chip ghost small" onclick={() => setFiles([], '')}>{t('移除', 'Remove')}</button>
    {:else}
     <span class="np-empty"><Icon name="images" size={20}/>{t('照片（也可以之後再加）：把資料夾拖進來，或', 'Photos (or add them later): drop a folder here, or')}</span>
     <div class="row-buttons">
      <button type="button" class="chip" onclick={() => choosePhotos(true)}><Icon name="folder" size={15}/>{t('選擇資料夾…', 'Choose folder…')}</button>
      <button type="button" class="chip" onclick={() => choosePhotos(false)}><Icon name="image" size={15}/>{t('選擇照片…', 'Choose photos…')}</button>
     </div>
    {/if}
   </div>
   {#if files.length}
    <label class="toggle np-ai"><input type="checkbox" bind:checked={toAi} data-testid="np-ai"/> <Icon name="sparkle" size={15}/>{t('建立後交給 AI 排成一本相簿（Claude、ChatGPT、Gemini 等，需要自己的 API key）', 'Hand the photos to AI for an album once created (Claude, ChatGPT, Gemini and others; your own API key)')}</label>
   {/if}
   <label class="toggle"><input type="checkbox" bind:checked={keep}/> {app ? t('把原檔也複製一份到 App 裡', 'Also copy the originals into the app') : t('把原檔也存進此裝置', 'Also store originals on this device')}</label>
   <p class="hint">{#if app}{keep ? t('多佔一份空間，但原始照片之後搬走或刪掉也能匯出印刷檔。', 'Uses space for a second copy, but print export works even if the photos are moved or deleted later.')
     : t('App 只記住原始照片在 Mac 上的位置，不多佔空間；照片搬走或外接硬碟沒接上時，匯出印刷檔前再重新連結。', 'The app remembers where the photos are on your Mac and uses no extra space; if they move or the drive is disconnected, relink them before print export.')}
    {:else}{keep ? t('可以隨時在此裝置（含 iPad）匯出印刷檔，但會佔用較多儲存空間。', 'Print export works any time on this device (including iPad) but uses more storage.')
     : t('只存預覽圖，節省空間；之後匯出印刷檔時，若瀏覽器已關閉過，需要重新選取原始照片資料夾。', 'Only previews are stored to save space; after the browser restarts you relink the original folder before print export.')}{/if}</p>
   <div class="row-buttons end">
    <button type="button" class="btn" onclick={closeNew}>{t('取消', 'Cancel')}</button>
    <button class="btn primary">{t('建立並開啟', 'Create & open')}</button>
   </div>
  </form></div>
 </div>
{/if}

{#if settings}
 <div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) settings = false;}}>
  <div class="modal home-settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">
   <div class="modal-head"><h2 id="settings-title">{t('設定', 'Settings')}</h2><button class="icon-btn" onclick={() => settings = false} aria-label={t('關閉', 'Close')}><Icon name="close"/></button></div>
   <h3>{t('外觀與語言', 'Appearance and language')}</h3>
   <div class="set-row"><span>{t('外觀', 'Appearance')}</span>
    <div class="seg small">
     <button class:on={ui.theme === 'auto'} onclick={() => setTheme('auto')}>{t('自動', 'Auto')}</button>
     <button class:on={ui.theme === 'dark'} onclick={() => setTheme('dark')}>{t('深色', 'Dark')}</button>
     <button class:on={ui.theme === 'light'} onclick={() => setTheme('light')}>{t('淺色', 'Light')}</button>
    </div>
   </div>
   <p class="hint">{t('自動：排版時用深色，首頁跟隨系統。', 'Auto: dark while designing, the home screen follows the system.')}</p>
   <div class="set-row"><span>{t('語言', 'Language')}</span>
    <div class="seg small">
     <button class:on={ui.lang === 'zh'} onclick={() => {if (ui.lang !== 'zh') toggleLang();}}>中文</button>
     <button class:on={ui.lang === 'en'} onclick={() => {if (ui.lang !== 'en') toggleLang();}}>English</button>
    </div>
   </div>
   <h3>{t('工作室', 'Studio')}</h3>
   <label class="field">{t('工作室名稱（用於卡片署名與浮水印）', 'Studio name (for card credits and watermarks)')}<input bind:value={store.user.studio} onchange={() => store.saveUser()}/></label>
   <div class="row-buttons">
    <button class="btn" onclick={exportUser}>{t('備份印廠規格與預設', 'Back up specs & presets')}</button>
    <button class="btn" onclick={importUser}>{t('匯入設定檔', 'Import settings')}</button>
   </div>
   <p class="hint">{t(`已存印廠規格 ${store.user.specs.length} 個 · 排版預設 ${store.user.presets.length} 個 · 釘選版型 ${store.user.pinned.length} 個`, `${store.user.specs.length} lab specs · ${store.user.presets.length} presets · ${store.user.pinned.length} pinned designs`)}</p>
   <h3>{t('儲存空間', 'Storage')}</h3>
   {#if storage}
    <div class="storage">
     <span>{t(`${here()}已使用`, `Used on ${here()}`)} {gb(storage.usage)} / {gb(storage.quota)}</span>
     <progress max={storage.quota || 1} value={storage.usage}></progress>
    </div>
   {/if}
   {#if app}
    <p class="hint">{t('專案存在 App 的資料夾裡（選單「輔助說明 › 資料存放位置」）。要搬到另一台電腦或備份，從專案的「⋯」匯出專案套件。', 'Projects live in the app\'s data folder (Help › Show Data Folder). To move or back up a project, export a package from its ⋯ menu.')}</p>
   {:else}
    {#if storage && !storage.persisted}<button class="chip" onclick={persist}>{t('要求瀏覽器保留資料', 'Ask the browser to keep data')}</button>
    {:else if storage}<p class="hint ok">✓ {t('資料已設為保留', 'Data is persistent')}</p>{/if}
    {#if ipad}<p class="hint">{t('iPad：請從 Safari 分享選單「加入主畫面」使用，資料較不會被清除。', 'iPad: add this page to the Home Screen from the Safari share menu so data is kept.')}</p>{/if}
   {/if}
   <h3>{t('AI 助理', 'AI assistant')}</h3>
   <p class="hint">{t('選擇性功能：選一個 AI 服務（Claude、ChatGPT、Gemini，或 OpenRouter、Grok、Mistral、本機的 Ollama 等 OpenAI 相容服務），填入你自己的 API key，讓 AI 看照片縮圖幫忙「把整個資料夾排成一本相簿」（自動排版 › 交給 AI 排版）和「挑 IG 貼文照片並寫文案」。不設定也能用本機的智慧挑選。', 'Optional: choose an AI service (Claude, ChatGPT, Gemini, or an OpenAI-compatible one such as OpenRouter, Grok, Mistral or a local Ollama) and enter your own API key. The AI looks at thumbnails to lay out a whole folder as an album (Auto design › Hand to AI) and to pick photos and write captions for Instagram posts. Without it the local smart pick works as before.')}</p>
   <div data-testid="settings-ai"><AiSettings full/></div>
   <h3>{t('其他工具', 'Other tools')}</h3>
   <a class="chip" href="./">{t('相框工具：照片加上拍攝資訊邊框', 'Frame tool: add a camera-info border to photos')}</a>
   <h3>{t('關於', 'About')}</h3>
   <button class="chip" onclick={() => {settings = false; aboutSheet.open = true;}}><Icon name="info" size={15}/>{t('關於 Lumitake Album、授權與第三方元件', 'About Lumitake Album, license and third-party parts')}</button>
   <p class="hint">Lumitake Album {buildLabel()}</p>
  </div>
 </div>
{/if}
