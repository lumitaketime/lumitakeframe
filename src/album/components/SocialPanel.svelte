<script lang="ts">
 // Right-hand panel for an Instagram post. "This slide": the ready-made layouts its photos can take
 // (hover to preview, click to apply, ↑ ↓ to step; an empty slide gets frames to fill), two-slide
 // layouts with the next slide (photos cross the seam), and why each photo was chosen. "Post": slide count, how often slides join up,
 // style, size and background (laid out again on the spot), picking again with the local picker
 // or the AI service chosen in Settings, and the caption with hashtags, ready to copy.
 import {onMount} from 'svelte';
 import type {Item, SlideLayout, SocialSettings} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {thumbUrls} from '../cache.svelte.ts';
 import {spreadPhotos} from '../autodesign.ts';
 import {MAX_SLIDES, SOCIAL_BACKGROUNDS, SOCIAL_RATIOS, SOCIAL_SPANS, SOCIAL_STYLES, TEMPLATE_NAMES, applyPair, applySlide, healPairs, pageOf, pairAt, pairBlocks, sameLayout, slideBlocks, splitPair} from '../social.ts';
 import {getPreset, presetChoices} from '../presets.ts';
 import {applyPost, captionText, makePost, replan, setBackground, setRatio} from '../post.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import AiSettings from './AiSettings.svelte';
 import {aiName} from '../ai.ts';
 import Icon from './Icon.svelte';

 let {onpreview}: {onpreview?: () => void} = $props();
 const design = $derived(store.design!);
 const spread = $derived(store.spread!);
 const s = $derived(design.social!);
 const ids = $derived(spreadPhotos(spread));
 const style = $derived(s.style);
 const options = $derived(presetChoices(ids.map(store.aspectOf), 1, style, pageOf(design.spec)).slice(0, 12));
 const others = $derived(spread.items.filter(i => i.t !== 'block'));
 const used = $derived(design.spreads.reduce((n, sp) => n + spreadPhotos(sp).length, 0));
 let busy = $state('');
 let service = $state(aiName());
 let tab = $state<'slide' | 'post'>('slide');
 let row: HTMLDivElement | undefined = $state();
 let rowW = $state(260);
 const cardW = $derived(Math.max(80, Math.floor((rowW - 10 - 12) / 2)));
 const index = $derived(store.spreadIndex);
 /** The pair this slide is in, or the one it could make with the next slide. */
 const pair = $derived(pairAt(design.spreads, index));
 const next = $derived(design.spreads[index + 1]);
 const link = $derived(pair ? undefined : next && !pairAt(design.spreads, index + 1) ? {start: index, ids: [...ids, ...spreadPhotos(next)]} : undefined);
 const two = $derived(pair ?? link);
 // Best first: frames whose shapes suit the photos, then what the post's style likes.
 const pairOptions = $derived(two ? presetChoices(two.ids.map(store.aspectOf), 2, style, pageOf(design.spec)).slice(0, 8) : []);
 /** The two halves of a two-slide layout, each with its slide's own text and elements. */
 function pairItems(l: SlideLayout): [Item[], Item[]] {
  const p = two!, W = design.spec.pageW, a = design.spreads[p.start], b = design.spreads[p.start + 1];
  const blocks = pairBlocks(l, p.ids, design.spec, store.aspectOf, store.user.defaults);
  return [[...blocks, ...a.items.filter(i => i.t !== 'block')], [...blocks.map(bk => ({...bk, x: bk.x - W})), ...b.items.filter(i => i.t !== 'block')]];
 }
 function previewPair(l: SlideLayout | null) {
  store.morphSeq++;
  if (!l || !two) {store.previewAt = null; return;}
  const [a, b] = pairItems(l);
  store.previewAt = {[two.start]: a, [two.start + 1]: b};
 }
 function applyPairLayout(l: SlideLayout) {
  const p = two;
  if (!p) return;
  store.morphSeq++;
  store.previewAt = null;
  store.edit(() => {
   applyPair(design.spreads[p.start], design.spreads[p.start + 1], l, p.ids, design.spec, store.aspectOf, store.user.defaults);
   // Linking may take the next slide out of a pair it was in.
   healPairs(design.spreads, design.spec, store.aspectOf, store.user.defaults);
   store.selection = null;
  });
 }
 function split() {
  store.morphSeq++;
  store.edit(() => {splitPair(design.spreads, index, design.spec, store.aspectOf, store.user.defaults); store.selection = null;});
 }
 $effect(() => {
  if (!row) return;
  const ro = new ResizeObserver(([e]) => {rowW = Math.max(120, Math.floor(e.contentRect.width));});
  ro.observe(row);
  return () => ro.disconnect();
 });

 const itemsFor = (l: SlideLayout): Item[] => [...slideBlocks(l, ids, design.spec, store.aspectOf, store.user.defaults), ...others];
 function preview(l: SlideLayout | null) {
  const items = l ? itemsFor(l) : null;
  store.morphSeq++;
  store.preview = items;
 }
 function apply(l: SlideLayout) {
  store.morphSeq++;
  store.preview = null;
  store.edit(() => {applySlide(spread, l, ids, design.spec, store.aspectOf, store.user.defaults); store.selection = null;});
 }
 const presetName = (l: SlideLayout) => {
  const p = getPreset(l.preset);
  return p ? `${t(p.zh, p.en)}${l.mirror ? t(' · 反向', ' · flipped') : ''}` : undefined;
 };
 const pairLabel = (l: SlideLayout) => {
  const named = presetName(l);
  if (named) return named;
  const n = TEMPLATE_NAMES[l.template], base = t(n.zh, n.en);
  if (l.framed) return t('跨頁橫幅 · 上下留白', 'Panorama band · white above and below');
  return l.mirror ? `${base} · ${t('反向', 'flipped')}` : base;
 };
 function key(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (e.defaultPrevented || tab !== 'slide' || el?.closest?.('input, textarea, select, [contenteditable="true"]') || store.modal || store.browser.open || store.theater || e.metaKey || e.ctrlKey || e.altKey) return;
  const arrows = (e.key === 'ArrowDown' || e.key === 'ArrowUp') && (!store.selection || store.selection.t === 'leaf');
  if (e.key !== ',' && e.key !== '.' && !arrows) return;
  e.preventDefault();
  const list = pair ? pairOptions : options;
  if (!list.length) return;
  const at = list.findIndex(l => sameLayout(l, spread.slide));
  const forward = e.key === '.' || e.key === 'ArrowDown';
  const l = list[forward ? (at + 1) % list.length : (at <= 0 ? list.length - 1 : at - 1)];
  if (pair) applyPairLayout(l); else apply(l);
 }
 onMount(() => {addEventListener('keydown', key); return () => {removeEventListener('keydown', key); store.preview = null; store.previewAt = null;};});

 /** Changes a post setting inside one undo step, then lays the post out again when asked. */
 function change(fn: (x: SocialSettings) => void, relayout = false) {
  store.morphSeq++;
  store.edit(() => {fn(s); if (relayout) replan(design);});
 }
 function reshuffle() { change(x => {x.seed = (x.seed * 7 + 13) % 1_000_003;}, true); }
 async function repick() {
  if (busy) return;
  if (design.spreads.some(sp => sp.items.some(i => i.t !== 'block')) && !confirm(t('重新選圖會換掉所有照片與版面，文字與元件也會移除。要繼續嗎？（可復原）', 'Picking again replaces every photo and layout, and removes text and elements. Continue? (Undo is available)'))) return;
  busy = t('準備中…', 'Getting ready…');
  try {
   const settings = {...($state.snapshot(s) as SocialSettings), seed: (s.seed * 31 + 7) % 1_000_003};
   const made = await makePost(settings, design.spec, text => busy = text);
   store.morphSeq++;
   store.edit(() => {design.social!.seed = settings.seed; applyPost(design, made);});
   const by = made.brain === 'ai' ? ` ${aiName()} ` : t('本機', 'The local picker');
   store.notify(made.warning ?? t(`已由${by}重新選出 ${made.pick.ids.length} 張照片，排成 ${made.spreads.length} 張貼文。`, `${by} picked ${made.pick.ids.length} photos for ${made.spreads.length} slides.`), true);
  } catch (e) {
   store.notify(t('選圖失敗：', 'Picking failed: ') + (e instanceof Error ? e.message : String(e)));
  } finally {busy = '';}
 }
 async function copy() {
  const text = captionText(s);
  try {await navigator.clipboard.writeText(text); store.notify(t('已複製文案，可直接貼到 Instagram。', 'Caption copied; paste it into Instagram.'));}
  catch {store.notify(t('無法複製，請手動選取文字。', 'Could not copy; select the text by hand.'));}
 }
 const label = (l: SlideLayout) => {
  const named = presetName(l);
  if (named) return named;
  const n = TEMPLATE_NAMES[l.template], base = t(n.zh, n.en);
  if (l.template === 'single') return `${base} · ${t({low: '下', mid: '中', high: '上'}[l.pos ?? 'mid'], {low: 'low', mid: 'middle', high: 'high'}[l.pos ?? 'mid'])}${t({left: '左', center: '', right: '右'}[l.align ?? 'center'], {left: ' left', center: '', right: ' right'}[l.align ?? 'center'])}`;
  if (l.mirror) return `${base} · ${t('鏡像', 'mirrored')}`;
  if (l.framed) return `${base} · ${t('上下留白', 'framed')}`;
  if (l.offset) return `${base} · ${t('錯開', 'offset')}`;
  return base;
 };
