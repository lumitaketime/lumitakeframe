<script lang="ts">
 import type {Block, Ratio, TextItem} from '../model.ts';
 import {cloneFresh} from '../model.ts';
 import {placePhoto, blockLayout, rebalance, transpose, freeze} from '../layout.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {FONTS, TEXT_STYLES} from '../fonts.ts';
 import {thumbUrls} from '../cache.svelte.ts';

 let {oncrop, focusNote = $bindable('')}: {oncrop: (leafId: string) => void; focusNote?: string} = $props();
 const design = $derived(store.design);
 const spread = $derived(store.spread);
 const b = $derived(store.selectedBlock);
 const l = $derived(store.selectedLeaf);
 const textItem = $derived(store.selection?.t === 'text' ? store.item(store.selection.id) as TextItem | undefined : undefined);
 const decor = $derived(store.selection?.t === 'decor' ? store.item(store.selection.id) : undefined);
 const photo = $derived(l ? store.photo(l.photo) : undefined);
 const ppi = $derived.by(() => {
  if (!b || !l || !photo) return 0;
  const c = blockLayout(b, store.aspectOf).cells.find(x => x.leaf.id === l.id);
  return c ? Math.round(25.4 / placePhoto(c, l, photo.width, photo.height, b.fill).scale) : 0;
 });
 const ratios: {id: Ratio; zh: string; en: string}[] = [
  {id: 'original', zh: '原比例', en: 'Original'}, {id: 'mixed', zh: '3:2 混排', en: '3:2 mixed'},
  {id: 'h32', zh: '3:2 橫', en: '3:2 horizontal'}, {id: 'v32', zh: '3:2 直', en: '3:2 vertical'}, {id: 'square', zh: '1:1', en: '1:1'}];

 function allBlocks(): Block[] {
  const d = design;
  if (!d) return [];
  return [...d.spreads, ...(d.cover ? [d.cover] : [])].flatMap(s => s.items.filter((i): i is Block => i.t === 'block'));
 }
 function applyAll(key: 'spacing' | 'stroke' | 'shadow' | 'radius') {
  if (!b) return;
  const src = b;
  store.edit(() => {for (const x of allBlocks()) {
   if (key === 'shadow') x.shadow = {...src.shadow};
   else if (key === 'stroke') {x.stroke = src.stroke; x.strokeColor = src.strokeColor;}
   else (x as unknown as Record<string, number>)[key] = src[key];
   if (key === 'spacing') rebalance(x, store.aspectOf, false);
  }});
  store.notify(t('已套用到整本', 'Applied to the whole design'));
 }
 function makeDefault(key: 'spacing' | 'stroke' | 'shadow' | 'radius') {
  if (!b) return;
  const d = store.user.defaults;
  if (key === 'shadow') d.shadow = {...b.shadow};
  else if (key === 'stroke') {d.stroke = b.stroke; d.strokeColor = b.strokeColor;}
  else d[key] = b[key];
  void store.saveUser();
  store.notify(t('已設為預設', 'Saved as default'));
 }
 function layer(id: string, to: 'up' | 'down' | 'top' | 'bottom') {
  const items = spread!.items, i = items.findIndex(x => x.id === id);
  if (i < 0) return;
  store.edit(() => {
   const [it] = items.splice(i, 1);
   const j = to === 'top' ? items.length : to === 'bottom' ? 0 : to === 'up' ? Math.min(items.length, i + 1) : Math.max(0, i - 1);
   items.splice(j, 0, it);
  });
 }
 function duplicate(id: string) {
  const it = store.item(id);
  if (!it) return;
  const copy = cloneFresh($state.snapshot(it));
  copy.x += 6; copy.y += 6;
  store.edit(() => spread!.items.push(copy));
  store.selection = copy.t === 'block' ? {t: 'block', id: copy.id} : copy.t === 'text' ? {t: 'text', id: copy.id} : {t: 'decor', id: copy.id};
 }
 function remove(id: string) { store.edit(() => {spread!.items = spread!.items.filter(i => i.id !== id);}); store.selection = null; }
 function setRatio(r: Ratio) { if (b) store.edit(() => {b.ratio = r; rebalance(b, store.aspectOf, false);}); }
 function setFill(v: boolean) { if (b) store.edit(() => {if (v) freeze(b, store.aspectOf); else {b.fill = false;}}); }
 const notes = $derived(spread?.notes ?? []);
 const fontList = $derived([...new Set([...(store.project?.assets.filter(a => a.kind === 'font').map(a => `"${a.family}"`) ?? []), ...FONTS.map(f => f.css)])]);
</script>

