<script lang="ts">
 import {onMount} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {cached, thumbUrls, image, images} from '../cache.svelte.ts';
 import {sortPhotos} from '../autodesign.ts';
 import {addTag, deleteTag, group, renameTag, setRating, tagKey, toggleFavorite, toggleRole, toggleTag, ungroup} from '../tags.ts';
 import {hasOriginal} from '../images.ts';
 import {links} from '../importer.svelte.ts';
 import type {Photo} from '../model.ts';
 import {live} from '../presenter.svelte.ts';

 type Mode = 'grid' | 'loupe' | 'compare' | 'survey';
 let mode = $state<Mode>(store.browser.photo ? 'loupe' : 'grid');
 let current = $state(store.browser.photo ?? store.photoSel[0] ?? store.project?.photos[0]?.id ?? '');
 let newTag = $state('');
 let editingTag = $state<string | null>(null);
 let tagDraft = $state('');
 const photos = $derived(sortPhotos(store.project?.photos ?? [], 'date'));
 const photo = $derived(store.photo(current));
 const targets = $derived(store.photoSel.length > 1 && store.photoSel.includes(current) ? store.photoSel : current ? [current] : []);
 const usage = $derived(store.usage);

 onMount(() => {
  if (current && !store.photoSel.includes(current)) store.photoSel = [current];
  window.addEventListener('keydown', key, true);
  return () => window.removeEventListener('keydown', key, true);
 });
 function close() { store.browser = {open: false}; }
 function go(d: number) {
  const i = photos.findIndex(p => p.id === current);
  const next = photos[Math.max(0, Math.min(photos.length - 1, i + d))];
  if (next) {current = next.id; store.photoSel = [next.id];}
 }
 function key(e: KeyboardEvent) {
  if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
  if (e.key === 'Escape') {e.preventDefault(); e.stopPropagation(); close(); return;}
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {e.preventDefault(); e.stopPropagation(); go(e.key === 'ArrowDown' && mode === 'grid' ? 6 : 1); return;}
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {e.preventDefault(); e.stopPropagation(); go(e.key === 'ArrowUp' && mode === 'grid' ? -6 : -1); return;}
  if (e.key === ' ') {e.preventDefault(); e.stopPropagation(); mode = mode === 'grid' ? 'loupe' : 'grid'; return;}
  if (tagKey(e, targets)) {e.preventDefault(); e.stopPropagation();}
 }
 function click(e: MouseEvent, p: Photo) {
  if (e.metaKey || e.ctrlKey) store.photoSel = store.photoSel.includes(p.id) ? store.photoSel.filter(x => x !== p.id) : [...store.photoSel, p.id];
  else if (e.shiftKey) {
   const ids = photos.map(x => x.id), a = ids.indexOf(current), b = ids.indexOf(p.id);
   store.photoSel = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
  } else store.photoSel = [p.id];
  current = p.id;
 }
 // Loupe uses the screen proxy; redraw when it arrives.
 let loupe: HTMLCanvasElement | undefined = $state();
 $effect(() => {
  if (!loupe || !photo || mode !== 'loupe') return;
  const img = image('proxy', photo.id);
  if (!cached('proxy', photo.id)) void images.tick;
  const box = loupe.parentElement!.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  const s = Math.min(box.width / photo.width, box.height / photo.height);
  loupe.style.width = `${photo.width * s}px`; loupe.style.height = `${photo.height * s}px`;
  loupe.width = Math.round(photo.width * s * dpr); loupe.height = Math.round(photo.height * s * dpr);
  const ctx = loupe.getContext('2d')!;
  if (img) {ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, loupe.width, loupe.height);}
 });
 const comparePair = $derived(store.photoSel.length >= 2 ? store.photoSel.slice(0, 2) : [current, photos[photos.findIndex(p => p.id === current) + 1]?.id].filter(Boolean));
 const survey = $derived(store.photoSel.length > 1 ? store.photoSel.slice(0, 12) : [current]);
 // The client screen follows the photo or comparison on screen here.
 $effect(() => {live.browser = {mode, current, compare: comparePair, survey};});
 $effect(() => () => {live.browser = undefined;});
 const date = (ms?: number) => ms ? new Date(ms).toLocaleString() : '—';
</script>

