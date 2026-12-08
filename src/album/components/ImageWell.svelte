<script lang="ts">
 // The photos panel on the left: this project's photos (and backgrounds, elements, fonts, rooms or
 // music, depending on what is being made) as a grid to drag from.
 import type {AssetKind, Photo} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {thumbUrls, assetUrls, dropAsset} from '../cache.svelte.ts';
 import {armDrag} from '../drag.svelte.ts';
 import {layoutContext, withGroups} from '../actions.ts';
 import {relayout} from '../timeline.ts';
 import {sortPhotos, spreadPhotos} from '../autodesign.ts';
 import Icon from './Icon.svelte';
 import {importFiles, importing, relinkFiles, missingOriginals, links, keepOriginals} from '../importer.svelte.ts';
 import {hasOriginal, isPhotoFile} from '../images.ts';
 import {readDrop} from '../dropped.ts';
 import {inApp} from '../desktop.ts';
 import {ACCEPT, importAsset, pickFiles} from '../assets.ts';
 import {BUILTIN_ROOMS} from '../rooms.ts';
 import {deleteBlob, blobKey} from '../db.ts';

 type Tab = 'photos' | 'background' | 'decor' | 'font' | 'room' | 'audio';
 let tab = $state<Tab>('photos');
 let filter = $state<'all' | 'unused' | 'used'>('all');
 let minRating = $state(0);
 let favorites = $state(false);
 let tag = $state('');
 let role = $state('');
 let sort = $state<'date' | 'name' | 'custom'>('date');
 let size = $state(104);
 let query = $state('');
 let filters = $state(false);
 /** The note about storing originals was put away for now. */
 let keepHidden = $state(false);
 let anchor = '';
 const usage = $derived(store.usage);
 const mode = $derived(store.wall ? 'wall' : store.show ? 'show' : 'design');
 $effect(() => {if (mode === 'wall' && (tab === 'audio')) tab = 'photos'; if (mode === 'show' && tab === 'room') tab = 'photos';});
 const photos = $derived.by(() => {
  const q = query.trim().toLowerCase();
  const list = (store.project?.photos ?? []).filter((p: Photo) => (!q || p.name.toLowerCase().includes(q)) && p.rating >= minRating && (!favorites || p.favorite) && (!tag || p.tags.includes(tag)) && (!role || p.role === role)
   && (filter === 'all' || (filter === 'unused' ? !usage.get(p.id) : !!usage.get(p.id))));
  return sortPhotos(list, sort);
 });
 const missing = $derived.by(() => {void links.tick; return missingOriginals();});
 const assets = $derived((store.project?.assets ?? []).filter(a => a.kind === tab));
 const swatches = ['#ffffff', '#f7f4ee', '#efe9df', '#e8e3da', '#d9d4cc', '#c9c2b6', '#2b2b2b', '#111111', '#1f2a36', '#2f3b2f', '#5a4a3b', '#8c6e5a', '#b9a189', '#d8c3b0', '#eadbd1', '#c7d3d6'];

 function click(e: MouseEvent, p: Photo) {
  const ids = photos.map(x => x.id);
  if (e.shiftKey && anchor) {
   const a = ids.indexOf(anchor), b = ids.indexOf(p.id);
   store.photoSel = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
  } else if (e.metaKey || e.ctrlKey) {
   store.photoSel = store.photoSel.includes(p.id) ? store.photoSel.filter(x => x !== p.id) : [...store.photoSel, p.id];
   anchor = p.id;
  } else {store.photoSel = [p.id]; anchor = p.id;}
 }
 function down(e: PointerEvent, p: Photo) {
  armDrag(e, () => {
   const ids = store.photoSel.includes(p.id) ? photos.filter(x => store.photoSel.includes(x.id)).map(x => x.id) : [p.id];
   return {photos: withGroups(ids)};
  }, {thumb: thumbUrls[p.id], label: p.name}, {touchAxis: 'horizontal'});
 }
 function downAsset(e: PointerEvent, id: string, kind: string) {
  armDrag(e, () => ({photos: [], asset: {id, kind}}), {thumb: assetUrls[id]});
 }
 async function importPhotosFrom(folder: boolean) {
  const files = await pickFiles('image/*,.heic,.heif', true, folder);
  await importFiles(files.filter(isPhotoFile));
 }
 async function relinkFrom(folder: boolean) { relinkFiles(await pickFiles('image/*,.heic,.heif', true, folder)); }
 async function addAssets(kind: AssetKind) {
  const files = await pickFiles(ACCEPT[kind], true);
  let ok = 0;
  for (const f of files) if (await importAsset(kind, f)) ok++;
  if (files.length) {store.commit(); store.notify(ok === files.length ? t(`已加入 ${ok} 個檔案`, `Added ${ok} file(s)`) : t(`有 ${files.length - ok} 個檔案無法讀取`, `${files.length - ok} file(s) could not be read`));}
 }
 function removeAsset(id: string) {
  const p = store.project!;
  store.edit(() => {p.assets = p.assets.filter(a => a.id !== id);});
  dropAsset(id); void deleteBlob(blobKey(p.id, 'asset', id));
 }
 function setBg(color: string) {
  const s = store.spread;
  if (s) store.edit(() => {s.bg.color = color; delete s.bg.left; delete s.bg.right;});
 }
 async function dropFiles(e: DragEvent) {
  e.preventDefault();
  const files = (await readDrop(e.dataTransfer).files).filter(isPhotoFile);
  if (files.length) void importFiles(files);
 }
 const stars = (n: number) => '★'.repeat(n);
 const filtering = $derived(minRating > 0 || favorites || !!tag || !!role || sort !== 'date');
 /** The selected photos can go straight onto the spread being designed. */
 const target = $derived(mode === 'design' && store.design && !store.pool && store.view === 'designer' ? store.spread : undefined);
 const adding = $derived.by(() => {
  if (!target) return [];
  const on = new Set(spreadPhotos(target));
  return withGroups(store.photoSel).filter(id => !on.has(id));
 });
 function addToSpread() {
  const s = target, d = store.design;
  if (!s || !d || !adding.length) return;
  const ids = [...spreadPhotos(s), ...adding], n = adding.length;
  store.morphSeq++;
  store.edit(() => {relayout(s, ids, layoutContext(), d.spreads.indexOf(s) + 1); store.selection = null;});
  store.notify(t(`已加入 ${n} 張並重新排版`, `Added ${n} photo(s) and laid the spread out again`), true);
 }