<aside class="inspector">
 {#if l && b}
  <section>
   <h3>{t('照片', 'Photo')}</h3>
   <div class="photo-head">
    {#if thumbUrls[l.photo]}<img src={thumbUrls[l.photo]} alt=""/>{/if}
    <div><strong title={photo?.name}>{photo?.name}</strong>
     <small class:warn={ppi < (design?.spec.dpi ?? 300)}>{ppi} ppi · {photo?.width}×{photo?.height}</small></div>
   </div>
   <div class="seg">
    <button class:on={!l.ratio} onclick={() => store.edit(() => {l.ratio = undefined; rebalance(b, store.aspectOf, false);})}>{t('依外框', 'Frame')}</button>
    {#each ratios.slice(2) as r (r.id)}<button class:on={l.ratio === r.id} onclick={() => store.edit(() => {l.ratio = r.id; rebalance(b, store.aspectOf, false);})}>{t(r.zh, r.en)}</button>{/each}
   </div>
   <div class="row-buttons">
    <button onclick={() => store.edit(() => {l.flip = !l.flip;})}>⇋ {t('水平翻轉', 'Flip')}</button>
    <button onclick={() => oncrop(l.id)} disabled={!b.fill}>⌗ {t('裁切構圖', 'Crop')}</button>
   </div>
   <label class="field">{t('縮放', 'Zoom')} <input type="range" min="1" max="4" step=".01" bind:value={l.zoom} onchange={() => store.commit()} disabled={!b.fill}/></label>
   <label class="field">{t('單張尺寸', 'Photo size')} <input type="range" min=".3" max="1" step=".01" value={l.inset ?? 1} oninput={e => l.inset = +e.currentTarget.value} onchange={() => store.commit()}/></label>
   <p class="hint">{t('提示：拖曳照片間隙調整比例；按住 Option／Alt 拖曳只改變這一張。', 'Tip: drag the space between photos to resize; hold Option/Alt to resize only one photo.')}</p>
  </section>
 {/if}
 {#if b}
  <section>
   <h3>{t('照片區塊', 'Photo block')}</h3>
   <div class="seg">
    <button class:on={b.fill} onclick={() => setFill(true)}>{t('填滿 Fill', 'Fill')}</button>
    <button class:on={!b.fill} onclick={() => setFill(false)}>{t('完整 Fit', 'Fit')}</button>
   </div>
   <label class="field">{t('照片比例', 'Aspect ratio')}
    <select value={b.ratio} onchange={e => setRatio(e.currentTarget.value as Ratio)}>{#each ratios as r (r.id)}<option value={r.id}>{t(r.zh, r.en)}</option>{/each}</select>
   </label>
   {#if !b.fill}
    <div class="seg small">
     {#each [['left', '⇤'], ['center', '↔'], ['right', '⇥']] as [v, icon] (v)}<button class:on={b.align === v} onclick={() => store.edit(() => {b.align = v as Block['align'];})}>{icon}</button>{/each}
     {#each [['top', '⤒'], ['middle', '↕'], ['bottom', '⤓']] as [v, icon] (v)}<button class:on={b.valign === v} onclick={() => store.edit(() => {b.valign = v as Block['valign'];})}>{icon}</button>{/each}
    </div>
   {/if}
   <div class="row-buttons">
    <button onclick={() => store.edit(() => {transpose(b.root); rebalance(b, store.aspectOf, false);})}>⟲ {t('橫列／直欄', 'Rows / columns')}</button>
    <button onclick={() => store.edit(() => rebalance(b, store.aspectOf, true))}>⤧ {t('外框貼合', 'Fit frame')}</button>
   </div>
   <div class="prop">
    <label class="field">{t('間距', 'Spacing')} <span>{b.spacing.toFixed(1)} mm</span>
     <input type="range" min="0" max="20" step=".5" value={b.spacing} oninput={e => {b.spacing = +e.currentTarget.value; if (!b.fill) return;}} onchange={() => store.edit(() => rebalance(b, store.aspectOf, false))}/></label>
    <div class="mini"><button onclick={() => applyAll('spacing')}>{t('套用整本', 'Apply to all')}</button><button onclick={() => makeDefault('spacing')}>{t('設為預設', 'Make default')}</button></div>
   </div>
   <div class="prop">
    <label class="field">{t('邊框', 'Stroke')} <span>{b.stroke.toFixed(1)} mm</span>
     <input type="range" min="0" max="10" step=".25" bind:value={b.stroke} onchange={() => store.commit()}/></label>
    <div class="color-row"><input type="color" bind:value={b.strokeColor} onchange={() => store.commit()}/><input class="hex" bind:value={b.strokeColor} onchange={() => store.commit()} maxlength="7"/></div>
    <div class="mini"><button onclick={() => applyAll('stroke')}>{t('套用整本', 'Apply to all')}</button><button onclick={() => makeDefault('stroke')}>{t('設為預設', 'Make default')}</button></div>
   </div>
   <div class="prop">
    <label class="field">{t('陰影不透明度', 'Shadow opacity')} <span>{Math.round(b.shadow.opacity * 100)}%</span>
     <input type="range" min="0" max="1" step=".01" bind:value={b.shadow.opacity} onchange={() => store.commit()}/></label>
    {#if b.shadow.opacity > 0}
     <label class="field">{t('距離', 'Distance')} <input type="range" min="0" max="10" step=".1" bind:value={b.shadow.distance} onchange={() => store.commit()}/></label>
     <label class="field">{t('模糊', 'Blur')} <input type="range" min="0" max="20" step=".1" bind:value={b.shadow.blur} onchange={() => store.commit()}/></label>
     <label class="field">{t('角度', 'Angle')} <span>{b.shadow.angle}°</span><input type="range" min="0" max="359" step="1" bind:value={b.shadow.angle} onchange={() => store.commit()}/></label>
     <div class="color-row"><input type="color" bind:value={b.shadow.color} onchange={() => store.commit()}/></div>
    {/if}
    <div class="mini"><button onclick={() => applyAll('shadow')}>{t('套用整本', 'Apply to all')}</button><button onclick={() => makeDefault('shadow')}>{t('設為預設', 'Make default')}</button></div>
   </div>
   <div class="prop">
    <label class="field">{t('圓角', 'Round corners')} <span>{b.radius.toFixed(1)} mm</span>
     <input type="range" min="0" max="30" step=".5" bind:value={b.radius} onchange={() => store.commit()}/></label>
    <div class="mini"><button onclick={() => applyAll('radius')}>{t('套用整本', 'Apply to all')}</button><button onclick={() => makeDefault('radius')}>{t('設為預設', 'Make default')}</button></div>
   </div>
   {@render itemActions(b.id)}
  </section>
 {:else if textItem}
  <section>
   <h3>{t('文字', 'Text')}</h3>
   <textarea class="text-input" rows="3" bind:value={textItem.text} onchange={() => store.commit()}></textarea>
   <div class="styles">{#each TEXT_STYLES as s (s.id)}<button onclick={() => store.edit(() => Object.assign(textItem, s.style))}>{t(s.zh, s.en)}</button>{/each}</div>
   <label class="field">{t('字型', 'Font')}
    <select value={textItem.font} onchange={e => store.edit(() => {textItem.font = e.currentTarget.value;})}>
     {#if !fontList.includes(textItem.font)}<option value={textItem.font}>{textItem.font}</option>{/if}
     {#each fontList as f (f)}<option value={f} style:font-family={f}>{FONTS.find(x => x.css === f)?.name ?? f.replace(/"/g, '')}</option>{/each}
    </select></label>
   <label class="field">{t('自訂字型名稱', 'Custom font name')}<input placeholder="e.g. Didot" onchange={e => {const v = e.currentTarget.value.trim(); if (v) store.edit(() => {textItem.font = `"${v}", serif`;});}}/></label>
   <label class="field">{t('字級', 'Size')} <span>{textItem.size} pt</span><input type="range" min="6" max="160" step="1" bind:value={textItem.size} onchange={() => store.commit()}/></label>
   <div class="seg small">
    <button class:on={textItem.bold} onclick={() => store.edit(() => {textItem.bold = !textItem.bold;})}><b>B</b></button>
    <button class:on={textItem.italic} onclick={() => store.edit(() => {textItem.italic = !textItem.italic;})}><i>I</i></button>
    <button class:on={textItem.underline} onclick={() => store.edit(() => {textItem.underline = !textItem.underline;})}><u>U</u></button>
    {#each [['left', '⇤'], ['center', '↔'], ['right', '⇥'], ['justify', '☰']] as [v, icon] (v)}<button class:on={textItem.align === v} onclick={() => store.edit(() => {textItem.align = v as TextItem['align'];})}>{icon}</button>{/each}
   </div>
   <div class="color-row"><input type="color" bind:value={textItem.color} onchange={() => store.commit()}/><input class="hex" bind:value={textItem.color} onchange={() => store.commit()} maxlength="7"/>
    <button class="small-btn" onclick={() => store.edit(() => {textItem.rotate = ((textItem.rotate + 90) % 360) as TextItem['rotate'];})}>⟲ 90°</button></div>
   <label class="field">{t('字距', 'Tracking')} <input type="range" min="-.05" max=".5" step=".01" bind:value={textItem.tracking} onchange={() => store.commit()}/></label>
   <label class="field">{t('行高', 'Line height')} <input type="range" min=".8" max="2.4" step=".05" bind:value={textItem.leading} onchange={() => store.commit()}/></label>
   {@render itemActions(textItem.id)}
  </section>
 {:else if decor}
  <section>
   <h3>{t('裝飾元素', 'Element')}</h3>
   {#if decor.t === 'decor'}<label class="field">{t('不透明度', 'Opacity')} <input type="range" min=".05" max="1" step=".01" bind:value={decor.opacity} onchange={() => store.commit()}/></label>{/if}
   {@render itemActions(decor.id)}
  </section>
 {:else if spread}
  <section>
   <h3>{t('跨頁背景', 'Spread background')}</h3>
   <div class="color-row"><span>{t('整頁', 'All')}</span><input type="color" bind:value={spread.bg.color} onchange={() => store.commit()}/><input class="hex" bind:value={spread.bg.color} onchange={() => store.commit()} maxlength="7"/></div>
   {#if spread.kind === 'spread'}
    <div class="color-row"><span>{t('左頁', 'Left')}</span><input type="color" value={spread.bg.left ?? spread.bg.color} onchange={e => store.edit(() => {spread.bg.left = e.currentTarget.value;})}/>
     <span>{t('右頁', 'Right')}</span><input type="color" value={spread.bg.right ?? spread.bg.color} onchange={e => store.edit(() => {spread.bg.right = e.currentTarget.value;})}/>
     {#if spread.bg.left || spread.bg.right}<button class="small-btn" onclick={() => store.edit(() => {delete spread.bg.left; delete spread.bg.right;})}>{t('清除', 'Clear')}</button>{/if}</div>
   {/if}
   {#if spread.bg.asset}<div class="row-buttons"><button onclick={() => store.edit(() => {delete spread.bg.asset;})}>{t('移除背景圖', 'Remove texture')}</button></div>
   {:else}<p class="hint">{t('從下方「背景」分頁拖曳紋理到跨頁上。', 'Drag a texture from the Backgrounds tab onto the spread.')}</p>{/if}
   <div class="row-buttons"><button onclick={() => {const bg = $state.snapshot(spread.bg); store.edit(() => {for (const s of design?.spreads ?? []) s.bg = {...bg};});}}>{t('背景套用整本', 'Use on all spreads')}</button></div>
  </section>
  <section>
   <h3>{t('修訂備註', 'Revision notes')} <small>{notes.filter(n => !n.done).length}/{notes.length}</small></h3>
   {#if !notes.length}<p class="hint">{t('用「備註」在跨頁上標記客戶的修改要求。', 'Use Note to pin a client’s change request on the spread.')}</p>{/if}
   {#each notes as n, i (n.id)}
    <div class="note-row" class:done={n.done} class:focus={focusNote === n.id}>
     <span class="note-num">{i + 1}</span>
     <textarea rows="2" bind:value={n.text} placeholder={t('修改內容…', 'What to change…')} onchange={() => store.commit()} {@attach el => {if (focusNote === n.id) {el.focus(); focusNote = '';}}}></textarea>
     <div class="note-actions">
      <select bind:value={n.from} onchange={() => store.commit()}><option value="client">{t('客戶', 'Client')}</option><option value="studio">{t('工作室', 'Studio')}</option></select>
      <label><input type="checkbox" bind:checked={n.done} onchange={() => store.commit()}/> {t('完成', 'Done')}</label>
      <button class="small-btn" onclick={() => store.edit(() => {spread.notes = spread.notes.filter(x => x.id !== n.id);})}>✕</button>
     </div>
    </div>
   {/each}
  </section>
 {/if}
</aside>

{#snippet itemActions(id: string)}
 <div class="row-buttons wrap">
  <button onclick={() => layer(id, 'top')} title={t('移到最上層', 'Bring to front')}>⇈</button>
  <button onclick={() => layer(id, 'up')} title={t('上移一層', 'Bring forward')}>↑</button>
  <button onclick={() => layer(id, 'down')} title={t('下移一層', 'Send backward')}>↓</button>
  <button onclick={() => layer(id, 'bottom')} title={t('移到最下層', 'Send to back')}>⇊</button>
  <button onclick={() => duplicate(id)}>⧉ {t('複製', 'Duplicate')}</button>
  <button class="danger" onclick={() => remove(id)}>✕ {t('刪除', 'Delete')}</button>
 </div>
{/snippet}
