<script lang="ts">
 // Project list: create, open, rename, duplicate and delete projects; move them between
 // devices as package files; back up user-level data; check storage.
 import {onMount} from 'svelte';
 import type {Project} from '../model.ts';
 import {uid} from '../model.ts';
 import {store, type UserData} from '../store.svelte.ts';
 import {t, ui, toggleLang, toggleTheme} from '../i18n.svelte.ts';
 import * as db from '../db.ts';
 import {readPackage, writePackage} from '../package.ts';
 import {download} from '../export/files.ts';
 import {buildLabel} from '../diagnostics.ts';
 import {pickFiles} from '../assets.ts';

 let projects = $state<Project[]>([]);
 let covers = $state<Record<string, string>>({});
 let creating = $state(false);
 let name = $state('');
 let keep = $state(false);
 let renaming = $state<string | null>(null);
 let draft = $state('');
 let busy = $state('');
 let storage = $state<{usage: number; quota: number; persisted: boolean} | undefined>();
 let ipad = $state(false);

 onMount(() => {
  ipad = /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  keep = ipad;
  void refresh();
  return () => {for (const u of Object.values(covers)) URL.revokeObjectURL(u);};
 });
 async function refresh() {
  projects = (await db.listProjects().catch(() => [])).sort((a, b) => b.updated - a.updated);
  storage = await db.storageInfo().catch(() => undefined);
  for (const p of projects) {
   if (covers[p.id]) continue;
   const first = p.photos.find(ph => ph.role === 'cover') ?? p.photos.slice().sort((a, b) => b.rating - a.rating)[0];
   const blob = first ? await db.getBlob(db.blobKey(p.id, 'thumb', first.id)).catch(() => undefined) : undefined;
   if (blob) covers[p.id] = URL.createObjectURL(blob);
  }
 }
 async function create() {
  const id = await store.create(name.trim() || t('未命名專案', 'Untitled project'), keep);
  creating = false; name = '';
  await store.open(id);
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
  if (!confirm(t(`確定刪除「${p.name}」？專案內的照片預覽、相簿與存在此裝置的原檔都會刪除（電腦上的原始照片不受影響）。`, `Delete "${p.name}"? Its previews, designs and any originals stored on this device are removed (photos on your disk are not touched).`))) return;
  await db.deleteProject(p.id);
  if (covers[p.id]) {URL.revokeObjectURL(covers[p.id]); delete covers[p.id];}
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
  busy = t('複製中…', 'Duplicating…');
  try {await copyProject(p, await db.blobsWithPrefix(p.id + '/'), `${p.name} - ${t('副本', 'Copy')}`); await refresh();}
  catch {store.notify(t('複製失敗：裝置空間可能不足', 'Could not duplicate: storage may be full'));}
  finally {busy = '';}
 }
 async function exportPackage(p: Project) {
  busy = t('打包中…', 'Packing…');
  try {
   const blobs = (await db.blobsWithPrefix(p.id + '/')).map(([key, blob]) => ({key: key.slice(key.indexOf('/') + 1), blob}));
   download(writePackage($state.snapshot(p) as Project, blobs), `${p.name.replace(/[\\/:*?"<>|]+/g, '-')}.lumialbum`);
   if (!p.storeOriginals) store.notify(t('套件不含原檔；在另一台裝置匯出印刷檔前需重新連結原始照片。', 'The package has no originals; relink the original photos on the other device before print export.'));
  } finally {busy = '';}
 }
 async function importPackage() {
  const [file] = await pickFiles('.lumialbum,application/octet-stream', false);
  if (!file) return;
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
 const date = (ms: number) => new Date(ms).toLocaleDateString(ui.lang === 'zh' ? 'zh-TW' : 'en', {year: 'numeric', month: 'short', day: 'numeric'});
</script>

<div class="home">
 <header class="home-bar">
  <a class="wordmark" href="./"><img src="./album-icon.svg" alt=""/>Lumitake<span>Album</span></a>
  <nav>
   <a class="chip" href="./">{t('相框工具', 'Frame tool')}</a>
   <button class="chip" onclick={toggleLang}>{ui.lang === 'zh' ? 'EN' : '中文'}</button>
   <button class="chip" onclick={toggleTheme} aria-label={t('切換深色模式', 'Toggle dark mode')}>{ui.dark ? '☀' : '☾'}</button>
  </nav>
 </header>
 <main class="home-main">
  <section class="home-hero">
   <h1>{t('相簿、IG 貼文、掛畫、卡片與幻燈片，一個專案完成', 'Albums, Instagram posts, wall art, cards and slideshows in one project')}</h1>
   <p>{t('照片只在你的瀏覽器裡處理，不會上傳。匯入照片 → 自動排版 → 微調 → 匯出 300 DPI 印刷檔。', 'Photos are processed in your browser and never uploaded. Import → auto design → refine → export 300 DPI print files.')}</p>
   <div class="row-buttons">
    <button class="btn primary" onclick={() => creating = true}>＋ {t('新增專案', 'New project')}</button>
    <button class="btn" onclick={importPackage}>{t('開啟專案套件…', 'Open package…')}</button>
   </div>
  </section>
  {#if creating}
   <form class="new-project" onsubmit={e => {e.preventDefault(); void create();}}>
    <label class="field">{t('專案名稱（例如人名或主題＋日期）', 'Project name (e.g. names or subject and date)')}<input bind:value={name} placeholder={t('王小明與陳小華 2026-10-10', 'Alex & Sam 2026-10-10')} {@attach el => el.focus()}/></label>
    <label class="toggle"><input type="checkbox" bind:checked={keep}/> {t('把原檔也存進此裝置', 'Also store originals on this device')}</label>
    <p class="hint">{keep ? t('可以隨時在此裝置（含 iPad）匯出印刷檔，但會佔用較多儲存空間。', 'Print export works any time on this device (including iPad) but uses more storage.')
     : t('只存預覽圖，節省空間；之後匯出印刷檔時，若瀏覽器已關閉過，需要重新選取原始照片資料夾。', 'Only previews are stored to save space; after the browser restarts you relink the original folder before print export.')}</p>
    <div class="row-buttons"><button class="btn primary">{t('建立並開啟', 'Create & open')}</button><button type="button" class="btn" onclick={() => creating = false}>{t('取消', 'Cancel')}</button></div>
   </form>
  {/if}
  {#if busy}<p class="hint">{busy}</p>{/if}
  <section class="project-grid">
   {#each projects as p (p.id)}
    <article class="project-card">
     <button class="project-cover" onclick={() => store.open(p.id)} aria-label={t('開啟', 'Open') + ' ' + p.name}>
      {#if covers[p.id]}<img src={covers[p.id]} alt=""/>{:else}<span>✦</span>{/if}
     </button>
     <div class="project-info">
      {#if renaming === p.id}
       <input bind:value={draft} onkeydown={e => {if (e.key === 'Enter') void rename(p); if (e.key === 'Escape') renaming = null;}} onblur={() => rename(p)} {@attach el => el.focus()}/>
      {:else}<strong>{p.name}</strong>{/if}
      <small>{p.photos.length} {t('張照片', 'photos')} · {p.designs.length + p.walls.length + p.shows.length} {t('個作品', 'items')} · {date(p.updated)}{p.storeOriginals ? ' · ' + t('含原檔', 'originals stored') : ''}</small>
     </div>
     <div class="project-actions">
      <button class="small-btn" onclick={() => {renaming = p.id; draft = p.name;}} title={t('重新命名', 'Rename')}>✎</button>
      <button class="small-btn" onclick={() => duplicate(p)} title={t('複製專案', 'Duplicate')}>⧉</button>
      <button class="small-btn" onclick={() => exportPackage(p)} title={t('匯出專案套件（搬到其他裝置或備份）', 'Export package (move or back up)')}>⇩</button>
      <button class="small-btn danger" onclick={() => remove(p)} title={t('刪除', 'Delete')}>✕</button>
     </div>
    </article>
   {:else}
    {#if !creating}
     <div class="first-run" data-testid="first-run">
      <h2>{t('第一次使用？三步就能做好', 'New here? Three steps')}</h2>
      <ol>
       <li><b>{t('新增專案', 'New project')}</b><span>{t('一次拍攝一個專案，名稱寫人名或主題和日期就好。', 'One per shoot; name it with the names or subject and the date.')}</span></li>
       <li><b>{t('匯入照片', 'Import photos')}</b><span>{t('選整個資料夾，照片只在這台裝置處理，不會上傳。', 'Choose the whole folder; photos stay on this device.')}</span></li>
       <li><b>{t('選要做什麼', 'Choose what to make')}</b><span>{t('相簿、IG 貼文、卡片、掛畫或幻燈片，自動排好再微調。', 'An album, Instagram post, card, wall art or slideshow: laid out for you, then refine.')}</span></li>
      </ol>
      <button class="btn primary" onclick={() => creating = true}>＋ {t('新增第一個專案', 'Start the first project')}</button>
     </div>
    {/if}
   {/each}
  </section>
  <section class="home-settings">
   <h2>{t('工作室設定', 'Studio settings')}</h2>
   <label class="field">{t('工作室名稱（用於卡片署名與浮水印）', 'Studio name (for card credits and watermarks)')}<input bind:value={store.user.studio} onchange={() => store.saveUser()}/></label>
   <div class="row-buttons">
    <button class="btn" onclick={exportUser}>{t('備份印廠規格與預設', 'Back up specs & presets')}</button>
    <button class="btn" onclick={importUser}>{t('匯入設定檔', 'Import settings')}</button>
   </div>
   <p class="hint">{t(`已存印廠規格 ${store.user.specs.length} 個 · 排版預設 ${store.user.presets.length} 個 · 釘選版型 ${store.user.pinned.length} 個`, `${store.user.specs.length} lab specs · ${store.user.presets.length} presets · ${store.user.pinned.length} pinned designs`)}</p>
   {#if storage}
    <div class="storage">
     <span>{t('此裝置已使用', 'Used on this device')} {gb(storage.usage)} / {gb(storage.quota)}</span>
     <progress max={storage.quota || 1} value={storage.usage}></progress>
     {#if !storage.persisted}<button class="chip" onclick={persist}>{t('要求瀏覽器保留資料', 'Ask the browser to keep data')}</button>{:else}<span class="ok">✓ {t('資料已設為保留', 'Data is persistent')}</span>{/if}
    </div>
   {/if}
   {#if ipad}<p class="hint">{t('iPad：請從 Safari 分享選單「加入主畫面」使用，資料較不會被清除。', 'iPad: add this page to the Home Screen from the Safari share menu so data is kept.')}</p>{/if}
  </section>
 </main>
 <footer class="home-footer">{t('Lumitake Album · 所有處理都在本機完成', 'Lumitake Album · everything runs on this device')} · <span data-testid="build">{buildLabel()}</span></footer>
</div>
