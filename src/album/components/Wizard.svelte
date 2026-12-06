<script lang="ts">
 // Auto design wizard: chooses photos, splits them into spreads at natural breaks in the
 // story and lays out every spread. Settings can be saved as presets.
 import {autoDesign, defaultWizard, selectPhotos, sortPhotos, type WizardOptions} from '../autodesign.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {uid} from '../model.ts';
 import {leaves} from '../layout.ts';
 import {thumbUrls} from '../cache.svelte.ts';

 let {onclose}: {onclose: () => void} = $props();
 const design = store.design!;
 const last = (() => {try {return JSON.parse(localStorage.getItem('album-wizard') ?? 'null') as WizardOptions | null;} catch {return null;}})();
 let o = $state<WizardOptions>({...defaultWizard(), ...(last ?? {}), spacing: last?.spacing ?? design.spec.spacing, seed: Math.floor(Math.random() * 1e9)});
 let mode = $state<'replace' | 'append'>(design.spreads.some(s => s.items.length) ? 'append' : 'replace');
 let presetName = $state('');
 const project = store.project!;
 const used = $derived.by(() => {
  const set = new Set<string>();
  if (mode === 'append') for (const s of [...design.spreads, ...(design.cover ? [design.cover] : [])]) for (const it of s.items) if (it.t === 'block') for (const l of leaves(it.root)) set.add(l.photo);
  return set;
 });
 const chosen = $derived(sortPhotos(selectPhotos(project.photos, o.filter, mode === 'append' ? used : new Set()), o.order).filter(p => mode !== 'append' || !used.has(p.id)));
 const estimate = $derived(o.pages > 0 ? o.pages : Math.max(2, Math.ceil(chosen.length / ((o.min + o.max) / 2)) * 2));
 const fixedTooMany = $derived(o.pages > 0 && chosen.length > o.pages / 2 * Math.max(o.min, o.max) * 1.4);

 function run() {
  if (!chosen.length) {store.notify(t('沒有符合條件的照片', 'No photos match these settings')); return;}
  const snapshot = $state.snapshot(o) as WizardOptions;
  try {localStorage.setItem('album-wizard', JSON.stringify(snapshot));} catch {/* optional */}
  const keep = design.spreads.filter(s => s.items.length || s.notes.length);
  const appending = mode === 'append' && keep.length > 0;
  // Appended pages are whole spreads; a closing single page moves to the end of the book.
  const r = autoDesign(project.photos, appending ? {...design.spec, start: 'left'} : design.spec, snapshot, store.aspectOf, store.user.defaults, mode === 'append' ? used : undefined);
  store.edit(() => {
   if (!appending) {design.spreads = r.spreads; if (r.cover) design.cover = r.cover;}
   else {
    const closing = keep[keep.length - 1].kind === 'single' && keep[keep.length - 1].side === 'left' && keep.length > 1 ? keep.pop() : undefined;
    design.spreads = [...keep, ...r.spreads, ...(closing ? [closing] : [])];
    if (r.cover && !design.cover?.items.length) design.cover = r.cover;
   }
  });
  store.spreadIndex = 0; store.view = 'planner';
  store.notify(t(`自動排版完成：${r.spreads.length} 個跨頁，${r.used} 張照片`, `Auto design done: ${r.spreads.length} spreads, ${r.used} photos`), true);
  onclose();
 }
 function savePreset() {
  store.user.presets.push({id: uid(), name: presetName.trim() || t('我的預設', 'My preset'), options: $state.snapshot(o) as WizardOptions, spec: design.spec.id});
  void store.saveUser(); presetName = '';
  store.notify(t('已儲存排版預設', 'Preset saved'));
 }
 function usePreset(id: string) {
  const p = store.user.presets.find(x => x.id === id);
  if (p) o = {...defaultWizard(), ...structuredClone(p.options), seed: Math.floor(Math.random() * 1e9)};
 }
 function deletePreset(id: string) { store.user.presets = store.user.presets.filter(p => p.id !== id); void store.saveUser(); }
 const ratios = [['original', '原比例', 'Original'], ['mixed', '3:2 混排', '3:2 mixed'], ['h32', '3:2 全橫', '3:2 horizontal'], ['v32', '3:2 全直', '3:2 vertical'], ['square', '1:1 方形', '1:1 square']] as const;
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
  <div class="modal-head">
   <h2 id="wizard-title">✦ {t('自動排版精靈', 'Auto design wizard')}</h2>
   <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}>✕</button>
  </div>
  {#if store.user.presets.length}
   <div class="preset-row">
    <select onchange={e => usePreset(e.currentTarget.value)} aria-label={t('套用預設', 'Use preset')}>
     <option value="">{t('套用已存的預設…', 'Use a saved preset…')}</option>
     {#each store.user.presets as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
    </select>
    <details class="manage"><summary>{t('管理', 'Manage')}</summary>{#each store.user.presets as p (p.id)}<div class="tag-row"><span>{p.name}</span><button class="small-btn" onclick={() => deletePreset(p.id)}>✕</button></div>{/each}</details>
   </div>
  {/if}
  <h3>1 · {t('選擇照片', 'Choose photos')}</h3>
  <div class="spec-grid">
   <label class="field">{t('最低星等', 'Minimum rating')}<select bind:value={o.filter.minRating}>{#each [0, 1, 2, 3, 4, 5] as r (r)}<option value={r}>{r ? '★'.repeat(r) + t(' 以上', ' or more') : t('全部照片', 'All photos')}</option>{/each}</select></label>
   <label class="field">{t('章節標籤', 'Chapter tag')}<select bind:value={o.filter.tag}><option value="">{t('不限', 'Any')}</option>{#each project.tags as tg (tg)}<option value={tg}>{tg}</option>{/each}</select></label>
   <label class="toggle"><input type="checkbox" bind:checked={o.filter.favorites}/> {t('只用最愛 ♥', 'Favourites only ♥')}</label>
   <label class="field">{t('排列順序', 'Order')}<select bind:value={o.order}><option value="date">{t('拍攝時間（建議）', 'Capture time (recommended)')}</option><option value="name">{t('檔名', 'File name')}</option><option value="custom">{t('自訂順序（圖池排列）', 'Custom (photo pool order)')}</option></select></label>
  </div>
  <div class="wizard-preview">
   {#each chosen.slice(0, 18) as p (p.id)}{#if thumbUrls[p.id]}<img src={thumbUrls[p.id]} alt=""/>{/if}{/each}
   <span>{chosen.length} {t('張照片', 'photos')}</span>
  </div>
  <h3>2 · {t('版面', 'Layout')}</h3>
  <div class="spec-grid">
   <label class="field">{t('頁數', 'Pages')}<input type="number" min="0" max="200" step="2" bind:value={o.pages}/><em>{o.pages ? '' : t(`0 = 依照片數自動決定（約 ${estimate} 頁）`, `0 = from the photo count (about ${estimate} pages)`)}</em></label>
   <label class="field">{t('每跨頁照片數', 'Photos per spread')}<span class="range-pair"><input type="number" min="1" max="12" bind:value={o.min}/> – <input type="number" min="1" max="16" bind:value={o.max}/></span></label>
   <label class="field">{t('照片比例', 'Photo ratio')}<select bind:value={o.ratio}>{#each ratios as [v, zh, en] (v)}<option value={v}>{t(zh, en)}</option>{/each}</select></label>
   <label class="field">{t('照片間距', 'Spacing')}<input type="number" min="0" max="30" step=".5" bind:value={o.spacing}/> <small>mm</small></label>
  </div>
  <div class="seg style-seg">
   <button class:on={o.style === 'clean'} onclick={() => o.style = 'clean'}><strong>{t('簡潔', 'Clean')}</strong><small>{t('留白、置中、外框貼合照片', 'White space, centred, tight frames')}</small></button>
   <button class:on={o.style === 'bold'} onclick={() => o.style = 'bold'}><strong>{t('大膽', 'Bold')}</strong><small>{t('滿版出血、主圖放大', 'Full bleed, large hero images')}</small></button>
   <button class:on={o.style === 'mixed'} onclick={() => o.style = 'mixed'}><strong>{t('混合', 'Mixed')}</strong><small>{t('兩種風格交錯', 'Alternates both styles')}</small></button>
  </div>
  {#if fixedTooMany}<p class="hint warn">{t('照片數量遠多於固定頁數能容納的量，每頁會很擠；可提高星等門檻或增加頁數。', 'There are far more photos than the fixed page count holds comfortably; raise the rating filter or add pages.')}</p>{/if}
  {#if design.spreads.some(s => s.items.length)}
   <h3>3 · {t('目前相簿已有內容', 'This design already has spreads')}</h3>
   <div class="seg">
    <button class:on={mode === 'append'} onclick={() => mode = 'append'}>{t('接在後面（只用未使用的照片）', 'Append (unused photos only)')}</button>
    <button class:on={mode === 'replace'} onclick={() => mode = 'replace'}>{t('全部重排', 'Replace everything')}</button>
   </div>
  {/if}
  <p class="hint">{t('提示：標記 C 的照片會放封面、M 會成為跨頁主圖、P 會獨佔一個滿版跨頁、同 G 群組的照片會排在同一跨頁。', 'Tip: C photos go on the cover, M becomes the hero of its spread, P gets a full-bleed spread and photos in one G group share a spread.')}</p>
  <div class="modal-actions">
   <form class="pin-row" onsubmit={e => {e.preventDefault(); savePreset();}}><input bind:value={presetName} placeholder={t('預設名稱', 'Preset name')}/><button class="btn">{t('存為預設', 'Save preset')}</button></form>
   <span class="tabs-fill"></span>
   <button class="btn" onclick={onclose}>{t('取消', 'Cancel')}</button>
   <button class="btn primary" onclick={run} disabled={!chosen.length}>✦ {t('開始排版', 'Design it')}</button>
  </div>
 </div>
</div>