<div class="browser" role="dialog" aria-modal="true" aria-label={t('影像瀏覽器', 'Image browser')}>
 <header class="browser-bar">
  <div class="seg">
   {#each [['grid', '▦', '格狀', 'Grid'], ['loupe', '▢', '單張', 'Loupe'], ['compare', '◫', '比較', 'Compare'], ['survey', '⊞', '檢視選取', 'Survey']] as [m, icon, zh, en] (m)}
    <button class:on={mode === m} onclick={() => mode = m as Mode}>{icon} {t(zh, en)}</button>
   {/each}
  </div>
  <span class="muted">{store.photoSel.length > 1 ? t(`已選取 ${store.photoSel.length} 張`, `${store.photoSel.length} selected`) : photo?.name}</span>
  <span class="muted keys">{t('快捷鍵：0–5 星等 · F 最愛 · C 封面 · M 主圖 · P 全景 · G 群組 · U 取消群組 · 空白鍵切換', 'Keys: 0–5 rating · F favourite · C cover · M main · P panorama · G group · U ungroup · Space toggles')}</span>
  <button class="icon-btn" onclick={close} aria-label={t('關閉', 'Close')}>✕</button>
 </header>
 <div class="browser-body">
  <div class="browser-main">
   {#if mode === 'grid'}
    <div class="browser-grid">
     {#each photos as p (p.id)}
      <button class="bthumb" class:current={p.id === current} class:selected={store.photoSel.includes(p.id)} onclick={e => click(e, p)} ondblclick={() => {current = p.id; mode = 'loupe';}}>
       {#if thumbUrls[p.id]}<img src={thumbUrls[p.id]} alt={p.name} loading="lazy"/>{/if}
       <span class="bmeta">{p.favorite ? '♥ ' : ''}{'★'.repeat(p.rating)}{p.role ? ' · ' + p.role[0].toUpperCase() : ''}{p.group ? ' · G' : ''}{usage.get(p.id) ? ' · ×' + usage.get(p.id) : ''}</span>
      </button>
     {/each}
    </div>
   {:else if mode === 'loupe'}
    <div class="loupe"><canvas bind:this={loupe}></canvas>
     <button class="nav prev" onclick={() => go(-1)} aria-label={t('上一張', 'Previous')}>‹</button><button class="nav next" onclick={() => go(1)} aria-label={t('下一張', 'Next')}>›</button></div>
   {:else if mode === 'compare'}
    <div class="compare">{#each comparePair as id (id)}<button class:current={id === current} onclick={() => current = id}>{#if thumbUrls[id]}<img src={thumbUrls[id]} alt=""/>{/if}<span>{store.photo(id)?.name}</span></button>{/each}</div>
   {:else}
    <div class="survey" style:--n={Math.ceil(Math.sqrt(survey.length))}>{#each survey as id (id)}<button class:current={id === current} onclick={() => current = id}>{#if thumbUrls[id]}<img src={thumbUrls[id]} alt=""/>{/if}</button>{/each}</div>
   {/if}
  </div>
  <aside class="tag-panel">
   {#if photo}
    <h3>{t('標籤選項', 'Tag options')}{#if targets.length > 1} <small>({targets.length})</small>{/if}</h3>
    <div class="rating-row">
     <button class="heart-btn" class:on={photo.favorite} onclick={() => toggleFavorite(targets)} aria-label={t('最愛', 'Favourite')}>♥</button>
     {#each [1, 2, 3, 4, 5] as n (n)}<button class="star" class:on={photo.rating >= n} onclick={() => setRating(targets, n)} aria-label={`${n}`}>★</button>{/each}
    </div>
    <h4>{t('排版角色', 'Layout role')}</h4>
    <div class="seg">
     <button class:on={photo.role === 'cover'} onclick={() => toggleRole(targets, 'cover')}>C · {t('封面', 'Cover')}</button>
     <button class:on={photo.role === 'main'} onclick={() => toggleRole(targets, 'main')}>M · {t('主圖', 'Main')}</button>
     <button class:on={photo.role === 'panorama'} onclick={() => toggleRole(targets, 'panorama')}>P · {t('全景', 'Panorama')}</button>
    </div>
    <h4>{t('同跨頁群組', 'Same-spread group')}</h4>
    <div class="row-buttons">
     <button onclick={() => group(store.photoSel)} disabled={store.photoSel.length < 2}>G · {t('綁定選取', 'Group selected')}</button>
     <button onclick={() => ungroup(targets)} disabled={!photo.group}>U · {t('取消', 'Ungroup')}</button>
    </div>
    {#if photo.group}<p class="hint">{t(`與 ${store.project!.photos.filter(p => p.group === photo.group).length - 1} 張照片同組`, `Grouped with ${store.project!.photos.filter(p => p.group === photo.group).length - 1} photo(s)`)}</p>{/if}
    <h4>{t('自訂標籤', 'Custom tags')}</h4>
    <div class="tag-list">
     {#each store.project?.tags ?? [] as tg (tg)}
      <div class="tag-row">
       {#if editingTag === tg}
        <input bind:value={tagDraft} onkeydown={e => {if (e.key === 'Enter') {renameTag(tg, tagDraft); editingTag = null;}}} onblur={() => editingTag = null} {@attach el => el.focus()}/>
       {:else}
        <label><input type="checkbox" checked={targets.every(id => store.photo(id)?.tags.includes(tg))} onchange={() => toggleTag(targets, tg)}/> {tg}</label>
        <button class="small-btn" onclick={() => {editingTag = tg; tagDraft = tg;}} aria-label={t('重新命名', 'Rename')}>✎</button>
        <button class="small-btn" onclick={() => deleteTag(tg)} aria-label={t('刪除', 'Delete')}>✕</button>
       {/if}
      </div>
     {/each}
     <form class="tag-new" onsubmit={e => {e.preventDefault(); addTag(newTag); newTag = '';}}><input bind:value={newTag} placeholder={t('新增章節標籤，例如「迎娶」', 'New chapter tag, e.g. Ceremony')}/><button class="small-btn">＋</button></form>
    </div>
    <h4>{t('資訊', 'Info')}</h4>
    <dl class="info">
     <dt>{t('檔名', 'File')}</dt><dd>{photo.name}</dd>
     <dt>{t('尺寸', 'Size')}</dt><dd>{photo.width} × {photo.height}</dd>
     <dt>{t('拍攝', 'Taken')}</dt><dd>{date(photo.taken)}</dd>
     <dt>{t('原檔', 'Original')}</dt><dd>{links.tick >= 0 && hasOriginal(photo) ? (photo.stored ? t('已存入裝置', 'Stored on device') : t('已連結', 'Linked')) : t('未連結', 'Not linked')}</dd>
     {#if photo.profile}<dt>{t('色彩', 'Colour')}</dt><dd class="warn">{photo.profile} — {t('匯出時轉為 sRGB', 'converted to sRGB on export')}</dd>{/if}
     {#if photo.keywords.length}<dt>{t('關鍵字', 'Keywords')}</dt><dd>{photo.keywords.join(', ')}</dd>{/if}
    </dl>
   {/if}
  </aside>
 </div>
</div>
