<script lang="ts">
 import type {AssetKind, Photo} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {thumbUrls, assetUrls, dropAsset} from '../cache.svelte.ts';
 import {armDrag} from '../drag.svelte.ts';
 import {withGroups} from '../actions.ts';
 import {importFiles, importing, relinkFiles, missingOriginals, links, keepOriginals} from '../importer.svelte.ts';
 import {hasOriginal, isPhotoFile} from '../images.ts';
 import {inApp} from '../desktop.ts';
 import {ACCEPT, importAsset, pickFiles} from '../assets.ts';
 import {sortPhotos} from '../autodesign.ts';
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
 let size = $state(96);
 let anchor = '';
 const usage = $derived(store.usage);
 const mode = $derived(store.wall ? 'wall' : store.show ? 'show' : 'design');
 $effect(() => {if (mode === 'wall' && (tab === 'audio')) tab = 'photos'; if (mode === 'show' && tab === 'room') tab = 'photos';});
 const photos = $derived.by(() => {
  const list = (store.project?.photos ?? []).filter((p: Photo) => p.rating >= minRating && (!favorites || p.favorite) && (!tag || p.tags.includes(tag)) && (!role || p.role === role)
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
  }, {thumb: thumbUrls[p.id], label: p.name});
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
 function dropFiles(e: DragEvent) {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files ?? [])].filter(isPhotoFile);
  if (files.length) void importFiles(files);
 }
 const stars = (n: number) => '★'.repeat(n);
</script>

