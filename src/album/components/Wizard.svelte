<script lang="ts">
 // Auto design, kept simple: choose a look, let the smart pick choose and order the photos (the
 // best of each moment, near-duplicates left out, the whole day covered), check them at a glance
 // and click any photo to add or leave it out. The finer settings fold away. Or hand the photos to
 // the AI service chosen in Settings (Claude, ChatGPT, Gemini or another), which edits the whole
 // book (which photos, their order, what shares a spread and what leads it) from thumbnails, with
 // the user's own key; the layout engine then draws the pages.
 import {onDestroy, untrack} from 'svelte';
 import {autoDesign, defaultWizard, designFromPlan, perSpread, presetStyle, selectPhotos, smartCount, sortPhotos, type AutoResult, type Style, type WizardOptions} from '../autodesign.ts';
 import {store} from '../store.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {uid, type Photo} from '../model.ts';
 import {leaves} from '../layout.ts';
 import {thumbUrls} from '../cache.svelte.ts';
 import {pickLocal, type PhotoFeatures, type PickResult} from '../social.ts';
 import {featuresFor} from '../post.ts';
 import {thumbBlob} from '../cache.svelte.ts';
 import {importing} from '../importer.svelte.ts';
 import {AiError, aiAlbum, aiConfig, aiName, aiReady, ALBUM_SHORTLIST} from '../ai.ts';
 import SpaceControl from './SpaceControl.svelte';
 import AiSettings from './AiSettings.svelte';
 import Icon from './Icon.svelte';

 let {onclose, ai = false}: {onclose: () => void; ai?: boolean} = $props();
 const design = store.design!;
 const last = (() => {try {return JSON.parse(localStorage.getItem('album-wizard') ?? 'null') as (WizardOptions & {source?: Source}) | null;} catch {return null;}})();
 type Source = 'smart' | 'all' | 'selected' | 'ai';
 let o = $state<WizardOptions>({...defaultWizard(), ...(last ?? {}), spacing: last?.spacing ?? design.spec.spacing, seed: Math.floor(Math.random() * 1e9)});
 // svelte-ignore state_referenced_locally
 let source = $state<Source>(ai ? 'ai' : store.photoSel.length > 1 ? 'selected' : last?.source === 'all' ? 'all' : 'smart');
 let mode = $state<'replace' | 'append'>(design.spreads.some(s => s.items.length) ? 'append' : 'replace');
 let presetName = $state('');
 let more = $state(false);
 const project = store.project!;
 const used = $derived.by(() => {
  const set = new Set<string>();
  if (mode === 'append') for (const s of [...design.spreads, ...(design.cover ? [design.cover] : [])]) for (const it of s.items) if (it.t === 'block') for (const l of leaves(it.root)) set.add(l.photo);
  return set;
 });
 /** Photos the settings allow, in time order. */
 const pool = $derived(sortPhotos(selectPhotos(project.photos, o.filter, mode === 'append' ? used : new Set()), 'date').filter(p => mode !== 'append' || !used.has(p.id)));
 const per = $derived(perSpread(o));
 const autoPages = $derived(o.pages <= 0);
 const want = $derived(autoPages ? smartCount(pool.length, o.style) : Math.max(1, Math.round(o.pages / 2 * per)));

 // ---- The smart pick ----
 let features = $state.raw<Map<string, PhotoFeatures> | null>(null);
 let analysing = $state('');
 let pick = $state.raw<PickResult | null>(null);
 // Photos are measured once they are all in (again after an import that was still running).
 $effect(() => {
  if (importing.active) return;
  void project.photos.length;
  untrack(() => void featuresFor(project.photos, (d, n) => {analysing = t(`正在看照片 ${d}/${n}…`, `Looking at photos ${d}/${n}…`);}).then(f => {features = f; analysing = '';}));
 });
 // Picking runs a moment after the settings settle, so dragging a slider stays smooth. For the AI,
 // the local pick shortlists a pool too big to send.
 $effect(() => {
  const f = features, list = pool, seed = o.seed;
  const count = source === 'ai' ? Math.min(list.length, ALBUM_SHORTLIST) : want;
  if (!f || (source !== 'smart' && source !== 'ai')) return;
  const timer = setTimeout(() => {pick = pickLocal({pool: list, count, style: 'editorial', features: f, seed, lang: ui.lang}, store.aspectOf);}, 120);
  return () => clearTimeout(timer);
 });
 /** Photos added or left out by hand; they win over the pick. */
 let added = $state<string[]>([]), removed = $state<string[]>([]);
 const time = (p: Photo) => p.taken ?? p.modified;
 const chosen = $derived.by((): Photo[] => {
  let base: Photo[];
  if (source === 'ai' && pool.length <= ALBUM_SHORTLIST) base = sortPhotos(pool, 'date');
  else if (source === 'smart' || source === 'ai') base = (pick?.ids ?? []).map(id => store.photo(id)).filter((p): p is Photo => !!p && pool.includes(p));
  else if (source === 'selected') {const set = new Set(store.photoSel); base = sortPhotos(pool.filter(p => set.has(p.id)), o.order);}
  else base = sortPhotos(pool, o.order);
  const out = new Set(removed);
  const list = base.filter(p => !out.has(p.id));
  // Photos added by hand go where their capture time puts them (after the opening photo).
  for (const id of added) {
   const p = store.photo(id);
   if (!p || list.includes(p) || !pool.includes(p)) continue;
   let at = list.findIndex((q, i) => i > 0 && time(q) > time(p));
   if (at < 0) at = list.length;
   list.splice(Math.max(1, Math.min(at, list.length)), 0, p);
  }
  return list;
 });
 const position = $derived(new Map(chosen.map((p, i) => [p.id, i + 1])));
 const pages = $derived(autoPages ? Math.max(2, Math.ceil(chosen.length / per) * 2) : o.pages);
 function toggle(p: Photo) {
  if (position.has(p.id)) {added = added.filter(id => id !== p.id); if (!removed.includes(p.id)) removed = [...removed, p.id];}
  else {removed = removed.filter(id => id !== p.id); if (!added.includes(p.id)) added = [...added, p.id];}
 }
 function repick() { o.seed = Math.floor(Math.random() * 1e9); added = []; removed = []; }
 const reason = (p: Photo) => pick?.reasons[p.id] ?? '';
 /** Only chosen photos, or every photo the settings allow (chosen ones lit). */
 let showAll = $state(false);
 const shown = $derived(showAll ? pool : chosen);

 const styles: {id: Style; zh: string; en: string; dzh: string; den: string}[] = [
  {id: 'minimal', zh: '極簡留白', en: 'Minimal', dzh: '每個跨頁一兩張，大量留白、整張跨兩頁、滿版配空白頁', den: 'One or two photos a spread: white space, one photo across both pages, full bleed beside a white page'},
  {id: 'magazine', zh: '雜誌感', en: 'Magazine', dzh: '每個跨頁約三張，像精選的 IG 輪播，仍有呼吸感', den: 'About three photos a spread, like a curated carousel, still airy'},
  {id: 'mixed', zh: '經典滿頁', en: 'Classic', dzh: '每個跨頁四到六張，照片多時用', den: 'Four to six photos a spread, for many photos'},
 ];
 const classic = $derived(!presetStyle(o.style));

 /** Puts a designed book into the album, replacing it or appending to it. */
 function apply(r: AutoResult, appending: boolean, keep: typeof design.spreads) {
  store.edit(() => {
   if (!appending) {design.spreads = r.spreads; if (r.cover) design.cover = r.cover;}
   else {
    // Appended pages are whole spreads; a closing single page moves to the end of the book.
    const closing = keep[keep.length - 1].kind === 'single' && keep[keep.length - 1].side === 'left' && keep.length > 1 ? keep.pop() : undefined;
    design.spreads = [...keep, ...r.spreads, ...(closing ? [closing] : [])];
    if (r.cover && !design.cover?.items.length) design.cover = r.cover;
   }
  });
  store.spreadIndex = 0; store.view = 'planner';
 }
 function remember(snapshot: WizardOptions) {
  try {localStorage.setItem('album-wizard', JSON.stringify({...snapshot, source: source === 'ai' ? 'smart' : source}));} catch {/* optional */}
 }
 function run() {
  if (source === 'ai') {void runAi(); return;}
  if (!chosen.length) {store.notify(t('沒有選到照片', 'No photos are chosen')); return;}
  const snapshot = $state.snapshot(o) as WizardOptions;
  remember(snapshot);
  const keep = design.spreads.filter(s => s.items.length || s.notes.length);
  const appending = mode === 'append' && keep.length > 0;
  // The smart pick and hand choices go in as they are; the options keep the page count.
  const r = autoDesign(project.photos, appending ? {...design.spec, start: 'left'} : design.spec, {...snapshot, pages: autoPages ? 0 : o.pages}, store.aspectOf, store.user.defaults, mode === 'append' ? used : undefined, $state.snapshot(chosen) as Photo[]);
  apply(r, appending, keep);
  store.notify(t(`自動排版完成：${r.spreads.length} 個跨頁，${r.used} 張照片`, `Auto design done: ${r.spreads.length} spreads, ${r.used} photos`), true);
  onclose();
 }

 // ---- The AI service ----
 /** Re-read when the settings box changes the service, the key or the consent. */
 let ready = $state(aiReady());
 let service = $state(aiName());
 let brief = $state('');
 let asking = $state(''), failed = $state('');
 let controller: AbortController | undefined;
 onDestroy(() => controller?.abort());
 async function runAi() {
  if (!chosen.length || asking) return;
  const snapshot = $state.snapshot(o) as WizardOptions;
  remember(snapshot);
  const keep = design.spreads.filter(s => s.items.length || s.notes.length);
  const appending = mode === 'append' && keep.length > 0;
  const spec = appending ? {...design.spec, start: 'left' as const} : design.spec;
  const [min, max] = presetStyle(o.style) ? (o.style === 'minimal' ? [1, 3] : [2, 5]) : [Math.min(o.min, o.max), Math.max(o.min, o.max)];
  failed = ''; asking = t('正在準備縮圖…', 'Preparing thumbnails…');
  controller = new AbortController();
  try {
   const plan = await aiAlbum({
    config: aiConfig(), aspectOf: store.aspectOf, thumb: thumbBlob, photos: $state.snapshot(chosen) as Photo[], signal: controller.signal,
    onstatus: text => {asking = text;},
    req: {count: Math.min(want, chosen.length), look: o.style, min, max, singles: spec.start === 'right', cover: !!spec.cover && !appending, brief, lang: ui.lang},
   });
   const photo = (id: string) => store.photo(id);
   const r = designFromPlan({
    spreads: plan.spreads.map(s => ({photos: s.ids.map(photo).filter((p): p is Photo => !!p), lead: s.lead})),
    cover: plan.cover ? photo(plan.cover) : undefined,
   }, spec, snapshot, store.aspectOf, store.user.defaults);
   apply(r, appending, keep);
   // The album takes the AI's title while it still has the name it was created with.
   if (plan.title && [t('主相簿', 'Main album'), '主相簿', 'Main album'].includes(design.name)) store.edit(() => {design.name = plan.title;});
   store.notify(t(`AI 排版完成${plan.title ? `「${plan.title}」` : ''}：${r.spreads.length} 個跨頁，${r.used} 張照片（從 ${chosen.length} 張中挑選）`, `AI design done${plan.title ? ` "${plan.title}"` : ''}: ${r.spreads.length} spreads, ${r.used} of ${chosen.length} photos`), true);
   asking = '';
   onclose();
  } catch (e) {
   asking = '';
   if (controller?.signal.aborted) return;
   failed = e instanceof AiError ? e.message : t('AI 排版失敗，請再試一次，或改用本機的智慧挑選。', 'AI design failed; try again, or use the local smart pick.');
  }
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

{#snippet look(id: Style)}
 <svg viewBox="0 0 64 30" aria-hidden="true">
  <rect class="page" x="1" y="1" width="62" height="28"/><line class="fold" x1="32" y1="1" x2="32" y2="29"/>
  {#if id === 'minimal'}<rect class="ph" x="11" y="6" width="42" height="18"/>
  {:else if id === 'magazine'}<rect class="ph" x="5" y="5" width="22" height="20"/><rect class="ph" x="37" y="4" width="22" height="10"/><rect class="ph" x="37" y="16" width="22" height="10"/>
  {:else}{#each [[3, 3], [17, 3], [3, 16], [17, 16], [35, 3], [49, 3], [35, 16], [49, 16]] as [x, y] (x * 100 + y)}<rect class="ph" x={x} y={y} width="12" height="11"/>{/each}{/if}
 </svg>
{/snippet}

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal wide wizard" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
  <div class="modal-head">
   <h2 id="wizard-title">{t('自動排版', 'Auto design')}</h2>
   <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}><Icon name="close"/></button>
  </div>

  <div class="wiz-styles" role="radiogroup" aria-label={t('風格', 'Look')}>
   {#each styles as s (s.id)}
    <button class="wiz-style" class:on={o.style === s.id || (s.id === 'mixed' && classic)} role="radio" aria-checked={o.style === s.id || (s.id === 'mixed' && classic)} onclick={() => o.style = s.id} data-testid="wiz-style-{s.id}">
     {@render look(s.id)}<strong>{t(s.zh, s.en)}</strong><small>{t(s.dzh, s.den)}</small>
    </button>
   {/each}
  </div>

  <SpaceControl bind:value={o.space} hint={classic ? t('照片與頁緣的距離', 'How far photos keep from the page edge') : t('緊密時照片放大、寬鬆時縮小，滿版照片不受影響', 'Tight makes photos larger, airy smaller; full-bleed photos stay as they are')}/>

  <div class="wiz-row">
   <div class="seg" role="group" aria-label={t('照片', 'Photos')}>
    <button class:on={source === 'smart'} onclick={() => source = 'smart'} data-testid="wiz-smart">✦ {t('智慧挑選', 'Smart pick')}</button>
    <button class:on={source === 'all'} onclick={() => source = 'all'}>{t('全部照片', 'All photos')}</button>
    {#if store.photoSel.length}<button class:on={source === 'selected'} onclick={() => source = 'selected'}>{t(`選取的 ${store.photoSel.length} 張`, `${store.photoSel.length} selected`)}</button>{/if}
    <button class:on={source === 'ai'} onclick={() => source = 'ai'} data-testid="wiz-ai" title={t(`由 AI（${service}）看縮圖，決定用哪些照片、順序、哪幾張放同一個跨頁`, `The AI (${service}) looks at thumbnails and decides which photos, their order and what shares a spread`)}><Icon name="sparkle" size={14}/>{t('交給 AI 排版', 'Hand to AI')}</button>
   </div>
   <label class="wiz-pages">{t('頁數', 'Pages')}
    <input type="range" min="0" max="120" step="2" bind:value={o.pages} aria-label={t('頁數', 'Pages')}/>
    <b>{autoPages ? t(`自動（約 ${pages} 頁）`, `Auto (about ${pages})`) : t(`${o.pages} 頁`, `${o.pages} pages`)}</b>
   </label>
  </div>
  <p class="hint">
   {#if source === 'ai'}
    {analysing || (importing.active ? t(`照片還在匯入（${importing.done}/${importing.total}），完成後就可以開始。`, `Photos are still importing (${importing.done}/${importing.total}); you can start once it finishes.`)
     : t(`${service} 會看下面 ${chosen.length} 張照片的縮圖${pool.length > chosen.length ? `（從 ${pool.length} 張裡先由本機挑出）` : ''}，像相簿編輯一樣決定用哪些、順序、哪幾張放同一個跨頁、誰當主角，再由排版引擎排出版面。點照片可以先拿掉不要給 AI 看的。`, `${service} looks at the thumbnails of the ${chosen.length} photos below${pool.length > chosen.length ? ` (shortlisted here from ${pool.length})` : ''} and edits the book like a picture editor: which photos, their order, what shares a spread and what leads it. The layout engine then draws the pages. Click a photo to keep it from the AI.`))}
   {:else if source === 'smart'}
    {analysing || t(`從 ${pool.length} 張裡挑出 ${chosen.length} 張：每個時段最好的、相似的連拍只留一張，第一張當開場、當天後段的直幅收尾。點照片可以加入或拿掉。`, `${chosen.length} of ${pool.length} photos: the best of each part of the day, one of each burst, a strong opener and a late portrait to close. Click a photo to add or leave it out.`)}
   {:else}
    {t(`用 ${chosen.length} 張照片，依${o.order === 'date' ? '拍攝時間' : o.order === 'name' ? '檔名' : '圖池順序'}排列。點照片可以拿掉。`, `${chosen.length} photos in ${o.order === 'date' ? 'capture' : o.order === 'name' ? 'file name' : 'pool'} order. Click a photo to leave it out.`)}
   {/if}
  </p>

  <div class="wiz-photos" data-testid="wiz-photos">
   {#each shown as p (p.id)}
    {@const n = position.get(p.id)}
    <button class="wiz-photo" class:off={!n} onclick={() => toggle(p)} title={n ? (reason(p) || t('點一下拿掉', 'Click to leave out')) : t('點一下加入', 'Click to add')}>
     {#if thumbUrls[p.id]}<img src={thumbUrls[p.id]} alt=""/>{/if}
     {#if n && source !== 'ai'}<span class="wiz-num">{n}</span>{/if}
    </button>
   {:else}
    <p class="hint">{analysing || t('沒有符合條件的照片。', 'No photos match.')}</p>
   {/each}
  </div>
  <div class="wiz-row small">
   <label class="toggle"><input type="checkbox" bind:checked={showAll}/> {t('也顯示沒選到的照片', 'Show photos not chosen too')}</label>
   <span class="tabs-fill"></span>
   {#if source === 'smart' || (source === 'ai' && pool.length > chosen.length)}<button class="chip ghost" onclick={repick}><Icon name="sparkle" size={14}/>{t('重新挑選', 'Pick again')}</button>{/if}
   {#if added.length || removed.length}<button class="chip ghost" onclick={() => {added = []; removed = [];}}>{t('還原手動調整', 'Undo my changes')}</button>{/if}
  </div>

  {#if source === 'ai'}
   <div class="wiz-ai" data-testid="wiz-ai-panel">
    <label class="field">{t('想要的感覺（可不填）', 'What you have in mind (optional)')}
     <textarea rows="2" bind:value={brief} placeholder={t('例如：溫暖安靜、以兩人互動為主、少放大合照、結尾要有夕陽', 'e.g. warm and quiet, mostly the two of them, few group photos, end with the sunset')} data-testid="wiz-ai-brief"></textarea>
    </label>
    {#if !ready}
     <p class="hint">{t('使用 AI 排版要先選 AI 服務（Claude、ChatGPT、Gemini 或其他），填入你自己的 API key，並同意上傳縮圖。也可以在首頁「設定 › AI 助理」設定。', 'AI design needs an AI service (Claude, ChatGPT, Gemini or another), your own API key for it and your consent to send thumbnails. You can also set this in Settings › AI assistant on the home screen.')}</p>
     <AiSettings onchange={() => {ready = aiReady(); service = aiName();}}/>
    {/if}
    {#if failed}
     <p class="hint warn" role="alert" data-testid="wiz-ai-error">{failed}</p>
     <div class="row-buttons"><button class="chip" onclick={() => {failed = ''; source = 'smart';}}>{t('改用本機智慧挑選', 'Use the local smart pick')}</button></div>
    {/if}
   </div>
  {/if}

  {#if design.spreads.some(s => s.items.length)}
   <div class="seg">
    <button class:on={mode === 'append'} onclick={() => mode = 'append'}>{t('接在後面（只用還沒用的照片）', 'Append (unused photos only)')}</button>
    <button class:on={mode === 'replace'} onclick={() => mode = 'replace'}>{t('全部重排', 'Replace everything')}</button>
   </div>
  {/if}

  <details class="wiz-more" bind:open={more}>
   <summary>{t('更多設定', 'More settings')}</summary>
   {#if store.user.presets.length}
    <div class="preset-row">
     <select onchange={e => usePreset(e.currentTarget.value)} aria-label={t('套用預設', 'Use preset')}>
      <option value="">{t('套用已存的預設…', 'Use a saved preset…')}</option>
      {#each store.user.presets as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
     </select>
     <details class="manage"><summary>{t('管理', 'Manage')}</summary>{#each store.user.presets as p (p.id)}<div class="tag-row"><span>{p.name}</span><button class="small-btn" onclick={() => deletePreset(p.id)}>✕</button></div>{/each}</details>
    </div>
   {/if}
   <div class="spec-grid">
    <label class="field">{t('排列順序（全部照片時）', 'Order (all photos)')}<select bind:value={o.order}><option value="date">{t('拍攝時間', 'Capture time')}</option><option value="name">{t('檔名', 'File name')}</option><option value="custom">{t('圖池順序', 'Photo pool order')}</option></select></label>
    <label class="field">{t('最低星等', 'Minimum rating')}<select bind:value={o.filter.minRating}>{#each [0, 1, 2, 3, 4, 5] as r (r)}<option value={r}>{r ? '★'.repeat(r) + t(' 以上', ' or more') : t('不限', 'Any')}</option>{/each}</select></label>
    <label class="field">{t('章節標籤', 'Chapter tag')}<select bind:value={o.filter.tag}><option value="">{t('不限', 'Any')}</option>{#each project.tags as tg (tg)}<option value={tg}>{tg}</option>{/each}</select></label>
    <label class="toggle"><input type="checkbox" bind:checked={o.filter.favorites}/> {t('只用最愛 ♥', 'Favourites only ♥')}</label>
    {#if classic}
     <label class="field">{t('每跨頁照片數', 'Photos per spread')}<span class="range-pair"><input type="number" min="1" max="12" bind:value={o.min}/> – <input type="number" min="1" max="16" bind:value={o.max}/></span></label>
     <label class="field">{t('經典版面', 'Classic look')}<select bind:value={o.style}><option value="mixed">{t('留白與滿版交錯', 'Clean and bold, mixed')}</option><option value="clean">{t('留白', 'Clean')}</option><option value="bold">{t('滿版', 'Bold')}</option></select></label>
     <label class="field">{t('照片比例', 'Photo ratio')}<select bind:value={o.ratio}>{#each ratios as [v, zh, en] (v)}<option value={v}>{t(zh, en)}</option>{/each}</select></label>
     <label class="field">{t('照片間距', 'Spacing')}<input type="number" min="0" max="30" step=".5" bind:value={o.spacing}/> <small>mm</small></label>
    {/if}
   </div>
   <p class="hint">{t('照片標記：C 放封面、M 是跨頁主角、P 獨佔一個滿版跨頁、同一 G 群組排在同一跨頁。', 'Photo marks: C goes on the cover, M leads its spread, P gets a full-bleed spread, one G group shares a spread.')}</p>
   <form class="pin-row" onsubmit={e => {e.preventDefault(); savePreset();}}><input bind:value={presetName} placeholder={t('預設名稱', 'Preset name')}/><button class="btn">{t('存為預設', 'Save preset')}</button></form>
  </details>

  <div class="modal-actions">
   {#if asking}<span class="hint wiz-asking" role="status" data-testid="wiz-ai-status"><span class="spinner"></span>{asking}</span>
   {:else if source === 'ai'}<span class="hint">{t(`給 AI ${chosen.length} 張 · 約用 ${Math.min(want, chosen.length)} 張`, `${chosen.length} photos to the AI · about ${Math.min(want, chosen.length)} used`)}</span>
   {:else}<span class="hint">{t(`${chosen.length} 張照片 · 約 ${pages} 頁`, `${chosen.length} photos · about ${pages} pages`)}</span>{/if}
   <span class="tabs-fill"></span>
   <button class="btn" onclick={onclose}>{t('取消', 'Cancel')}</button>
   {#if source === 'ai'}
    <button class="btn primary" onclick={run} disabled={!chosen.length || !ready || !!asking || importing.active || (pool.length > ALBUM_SHORTLIST && !pick)} data-testid="wiz-run"><Icon name="sparkle" size={16}/>{asking ? t('AI 排版中…', 'Designing…') : t('交給 AI 排版', 'Hand to AI')}</button>
   {:else}
    <button class="btn primary" onclick={run} disabled={!chosen.length || (source === 'smart' && !pick)} data-testid="wiz-run"><Icon name="wand" size={16}/>{t('開始排版', 'Design it')}</button>
   {/if}
  </div>
 </div>
</div>
