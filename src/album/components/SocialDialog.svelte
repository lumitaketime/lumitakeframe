<script lang="ts">
 // New Instagram post: size, number of slides, style, background, which photos, and who picks
 // them (the local picker, or the AI service chosen in Settings with the user's own key). Creating picks the photos and lays
 // the slides out straight away; starting blank opens one empty slide and the layout sheet.
 import type {SocialSettings} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {defaultSocial, MAX_SLIDES, SOCIAL_BACKGROUNDS as BGS, SOCIAL_RATIOS, SOCIAL_SPANS, SOCIAL_STYLES as STYLES, socialSpec, sourcePhotos} from '../social.ts';
 import {spread as newSpread} from '../model.ts';
 import {applyPost, makePost} from '../post.ts';
 import AiSettings from './AiSettings.svelte';
 import {aiName} from '../ai.ts';
 import Icon from './Icon.svelte';

 let {onclose}: {onclose: () => void} = $props();
 const PREFS = 'album-social';
 const saved = (() => {try {return JSON.parse(localStorage.getItem(PREFS) ?? 'null') as Partial<SocialSettings> | null;} catch {return null;}})();
 let s = $state<SocialSettings>({...defaultSocial(), ...saved, brief: '', caption: '', hashtags: [], reasons: {}, seed: Math.floor(Math.random() * 1e6),
  source: store.photoSel.length > 1 ? 'selected' : saved?.source === 'selected' ? 'all' : saved?.source ?? 'all'});
 let name = $state(t('IG 貼文', 'Instagram post') + ` ${(store.project?.designs.filter(d => d.kind === 'social').length ?? 0) + 1}`);
 let busy = $state('');
 let service = $state(aiName());
 const pool = $derived(sourcePhotos(store.project?.photos ?? [], s, store.photoSel));


 function remember(settings: SocialSettings) {
  try {localStorage.setItem(PREFS, JSON.stringify({ratio: settings.ratio, count: settings.count, style: settings.style, span: settings.span, bg: settings.bg, source: settings.source, minRating: settings.minRating, brain: settings.brain}));} catch {/* optional */}
 }
 /** One empty slide; the strip opens its layout sheet, the way template apps start. */
 function blank() {
  if (busy) return;
  const settings = $state.snapshot(s) as SocialSettings;
  remember(settings);
  const first = newSpread('single');
  first.bg = {color: settings.bg};
  store.edit(() => {
   const d = store.addDesign('social', name.trim() || t('IG 貼文', 'Instagram post'), socialSpec(settings.ratio), [first]);
   d.social = settings;
   store.spreadIndex = 0; store.selection = null;
   store.intent = 'presets';
   store.view = 'designer';
  });
  onclose();
 }
 async function create() {
  if (!pool.length || busy) return;
  const settings = $state.snapshot(s) as SocialSettings;
  remember(settings);
  busy = t('準備中…', 'Getting ready…');
  try {
   const spec = socialSpec(settings.ratio);
   const made = await makePost(settings, spec, text => busy = text);
   store.edit(() => {
    const d = store.addDesign('social', name.trim() || t('IG 貼文', 'Instagram post'), spec, []);
    d.social = settings;
    applyPost(d, made);
    store.view = 'designer';
   });
   const by = made.brain === 'ai' ? ` ${aiName()} ` : t('本機', 'The local picker');
   store.notify(made.warning ?? t(`已由${by}選出 ${made.pick.ids.length} 張照片，排成 ${made.spreads.length} 張貼文。`, `${by} chose ${made.pick.ids.length} photos for ${made.spreads.length} slides.`), true);
   onclose();
  } catch (e) {
   store.notify(t('建立失敗：', 'Could not create the post: ') + (e instanceof Error ? e.message : String(e)));
  } finally {busy = '';}
 }
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget && !busy) onclose();}}>
 <div class="modal social-dialog" role="dialog" aria-modal="true" aria-labelledby="social-title">
  <div class="modal-head"><h2 id="social-title">{t('新增 IG 貼文', 'New Instagram post')}</h2><button class="icon-btn" onclick={onclose} disabled={!!busy} aria-label={t('關閉', 'Close')}><Icon name="close"/></button></div>
  <label class="field">{t('名稱', 'Name')}<input bind:value={name}/></label>

  <div class="social-row">
   <span class="social-label">{t('尺寸', 'Size')}</span>
   <div class="seg" role="group" aria-label={t('尺寸', 'Size')}>
    {#each Object.entries(SOCIAL_RATIOS) as [r, v] (r)}
     <button class:on={s.ratio === r} onclick={() => s.ratio = r as SocialSettings['ratio']} title="{v.px[0]} × {v.px[1]} px">{t(v.zh, v.en)}</button>
    {/each}
   </div>
   <small class="hint">{SOCIAL_RATIOS[s.ratio].px[0]} × {SOCIAL_RATIOS[s.ratio].px[1]} px</small>
  </div>

  <div class="social-row">
   <span class="social-label">{t('張數', 'Slides')}</span>
   <input class="social-count" type="range" min="1" max={MAX_SLIDES} bind:value={s.count} aria-label={t('張數', 'Slides')}/>
   <b class="social-count-n">{s.count} {t('張', '')}</b>
  </div>

  <div class="card-grid social-styles">
   {#each STYLES as {id: v, zh, en, dzh, den} (v)}
    <button class="choice" class:on={s.style === v} onclick={() => s.style = v}>
     <span class="style-mini {v}" aria-hidden="true"><i></i><i></i><i></i></span>
     <strong>{t(zh, en)}</strong><small>{t(dzh, den)}</small>
    </button>
   {/each}
  </div>

  <div class="social-row">
   <span class="social-label">{t('跨頁', 'Across')}</span>
   <div class="seg" role="group" aria-label={t('跨頁', 'Across slides')}>
    {#each SOCIAL_SPANS as sp (sp.id)}<button class:on={(s.span ?? 'some') === sp.id} onclick={() => s.span = sp.id}>{t(sp.zh, sp.en)}</button>{/each}
   </div>
   <small class="hint">{t('照片跨過兩張之間的接縫，往左滑時接成一整幅', 'Photos cross the seam between slides and join up when swiped')}</small>
  </div>

  <div class="social-row">
   <span class="social-label">{t('背景', 'Background')}</span>
   <div class="swatches">
    {#each BGS as {color: c, zh, en} (c)}<button class="swatch" class:on={s.bg === c} style:background={c} onclick={() => s.bg = c} title={t(zh, en)} aria-label={t(zh, en)} aria-pressed={s.bg === c}></button>{/each}
   </div>
  </div>

  <div class="social-row">
   <span class="social-label">{t('照片來源', 'Photos')}</span>
   <select bind:value={s.source}>
    <option value="all">{t('全部照片', 'All photos')}</option>
    <option value="rated">{t('有星等的照片', 'Rated photos')}</option>
    <option value="favorites">{t('最愛', 'Favourites')}</option>
    <option value="selected" disabled={!store.photoSel.length}>{t(`目前選取的 ${store.photoSel.length} 張`, `The ${store.photoSel.length} selected`)}</option>
   </select>
   {#if s.source === 'rated'}<select bind:value={s.minRating} aria-label={t('最低星等', 'Minimum rating')}>{#each [1, 2, 3, 4, 5] as r (r)}<option value={r}>★{r} {t('以上', '+')}</option>{/each}</select>{/if}
   <small class="hint">{t(`可選 ${pool.length} 張`, `${pool.length} to choose from`)}</small>
  </div>

  <div class="social-row">
   <span class="social-label">{t('選圖', 'Picking')}</span>
   <div class="seg" role="group" aria-label={t('選圖', 'Picking')}>
    <button class:on={s.brain === 'local'} onclick={() => s.brain = 'local'}>{t('本機自動', 'On this device')}</button>
    <button class:on={s.brain !== 'local'} onclick={() => s.brain = 'ai'}><Icon name="sparkle" size={14}/>AI</button>
   </div>
  </div>
  <p class="hint">{s.brain === 'local'
   ? t('依星等、最愛、清晰度、曝光挑選，去掉連拍重複，並平均涵蓋整天的時段。完全離線。', 'Uses ratings, favourites, sharpness and exposure, drops near-duplicate bursts and covers the whole day. Works offline.')
   : t(`AI（${service}）會看縮圖理解內容與情緒來挑選、排順序，並寫好文案草稿。選擇 Claude、ChatGPT、Gemini 或其他服務。`, `The AI (${service}) looks at the thumbnails to understand content and emotion, orders the story and drafts a caption. Choose Claude, ChatGPT, Gemini or another service.`)}</p>
  {#if s.brain !== 'local'}
   <AiSettings onchange={() => service = aiName()}/>
   <label class="field">{t('這篇想說什麼（選填）', 'What is this post about (optional)')}<textarea rows="2" bind:value={s.brief} placeholder={t('例如：訂婚儀式，溫馨的家人時刻', 'e.g. an engagement ceremony, warm family moments')}></textarea></label>
  {/if}

  {#if busy}<div class="import-progress"><span class="spinner"></span><span>{busy}</span></div>{/if}
  <div class="modal-actions">
   <button class="btn" onclick={onclose} disabled={!!busy}>{t('取消', 'Cancel')}</button>
   <span class="tabs-fill"></span>
   <button class="btn" onclick={blank} disabled={!!busy} title={t('從一張空白開始，自己挑版型、放照片', 'Start from one empty slide; pick layouts and photos yourself')} data-testid="social-blank"><Icon name="layout" size={16}/>{t('空白開始', 'Start blank')}</button>
   <button class="btn primary" onclick={create} disabled={!pool.length || !!busy}><Icon name="wand" size={16}/>{t('建立並自動選圖', 'Create and pick photos')}</button>
  </div>
 </div>
</div>