<section class="well" ondragover={e => e.preventDefault()} ondrop={dropFiles} aria-label={t('素材庫', 'Wells')}>
 <div class="well-tabs" role="tablist">
  <button role="tab" aria-selected={tab === 'photos'} class:on={tab === 'photos'} onclick={() => tab = 'photos'}>{t('影像庫', 'Images')} <small>{store.project?.photos.length ?? 0}</small></button>
  {#if mode === 'design'}
   <button role="tab" aria-selected={tab === 'background'} class:on={tab === 'background'} onclick={() => tab = 'background'}>{t('背景', 'Backgrounds')}</button>
   <button role="tab" aria-selected={tab === 'decor'} class:on={tab === 'decor'} onclick={() => tab = 'decor'}>{t('PNG 元件', 'PNG elements')}</button>
   <button role="tab" aria-selected={tab === 'font'} class:on={tab === 'font'} onclick={() => tab = 'font'}>{t('字型', 'Fonts')}</button>
  {/if}
  {#if mode === 'wall'}<button role="tab" aria-selected={tab === 'room'} class:on={tab === 'room'} onclick={() => tab = 'room'}>{t('房間', 'Rooms')}</button>{/if}
  {#if mode === 'show'}<button role="tab" aria-selected={tab === 'audio'} class:on={tab === 'audio'} onclick={() => tab = 'audio'}>{t('音樂', 'Music')}</button>{/if}
  <span class="tabs-fill"></span>
  {#if tab === 'photos'}
   <div class="well-tools">
    <select bind:value={filter} aria-label={t('使用狀態', 'Usage')}><option value="all">{t('全部', 'All')}</option><option value="unused">{t('未使用', 'Unused')}</option><option value="used">{t('已使用', 'Used')}</option></select>
    <select bind:value={minRating} aria-label={t('星等', 'Rating')}>{#each [0, 1, 2, 3, 4, 5] as r (r)}<option value={r}>{r ? '≥ ' + stars(r) : t('任何星等', 'Any rating')}</option>{/each}</select>
    <button class="chip" class:on={favorites} onclick={() => favorites = !favorites} aria-pressed={favorites}>♥</button>
    <select bind:value={role} aria-label={t('版位', 'Role')}><option value="">{t('任何版位', 'Any role')}</option><option value="cover">{t('封面', 'Cover')}</option><option value="main">{t('主圖', 'Main')}</option><option value="panorama">{t('全景', 'Panorama')}</option></select>
    {#if store.project?.tags.length}<select bind:value={tag} aria-label={t('標籤', 'Tag')}><option value="">{t('任何標籤', 'Any tag')}</option>{#each store.project.tags as tg (tg)}<option value={tg}>{tg}</option>{/each}</select>{/if}
    <select bind:value={sort} aria-label={t('排序', 'Sort')}><option value="date">{t('拍攝時間', 'Date')}</option><option value="name">{t('檔名', 'Name')}</option><option value="custom">{t('自訂（圖池）', 'Custom (pool)')}</option></select>
    <input type="range" min="64" max="160" bind:value={size} aria-label={t('縮圖大小', 'Thumbnail size')}/>
    <button class="chip primary" onclick={() => importPhotosFrom(false)} disabled={importing.active}>＋ {t('匯入照片', 'Import photos')}</button>
    <button class="chip" onclick={() => importPhotosFrom(true)} disabled={importing.active}>{t('匯入資料夾', 'Folder')}</button>
   </div>
  {:else if tab !== 'room'}
   <div class="well-tools"><button class="chip primary" onclick={() => addAssets(tab as AssetKind)}>＋ {t('加入檔案', 'Add files')}</button></div>
  {:else}
   <div class="well-tools"><button class="chip primary" onclick={() => addAssets('room')}>＋ {t('加入客戶房間照片', 'Add client room photo')}</button></div>
  {/if}
 </div>
 {#if tab === 'photos' && missing > 0 && !store.project?.storeOriginals}
  <div class="relink-bar">
   {#if inApp()}
    <span>⚠ {t(`${missing} 張原檔不在原來的位置（可能已搬移、改名或外接硬碟未接上）；排版可繼續，印刷匯出前請重新選取原始資料夾。`, `${missing} originals are no longer where they were imported from (moved, renamed or on a disconnected drive). Design works; relink the folder before print export.`)}</span>
   {:else}
    <span>⚠ {t(`${missing} 張原檔在此次開啟後尚未連結；排版可繼續，印刷匯出前請重新選取原始資料夾。`, `${missing} originals are not linked since this session started. Design works; relink the original folder before print export.`)}</span>
   {/if}
   <button class="chip" onclick={() => relinkFrom(true)}>{t('重新連結資料夾', 'Relink folder')}</button>
   <button class="chip" onclick={() => relinkFrom(false)}>{t('選取檔案', 'Choose files')}</button>
  </div>
 {:else if tab === 'photos' && store.project && !store.project.storeOriginals && store.project.photos.length && missing === 0 && !(inApp() && store.project.photos.every(p => p.path || p.stored))}
  <div class="relink-bar subtle"><span>{t('原檔已連結。若要在其他時間或 iPad 上直接匯出，可將原檔存入此裝置。', 'Originals are linked. To export later without relinking (e.g. on iPad), store them on this device.')}</span><button class="chip" onclick={keepOriginals}>{t('存入此裝置', 'Store on device')}</button></div>
 {/if}
 {#if importing.active}
  <div class="import-progress"><span>{t('匯入中', 'Importing')} {importing.done}/{importing.total}</span><progress max={importing.total} value={importing.done}></progress><button class="chip" onclick={() => importing.cancel = true}>{t('停止', 'Stop')}</button></div>
 {/if}
 <div class="well-strip" style:--thumb="{size}px">
  {#if tab === 'photos'}
   {#each photos as p (p.id)}
    {@const used = usage.get(p.id) ?? 0}
    <button class="thumb" class:selected={store.photoSel.includes(p.id)} class:used onclick={e => click(e, p)} ondblclick={() => store.browser = {open: true, photo: p.id}} onpointerdown={e => down(e, p)} title={p.name}>
     {#if thumbUrls[p.id]}<img src={thumbUrls[p.id]} alt={p.name} draggable="false"/>{:else}<span class="thumb-empty"></span>{/if}
     {#if used}<span class="badge used-count">{used}</span>{/if}
     {#if p.role}<span class="badge role">{p.role === 'cover' ? 'C' : p.role === 'main' ? 'M' : 'P'}</span>{/if}
     {#if p.group}<span class="badge group" style:background="hsl({parseInt(p.group.slice(0, 6), 36) % 360} 60% 50%)">G</span>{/if}
     {#if !hasOriginal(p) && links.tick >= 0}<span class="badge link" title={t('原檔未連結', 'Original not linked')}>⛓</span>{/if}
     <span class="meta">{#if p.favorite}<b class="heart">♥</b>{/if}{#if p.rating}<b class="stars">{stars(p.rating)}</b>{/if}</span>
    </button>
   {:else}
    <div class="well-empty">{#if store.project?.photos.length}{t('沒有符合篩選的照片', 'No photos match the filters')}{:else}{t('拖放照片到這裡，或按「匯入照片」。支援 JPG、PNG、HEIC。', 'Drop photos here or choose Import photos. JPG, PNG and HEIC are supported.')}{/if}</div>
   {/each}
  {:else if tab === 'background'}
   {#each swatches as c (c)}<button class="swatch" style:background={c} onclick={() => setBg(c)} aria-label={c}></button>{/each}
   {#each assets as a (a.id)}
    <div class="asset-thumb" onpointerdown={e => downAsset(e, a.id, 'background')} role="button" tabindex="0" title={a.name}>
     {#if assetUrls[a.id]}<img src={assetUrls[a.id]} alt={a.name} draggable="false"/>{/if}
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}>✕</button>
    </div>
   {/each}
  {:else if tab === 'decor'}
   {#each assets as a (a.id)}
    <div class="asset-thumb checker" onpointerdown={e => downAsset(e, a.id, 'decor')} role="button" tabindex="0" title={a.name}>
     {#if assetUrls[a.id]}<img src={assetUrls[a.id]} alt={a.name} draggable="false"/>{/if}
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}>✕</button>
    </div>
   {:else}<div class="well-empty">{t('加入透明背景 PNG（建議長邊 ≤ 1,500 px），再拖到跨頁上。', 'Add transparent PNGs (long edge up to 1,500 px recommended), then drag them onto a spread.')}</div>{/each}
  {:else if tab === 'font'}
   {#each assets as a (a.id)}<div class="font-chip" style:font-family={`"${a.family}"`}>{a.family}<button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}>✕</button></div>
   {:else}<div class="well-empty">{t('加入 TTF／OTF／WOFF 字型檔，即可在文字工具與匯出中使用，並隨專案保存。', 'Add TTF/OTF/WOFF font files to use them in text and exports; they are saved with the project.')}</div>{/each}
  {:else if tab === 'room'}
   {#each BUILTIN_ROOMS as r (r.id)}
    <button class="room-thumb" onclick={() => {const w = store.wall; if (w) store.edit(() => {w.room = r.id;});}} class:selected={store.wall?.room === r.id}><img src={r.preview} alt="" draggable="false"/><span>{t(r.zh, r.en)}</span></button>
   {/each}
   {#each assets as a (a.id)}
    <div class="room-thumb" class:selected={store.wall?.room === a.id}>
     <button class="room-pick" onclick={() => {const w = store.wall; if (w) store.edit(() => {w.room = a.id;});}}>{#if assetUrls[a.id]}<img src={assetUrls[a.id]} alt="" draggable="false"/>{/if}<span>{a.name}</span></button>
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}>✕</button>
    </div>
   {/each}
  {:else if tab === 'audio'}
   {#each assets as a (a.id)}
    {@const on = store.show?.music.includes(a.id)}
    <div class="music-chip" class:on>
     <button onclick={() => {const s = store.show; if (s) store.edit(() => {s.music = on ? s.music.filter(x => x !== a.id) : [...s.music, a.id];});}}>{on ? '✓ ' : '＋ '}{a.name}</button>
     <small>{Math.floor((a.duration ?? 0) / 60)}:{String(Math.round((a.duration ?? 0) % 60)).padStart(2, '0')} · {a.bpm} BPM</small>
     <button class="asset-del" onclick={() => removeAsset(a.id)} aria-label={t('移除', 'Remove')}>✕</button>
    </div>
   {:else}<div class="well-empty">{t('加入你有權使用的音樂（MP3／M4A／WAV），系統會自動偵測節拍。', 'Add music you are licensed to use (MP3/M4A/WAV); beats are detected automatically.')}</div>{/each}
  {/if}
 </div>
</section>
