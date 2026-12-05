<script lang="ts">
 import type {Spec, Unit} from '../model.ts';
 import {uid, spread as makeSpread} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {ALBUM_PRESETS, CARD_PRESETS, bookKinds, cardSpreads, copySpec, formatLength, fromMm, toMm} from '../units.ts';
 import {resizeDesign} from '../autodesign.ts';
 import {importAsset, pickFiles} from '../assets.ts';
 import {assetUrls} from '../cache.svelte.ts';
 import {cardTemplate} from '../cards.ts';

 let {mode, onclose, onwizard}: {mode: 'album' | 'card' | 'resize'; onclose: () => void; onwizard?: () => void} = $props();
 const current = store.design;
 // The dialog works on a snapshot taken when it opens.
 // svelte-ignore state_referenced_locally
 let spec = $state<Spec>(copySpec(mode === 'resize' && current ? current.spec : store.allSpecs()[0]));
 // svelte-ignore state_referenced_locally
 let name = $state(mode === 'album' ? t('主相簿', 'Main album') : mode === 'card' ? t('謝卡', 'Thank-you card') : current?.name ?? '');
 let pages = $state(20);
 let duplicateFirst = $state(true);
 let saveAs = $state(false);
 let specName = $state('');
 let cardPreset = $state(CARD_PRESETS[1].id);
 let autoAfter = $state(true);
 let fillCard = $state(true);
 const unit = $derived(spec.unit);
 const presets = $derived(store.allSpecs());

 function choose(id: string) {
  const p = presets.find(x => x.id === id);
  if (p) {const keepCover = spec.cover; spec = copySpec(p); if (keepCover && !spec.cover) spec.cover = keepCover;}
 }
 const show = (mm: number) => formatLength(mm, unit, spec.dpi);
 const read = (v: string) => Math.max(0, toMm(Number(v) || 0, unit, spec.dpi));
 function setCover(on: boolean) {
  spec.cover = on ? {w: spec.pageW, h: spec.pageH, spine: 15, wrap: 18} : undefined;
 }
 async function uploadTemplate() {
  const [f] = await pickFiles('image/jpeg,image/png', false);
  if (!f || !spec.cover) return;
  const a = await importAsset('template', f);
  if (a && spec.cover) spec.cover.template = a.id;
 }
 function apply() {
  const s = $state.snapshot(spec) as Spec;
  if (saveAs) {
   const mine = {...s, id: uid(), name: specName.trim() || `${s.name} *`};
   store.user.specs.push(mine);
   void store.saveUser();
  }
  if (mode === 'resize' && current) {
   store.edit(() => {
    const target = duplicateFirst ? store.duplicateDesign(current.id, `${current.name} ${s.name}`) ?? current : current;
    const removed = resizeDesign(target, s, store.aspectOf);
    if (s.cover && !target.cover) target.cover = makeSpread('cover');
    if (removed) store.notify(t(`調整尺寸後有 ${removed} 個物件放不下而被移除（可按復原）`, `${removed} item(s) no longer fit and were removed (undo available)`), true);
   });
   onclose(); return;
  }
  if (mode === 'card') {
   const preset = CARD_PRESETS.find(c => c.id === cardPreset)!;
   store.edit(() => {
    const d = store.addDesign('card', name || t('卡片', 'Card'), preset.spec, cardSpreads(preset.layout));
    if (fillCard) cardTemplate(d, store.project!, store.user.studio);
   });
   onclose(); return;
  }
  store.edit(() => {
   const d = store.addDesign('album', name || t('相簿', 'Album'), s, []);
   if (!autoAfter) d.spreads = bookKinds(s.start, pages).map(k => makeSpread(k.kind, k.side));
   if (s.cover) d.cover = makeSpread('cover');
  });
  onclose();
  if (autoAfter) onwizard?.();
 }
 const field = (label: string, value: number, set: (mm: number) => void, hint = '') => ({label, value, set, hint});
 const fields = $derived([
  field(t('單頁寬', 'Page width'), spec.pageW, v => spec.pageW = Math.max(20, v), t('填單頁，不是整個跨頁', 'Single page, not the spread')),
  field(t('單頁高', 'Page height'), spec.pageH, v => spec.pageH = Math.max(20, v)),
  field(t('出血（粉紅裁切線）', 'Bleed (pink cut line)'), spec.bleed, v => spec.bleed = v),
  field(t('安全區（綠線）', 'Safe zone (green line)'), spec.safe, v => spec.safe = v),
  field(t('中縫避讓寬度', 'Gutter band'), spec.gutter, v => spec.gutter = v, t('中縫兩側各留的距離', 'Kept clear on each side of the fold')),
  field(t('預設照片間距', 'Default spacing'), spec.spacing, v => spec.spacing = v),
  field(t('自動排版緩衝區', 'Auto design buffer'), spec.buffer, v => spec.buffer = v, t('照片距離裁切線的最小距離', 'Minimum distance from the trim edge')),
 ]);
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal" role="dialog" aria-modal="true" aria-labelledby="spec-title">
  <h2 id="spec-title">{mode === 'resize' ? t('調整相簿尺寸', 'Resize album') : mode === 'card' ? t('新增卡片', 'New card') : t('新增相簿', 'New album')}</h2>
  {#if mode !== 'resize'}<label class="field">{t('名稱', 'Name')}<input bind:value={name}/></label>{/if}
  {#if mode === 'card'}
   <div class="card-grid">
    {#each CARD_PRESETS as c (c.id)}<button class="choice" class:on={cardPreset === c.id} onclick={() => cardPreset = c.id}><strong>{t(c.zh, c.en)}</strong><small>{c.layout === 'folded' ? t('摺卡：外側＋內頁', 'Folded: outside + inside') : t('正面＋背面', 'Front + back')}</small></button>{/each}
   </div>
   <label class="toggle"><input type="checkbox" bind:checked={fillCard}/> {t('用最高星等照片與文字範本先排好', 'Start from a template with your top-rated photos')}</label>
  {:else}
   <div class="spec-grid">
    <label class="field">{t('印廠規格', 'Lab size')}
     <select onchange={e => choose(e.currentTarget.value)}>
      <option value="">{spec.name}</option>
      {#if store.user.specs.length}<optgroup label={t('我的規格', 'My specs')}>{#each store.user.specs as p (p.id)}<option value={p.id}>{p.name}{p.lab ? ` · ${p.lab}` : ''}</option>{/each}</optgroup>{/if}
      <optgroup label={t('常見尺寸', 'Common sizes')}>{#each ALBUM_PRESETS as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</optgroup>
     </select></label>
    <label class="field">{t('單位', 'Units')}
     <select bind:value={spec.unit}>{#each ['mm', 'cm', 'in', 'px'] as u (u)}<option value={u}>{u}</option>{/each}</select></label>
    <label class="field">{t('印刷解析度', 'Print resolution')}<input type="number" min="150" max="600" bind:value={spec.dpi}/> <small>DPI</small></label>
    <label class="field">{t('起始頁', 'Page start')}
     <select bind:value={spec.start}><option value="left">{t('左頁起始：首頁就是完整跨頁', 'Left start: first page is a full spread')}</option><option value="right">{t('右頁起始：首頁為單頁', 'Right start: first page is a single page')}</option></select></label>
    {#each fields as f (f.label)}
     <label class="field">{f.label}<input type="number" step="any" min="0" value={show(f.value)} onchange={e => f.set(read(e.currentTarget.value))}/> <small>{unit}</small>{#if f.hint}<em>{f.hint}</em>{/if}</label>
    {/each}
   </div>
   <p class="hint">{t('跨頁成品', 'Spread trim')}: {show(spec.pageW * 2)} × {show(spec.pageH)} {unit} · {t('含出血', 'with bleed')} {Math.round(fromMm(spec.pageW * 2 + spec.bleed * 2, 'px', spec.dpi))} × {Math.round(fromMm(spec.pageH + spec.bleed * 2, 'px', spec.dpi))} px</p>
   <fieldset class="cover-set">
    <label class="toggle"><input type="checkbox" checked={!!spec.cover} onchange={e => setCover(e.currentTarget.checked)}/> {t('包含相片封面（全包覆）', 'Include a photo wrap cover')}</label>
    {#if spec.cover}
     <div class="spec-grid">
      <label class="field">{t('封面寬', 'Cover width')}<input type="number" step="any" value={show(spec.cover.w)} onchange={e => spec.cover!.w = read(e.currentTarget.value)}/> <small>{unit}</small></label>
      <label class="field">{t('封面高', 'Cover height')}<input type="number" step="any" value={show(spec.cover.h)} onchange={e => spec.cover!.h = read(e.currentTarget.value)}/> <small>{unit}</small></label>
      <label class="field">{t('書背', 'Spine')}<input type="number" step="any" value={show(spec.cover.spine)} onchange={e => spec.cover!.spine = read(e.currentTarget.value)}/> <small>{unit}</small></label>
      <label class="field">{t('反折／出血', 'Wrap / bleed')}<input type="number" step="any" value={show(spec.cover.wrap)} onchange={e => spec.cover!.wrap = read(e.currentTarget.value)}/> <small>{unit}</small></label>
     </div>
     <div class="row-buttons"><button onclick={uploadTemplate}>{spec.cover.template ? t('更換印廠封面版型參考圖', 'Replace lab cover template') : t('上傳印廠封面版型參考圖', 'Upload lab cover template')}</button>
      {#if spec.cover.template && assetUrls[spec.cover.template]}<img class="template-preview" src={assetUrls[spec.cover.template]} alt=""/>{/if}</div>
     <p class="hint warn">{t('版型圖只用來對齊書背與反折線，匯出時不會印出；不要把封面照片當成版型上傳。', 'The template only guides spine and wrap lines and is not printed. Do not upload the cover photo as the template.')}</p>
    {/if}
   </fieldset>
   <label class="toggle"><input type="checkbox" bind:checked={saveAs}/> {t('存成我的印廠規格', 'Save as my lab spec')}</label>
   {#if saveAs}<label class="field">{t('規格名稱（例如印廠＋產品）', 'Spec name (e.g. lab + product)')}<input bind:value={specName} placeholder="Lab · Flush mount 30×30"/></label>{/if}
   {#if mode === 'resize'}
    <label class="toggle"><input type="checkbox" bind:checked={duplicateFirst}/> {t('先複製一份再調整（建議，例如製作父母本）', 'Duplicate first (recommended, e.g. for parent albums)')}</label>
    <p class="hint">{t('調整後請逐頁檢查構圖；形狀不同時裁切點可能改變。', 'Check every spread afterwards; a different shape can change crops.')}</p>
   {:else}
    <label class="toggle"><input type="checkbox" bind:checked={autoAfter}/> {t('建立後開啟自動排版精靈', 'Open the auto design wizard after creating')}</label>
    {#if !autoAfter}<label class="field">{t('空白頁數', 'Blank pages')}<input type="number" min="2" max="200" step="2" bind:value={pages}/></label>{/if}
   {/if}
  {/if}
  <div class="modal-actions">
   <button class="btn" onclick={onclose}>{t('取消', 'Cancel')}</button>
   <button class="btn primary" onclick={apply}>{mode === 'resize' ? t('套用並重排', 'Apply & resize') : t('建立', 'Create')}</button>
  </div>
 </div>
</div>