</script>

<section class="well" ondragover={e => e.preventDefault()} ondrop={dropFiles} aria-label={t('素材庫', 'Wells')}>
 <div class="well-tabs" role="tablist">
  <button role="tab" aria-selected={tab === 'photos'} class:on={tab === 'photos'} onclick={() => tab = 'photos'}>{t('照片', 'Photos')} <small>{store.project?.photos.length ?? 0}</small></button>
  {#if mode === 'design'}
   <button role="tab" aria-selected={tab === 'background'} class:on={tab === 'background'} onclick={() => tab = 'background'}>{t('背景', 'Backgrounds')}</button>
   <button role="tab" aria-selected={tab === 'decor'} class:on={tab === 'decor'} onclick={() => tab = 'decor'}>{t('元件', 'Elements')}</button>
   <button role="tab" aria-selected={tab === 'font'} class:on={tab === 'font'} onclick={() => tab = 'font'}>{t('字型', 'Fonts')}</button>
  {/if}
  {#if mode === 'wall'}<button role="tab" aria-selected={tab === 'room'} class:on={tab === 'room'} onclick={() => tab = 'room'}>{t('房間', 'Rooms')}</button>{/if}
  {#if mode === 'show'}<button role="tab" aria-selected={tab === 'audio'} class:on={tab === 'audio'} onclick={() => tab = 'audio'}>{t('音樂', 'Music')}</button>{/if}
 </div>
 {#if tab === 'photos'}
  <div class="well-tools">
   <div class="search-box"><Icon name="search" size={15}/><input type="search" bind:value={query} placeholder={t('搜尋檔名', 'Search file names')} aria-label={t('搜尋檔名', 'Search file names')}/></div>
   <div class="well-row">
    <div class="seg small" role="group" aria-label={t('使用狀態', 'Usage')}>
     <button class:on={filter === 'unused'} onclick={() => filter = 'unused'}>{t('未使用', 'Unused')}</button>
     <button class:on={filter === 'used'} onclick={() => filter = 'used'}>{t('已使用', 'Used')}</button>
     <button class:on={filter === 'all'} onclick={() => filter = 'all'}>{t('全部', 'All')}</button>
    </div>
    <button class="icon-btn small" class:on={filters || filtering} onclick={() => filters = !filters} aria-expanded={filters} title={t('篩選與排序', 'Filter and sort')} aria-label={t('篩選與排序', 'Filter and sort')}><Icon name="filter" size={16}/></button>
   </div>
   {#if filters}
    <div class="well-filters">
     <label class="field">{t('星等', 'Rating')}<select bind:value={minRating}>{#each [0, 1, 2, 3, 4, 5] as r (r)}<option value={r}>{r ? '≥ ' + stars(r) : t('任何', 'Any')}</option>{/each}</select></label>
     <label class="field">{t('版位', 'Role')}<select bind:value={role}><option value="">{t('任何', 'Any')}</option><option value="cover">{t('封面', 'Cover')}</option><option value="main">{t('主圖', 'Main')}</option><option value="panorama">{t('全景', 'Panorama')}</option></select></label>
     {#if store.project?.tags.length}<label class="field">{t('標籤', 'Tag')}<select bind:value={tag}><option value="">{t('任何', 'Any')}</option>{#each store.project.tags as tg (tg)}<option value={tg}>{tg}</option>{/each}</select></label>{/if}
     <label class="field">{t('排序', 'Sort')}<select bind:value={sort}><option value="date">{t('拍攝時間', 'Date')}</option><option value="name">{t('檔名', 'Name')}</option><option value="custom">{t('自訂（圖池）', 'Custom (pool)')}</option></select></label>
     <button class="chip ghost" class:on={favorites} onclick={() => favorites = !favorites} aria-pressed={favorites}><Icon name="heart" size={14}/>{t('只看最愛', 'Favourites')}</button>
     <label class="field">{t('縮圖', 'Size')}<input type="range" min="72" max="180" bind:value={size} aria-label={t('縮圖大小', 'Thumbnail size')}/></label>
    </div>
   {/if}
  </div>
 {/if}
 {#if tab === 'photos' && missing > 0 && !store.project?.storeOriginals}
  <div class="relink-bar">
   {#if inApp()}
    <span>{t(`${missing} 張原檔不在原來的位置（可能已搬移、改名或外接硬碟未接上）；排版可繼續，印刷匯出前請重新選取原始資料夾。`, `${missing} originals are no longer where they were imported from (moved, renamed or on a disconnected drive). Design works; relink the folder before print export.`)}</span>
   {:else}
    <span>{t(`${missing} 張原檔在此次開啟後尚未連結；排版可繼續，印刷匯出前請重新選取原始資料夾。`, `${missing} originals are not linked since this session started. Design works; relink the original folder before print export.`)}</span>
   {/if}
   <div class="row-buttons"><button class="chip" onclick={() => relinkFrom(true)}>{t('重新連結資料夾', 'Relink folder')}</button><button class="chip ghost" onclick={() => relinkFrom(false)}>{t('選取檔案', 'Choose files')}</button></div>
  </div>
 {:else if tab === 'photos' && !keepHidden && store.project && !store.project.storeOriginals && store.project.photos.length && missing === 0 && !(inApp() && store.project.photos.every(p => p.path || p.stored))}
  <div class="relink-bar subtle">
   <span>{t('原檔只連結、沒有存進來。之後要在 iPad 匯出，可先存入此裝置。', 'Originals are linked, not stored. To export later on iPad, store them on this device.')}</span>
   <button class="chip ghost small" onclick={keepOriginals}>{t('存入', 'Store')}</button>
   <button class="icon-btn small" onclick={() => keepHidden = true} aria-label={t('隱藏', 'Hide')}><Icon name="close" size={14}/></button>
  </div>
 {/if}
 {#if importing.active}
  <div class="import-progress"><span>{t('匯入中', 'Importing')} {importing.done}/{importing.total}</span><progress max={importing.total} value={importing.done}></progress><button class="chip ghost" onclick={() => importing.cancel = true}>{t('停止', 'Stop')}</button></div>
 {/if}
 <div class="well-grid" class:photos={tab === 'photos'} style:--thumb="{size}px">
  {#if tab === 'photos'}
   {#each photos as p (p.id)}
    {@const used = usage.get(p.id) ?? 0}
    <button class="thumb" class:selected={store.photoSel.includes(p.id)} class:used onclick={e => click(e, p)} ondblclick={() => store.browser = {open: true, photo: p.id}} onpointerdown={e => down(e, p)} title={p.name}>
     {#if thumbUrls[p.id]}<img src={thumbUrls[p.id]} alt={p.name} draggable="false"/>{:else}<span class="thumb-empty"></span>{/if}
     {#if used}<span class="badge used-count" title={t(`已用在 ${used} 個地方`, `Used ${used} time(s)`)}>{used}</span>{/if}
     {#if p.role}<span class="badge role">{p.role === 'cover' ? 'C' : p.role === 'main' ? 'M' : 'P'}</span>{/if}
     {#if p.group}<span class="badge group" style:background="hsl({parseInt(p.group.slice(0, 6), 36) % 360} 60% 50%)">G</span>{/if}
     {#if !hasOriginal(p) && links.tick >= 0}<span class="badge link" title={t('原檔未連結', 'Original not linked')}><Icon name="link" size={11} stroke={2.4}/></span>{/if}
     <span class="meta">{#if p.favorite}<b class="heart">♥</b>{/if}{#if p.rating}<b class="stars">{stars(p.rating)}</b>{/if}</span>
    </button>
   {:else}
    <div class="well-empty">
     {#if store.project?.photos.length}{t('沒有符合篩選的照片', 'No photos match the filters')}
     {:else}<Icon name="images" size={28} stroke={1.4}/><b>{t('先匯入這次拍攝的照片', 'Import this shoot\'s photos')}</b><span>{t('把整個資料夾拖到這裡，或按下方的「匯入」。支援 JPG、PNG、HEIC。', 'Drop the whole folder here or use Import below. JPG, PNG and HEIC are supported.')}</span>{/if}
    </div>
   {/each}
  {:else if tab === 'background'}
   {#each swatches as c (c)}<button class="swatch" style:background={c} onclick={() => setBg(c)} aria-label={c}></button>{/each}
   {#each assets as a (a.id)}
    <div class="asset-thumb" onpointerdown={e => downAsset(e, a.id, 'background')} role="button" tabindex="0" title={a.name}>
     {#if assetUrls[a.id]}<img src={assetUrls[a.id]} alt={a.name} draggable="false"/>{/if}
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}><Icon name="close" size={12}/></button>
    </div>
   {/each}
  {:else if tab === 'decor'}
   {#each assets as a (a.id)}
    <div class="asset-thumb checker" onpointerdown={e => downAsset(e, a.id, 'decor')} role="button" tabindex="0" title={a.name}>
     {#if assetUrls[a.id]}<img src={assetUrls[a.id]} alt={a.name} draggable="false"/>{/if}
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}><Icon name="close" size={12}/></button>
    </div>
   {:else}<div class="well-empty">{t('加入透明背景 PNG（建議長邊 ≤ 1,500 px），再拖到跨頁上。', 'Add transparent PNGs (long edge up to 1,500 px recommended), then drag them onto a spread.')}</div>{/each}
  {:else if tab === 'font'}
   {#each assets as a (a.id)}<div class="font-chip" style:font-family={`"${a.family}"`}>{a.family}<button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}><Icon name="close" size={12}/></button></div>
   {:else}<div class="well-empty">{t('加入 TTF／OTF／WOFF 字型檔，即可在文字工具與匯出中使用，並隨專案保存。', 'Add TTF/OTF/WOFF font files to use them in text and exports; they are saved with the project.')}</div>{/each}
  {:else if tab === 'room'}
   {#each BUILTIN_ROOMS as r (r.id)}
    <button class="room-thumb" onclick={() => {const w = store.wall; if (w) store.edit(() => {w.room = r.id;});}} class:selected={store.wall?.room === r.id}><img src={r.preview} alt="" draggable="false"/><span>{t(r.zh, r.en)}</span></button>
   {/each}
   {#each assets as a (a.id)}
    <div class="room-thumb" class:selected={store.wall?.room === a.id}>
     <button class="room-pick" onclick={() => {const w = store.wall; if (w) store.edit(() => {w.room = a.id;});}}>{#if assetUrls[a.id]}<img src={assetUrls[a.id]} alt="" draggable="false"/>{/if}<span>{a.name}</span></button>
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}><Icon name="close" size={12}/></button>
    </div>
   {/each}
  {:else if tab === 'audio'}
   {#each assets as a (a.id)}
    {@const on = store.show?.music.includes(a.id)}
    <div class="music-chip" class:on>
     <button onclick={() => {const s = store.show; if (s) store.edit(() => {s.music = on ? s.music.filter(x => x !== a.id) : [...s.music, a.id];});}}>{on ? '✓ ' : '＋ '}{a.name}</button>
     <small>{Math.floor((a.duration ?? 0) / 60)}:{String(Math.round((a.duration ?? 0) % 60)).padStart(2, '0')} · {a.bpm} BPM</small>
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}><Icon name="close" size={12}/></button>
    </div>
   {:else}<div class="well-empty">{t('加入你有權使用的音樂（MP3／M4A／WAV），系統會自動偵測節拍。', 'Add music you are licensed to use (MP3/M4A/WAV); beats are detected automatically.')}</div>{/each}
  {/if}
 </div>
 <div class="well-foot">
  {#if tab === 'photos'}
   {#if adding.length}
    <button class="btn primary block" onclick={addToSpread}><Icon name="plus" size={16}/>{t(`加入目前跨頁（${adding.length}）`, `Add to this spread (${adding.length})`)}</button>
   {:else}
    <button class="btn block" onclick={() => importPhotosFrom(true)} disabled={importing.active}><Icon name="folder" size={16}/>{t('匯入資料夾', 'Import folder')}</button>
    <button class="icon-btn" onclick={() => importPhotosFrom(false)} disabled={importing.active} title={t('匯入照片檔', 'Import photo files')} aria-label={t('匯入照片檔', 'Import photo files')}><Icon name="plus"/></button>
   {/if}
  {:else if tab !== 'room'}
   <button class="btn block" onclick={() => addAssets(tab as AssetKind)}><Icon name="plus" size={16}/>{t('加入檔案', 'Add files')}</button>
  {:else}
   <button class="btn block" onclick={() => addAssets('room')}><Icon name="plus" size={16}/>{t('加入房間照片', 'Add a room photo')}</button>
  {/if}
 </div>
</section>