</script>

<div class="social-panel">
 <div class="seg full" role="group" aria-label={t('範圍', 'Scope')}>
  <button class:on={tab === 'slide'} onclick={() => tab = 'slide'}>{t('這一張', 'This slide')}</button>
  <button class:on={tab === 'post'} onclick={() => tab = 'post'}>{t('整篇貼文', 'Whole post')}</button>
 </div>

 {#if tab === 'slide'}
  {#snippet pairCards(list: SlideLayout[], current: boolean)}
   <div class="suggest-list pair-list" role="group" aria-label={t('跨頁版型', 'Layouts across two slides')} onpointerleave={() => previewPair(null)}>
    {#each list as l, i (i)}
     {@const on = current && sameLayout(l, spread.slide)}
     {@const [a, b] = pairItems(l)}
     <button class="suggest-card pair-card" class:on aria-pressed={on} data-testid="pair-layout" onpointerenter={e => {if (e.pointerType === 'mouse') previewPair(l);}} onclick={() => applyPairLayout(l)}>
      <span class="pair-halves">
       <SpreadCanvas spec={design.spec} spread={design.spreads[two!.start]} items={a} width={cardW} strip={false}/>
       <SpreadCanvas spec={design.spec} spread={design.spreads[two!.start + 1]} items={b} width={cardW} strip={false}/>
      </span>
      <small>{pairLabel(l)}</small>
     </button>
    {/each}
   </div>
  {/snippet}
  {#if pair}
   <h4 class="panel-h">{t(`跨頁版型 · 第 ${pair.start + 1}–${pair.start + 2} 張`, `Across slides ${pair.start + 1}–${pair.start + 2}`)}</h4>
   <p class="hint">{t('這兩張連在一起排，照片跨過接縫，滑動時會接起來。', 'These two slides are laid out together; photos cross the seam and join up when swiped.')}</p>
   {@render pairCards(pairOptions, true)}
   <div class="row-buttons"><button class="chip ghost" onclick={split} data-testid="split-pair"><Icon name="scissors" size={14}/>{t('拆成兩張', 'Split into two slides')}</button></div>
  {:else}
  <div class="suggest-list" bind:this={row} style:--cols={2} role="group" aria-label={t('這一張的版面', 'Layouts for this slide')} onpointerleave={() => preview(null)}>
   {#each options as l, i (i)}
    {@const on = sameLayout(l, spread.slide)}
    <button class="suggest-card" class:on aria-pressed={on} data-testid="slide-layout" onpointerenter={e => {if (e.pointerType === 'mouse') preview(l);}} onclick={() => apply(l)}>
     <SpreadCanvas spec={design.spec} spread={spread} items={itemsFor(l)} width={cardW}/>
     <small>{label(l)}</small>
    </button>
   {/each}
  </div>
  {#if !ids.length}<p class="hint">{t('這一張還沒有照片：點一個版型放上空框，再點框裡的 + 放照片；也可以直接從左側拖照片進來。', 'No photos here yet: pick a layout to get empty frames, then tap + in a frame to add a photo, or drag photos in from the left.')}</p>{/if}
  {#if link && pairOptions.length}
   <h4 class="panel-h">{t(`與第 ${index + 2} 張連成跨頁`, `Join with slide ${index + 2}`)}</h4>
   {@render pairCards(pairOptions, false)}
  {/if}
  {/if}
  <p class="hint suggest-keys">{t('滑過預覽，點一下套用；↑ ↓ 切換。版型的框比照片多時會留空框，點 + 補照片。', 'Hover to preview, click to apply; ↑ ↓ to step. Frames left without a photo show a + to fill in.')}</p>
  {#if ids.some(id => s.reasons[id])}
   <h4 class="panel-h">{t('為什麼選這些照片', 'Why these photos')}</h4>
   <ul class="reasons">
    {#each ids as id (id)}
     {#if s.reasons[id]}<li>{#if thumbUrls[id]}<img src={thumbUrls[id]} alt=""/>{/if}<span>{s.reasons[id]}</span></li>{/if}
    {/each}
   </ul>
  {/if}
 {:else}
  <div class="post-settings">
   <div class="social-row">
    <span class="social-label">{t('張數', 'Slides')}</span>
    <div class="stepper">
     <button class="icon-btn small" onclick={() => change(x => {x.count = Math.max(1, x.count - 1);}, true)} disabled={s.count <= 1} aria-label={t('減少一張', 'One fewer')}>−</button>
     <b>{s.count}</b>
     <button class="icon-btn small" onclick={() => change(x => {x.count = Math.min(MAX_SLIDES, x.count + 1);}, true)} disabled={s.count >= MAX_SLIDES} aria-label={t('增加一張', 'One more')}><Icon name="plus" size={14}/></button>
    </div>
    <small class="hint">{used} {t('張照片', 'photos')}</small>
   </div>
   {#if s.count > used}<p class="hint warn">{t('照片不夠排滿，按「重新選圖」挑更多照片。', 'Not enough photos for every slide; use Pick again to choose more.')}</p>{/if}
   <div class="style-chips" role="group" aria-label={t('風格', 'Style')}>
    {#each SOCIAL_STYLES as st (st.id)}<button class="chip" class:on={s.style === st.id} aria-pressed={s.style === st.id} title={t(st.dzh, st.den)} onclick={() => change(x => {x.style = st.id;}, true)}>{t(st.zh, st.en)}</button>{/each}
   </div>
   <div class="social-row">
    <span class="social-label" title={t('照片跨過兩張之間的接縫，滑動時接成一整幅', 'Photos cross the seam between two slides and join up when swiped')}>{t('跨頁', 'Across')}</span>
    <div class="seg small" role="group" aria-label={t('跨頁', 'Across slides')}>
     {#each SOCIAL_SPANS as sp (sp.id)}<button class:on={(s.span ?? 'some') === sp.id} onclick={() => change(x => {x.span = sp.id;}, true)}>{t(sp.zh, sp.en)}</button>{/each}
    </div>
   </div>
   <div class="social-row">
    <span class="social-label">{t('尺寸', 'Size')}</span>
    <div class="seg small" role="group" aria-label={t('尺寸', 'Size')}>
     {#each Object.entries(SOCIAL_RATIOS) as [r, v] (r)}<button class:on={s.ratio === r} title="{v.px[0]} × {v.px[1]} px" onclick={() => {store.morphSeq++; store.edit(() => setRatio(design, r as SocialSettings['ratio']));}}>{r}</button>{/each}
    </div>
   </div>
   <div class="social-row">
    <span class="social-label">{t('背景', 'Background')}</span>
    <div class="swatches">
     {#each SOCIAL_BACKGROUNDS as b (b.color)}<button class="swatch" class:on={s.bg === b.color} style:background={b.color} title={t(b.zh, b.en)} aria-label={t(b.zh, b.en)} aria-pressed={s.bg === b.color} onclick={() => store.edit(() => setBackground(design, b.color))}></button>{/each}
     <input type="color" value={s.bg} onchange={e => store.edit(() => setBackground(design, e.currentTarget.value))} aria-label={t('自訂背景色', 'Custom background')}/>
    </div>
   </div>
   <div class="row-buttons">
    <button class="chip ghost" onclick={reshuffle} title={t('同樣的照片，換一組版面節奏', 'Same photos, another rhythm of layouts')}><Icon name="redo" size={14}/>{t('換一組版面', 'Shuffle layouts')}</button>
   </div>

   <h4 class="panel-h">{t('選圖', 'Picking')}</h4>
   <div class="seg full" role="group" aria-label={t('選圖', 'Picking')}>
    <button class:on={s.brain === 'local'} onclick={() => store.edit(() => {s.brain = 'local';})}>{t('本機自動', 'On this device')}</button>
    <button class:on={s.brain !== 'local'} onclick={() => store.edit(() => {s.brain = 'ai';})}><Icon name="sparkle" size={14}/>AI</button>
   </div>
   {#if s.brain !== 'local'}
    <AiSettings onchange={() => service = aiName()}/>
    <label class="field">{t('這篇想說什麼（選填）', 'What is this post about (optional)')}<textarea rows="2" value={s.brief} onchange={e => store.edit(() => {s.brief = e.currentTarget.value;})}></textarea></label>
   {/if}
   <button class="btn primary block" onclick={repick} disabled={!!busy}><Icon name="wand" size={16}/>{t('重新選圖並排版', 'Pick again and lay out')}</button>
   {#if busy}<div class="import-progress"><span class="spinner"></span><span>{busy}</span></div>{/if}

   <h4 class="panel-h">{t('文案', 'Caption')}</h4>
   <textarea class="caption-box" rows="5" value={s.caption} placeholder={s.brain !== 'local' ? t('用 AI 選圖時會自動寫好草稿。', 'The AI drafts this when it picks the photos.') : t('寫下這篇貼文的文案…（改用 AI 選圖可自動產生草稿）', 'Write the caption… (the AI can draft one when it picks)')}
    onchange={e => store.edit(() => {s.caption = e.currentTarget.value;})}></textarea>
   <input class="hashtags" value={s.hashtags.join(' ')} placeholder="#wedding #engagement" aria-label={t('主題標籤', 'Hashtags')}
    onchange={e => store.edit(() => {s.hashtags = e.currentTarget.value.split(/\s+/).filter(Boolean).map(h => h.startsWith('#') ? h : '#' + h);})}/>
   <div class="row-buttons">
    <button class="chip" onclick={copy} disabled={!s.caption && !s.hashtags.length}><Icon name="copy" size={14}/>{t('複製文案', 'Copy caption')}</button>
    {#if onpreview}<button class="chip" onclick={onpreview}><Icon name="eye" size={14}/>{t('IG 預覽', 'Preview')}</button>{/if}
   </div>
  </div>
 {/if}
</div>
