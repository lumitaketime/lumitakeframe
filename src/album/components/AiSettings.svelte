<script lang="ts">
 // Which AI service helps (Claude, ChatGPT, Gemini or another with an OpenAI-compatible API), the
 // user's own key for it, the model, and their consent to send thumbnails. All of it stays in this
 // browser (or the Mac app) only. `full` adds the model menu and a test button (Settings).
 import {t, ui} from '../i18n.svelte.ts';
 import {AiError, aiConfig, aiName, ALBUM_SHORTLIST, bestModel, CLAUDE_MODEL, isLocal, knownModels, listModels, PRESETS, PROVIDERS, recipient, saveAi, SHORTLIST, validBase, type AiConfig, type Provider} from '../ai.ts';

 let {onchange, full = false}: {onchange?: () => void; full?: boolean} = $props();

 let c = $state<AiConfig>(aiConfig());
 let editing = $state(!aiConfig().key);
 let models = $state<string[]>(knownModels(aiConfig()));
 let checking = $state(false), result = $state<{ok: boolean; text: string} | null>(null);
 const preset = $derived(PRESETS.find(p => p.id === c.preset));
 const local = $derived(c.provider === 'compatible' && isLocal(c.base));
 const name = $derived(aiName(c));
 const masked = $derived(c.key ? `${c.key.slice(0, 7)}…${c.key.slice(-4)}` : '');

 function changed() { saveAi($state.snapshot(c)); result = null; onchange?.(); }
 /** Switches service: each one keeps its own key, model and consent. */
 function choose(provider: Provider, presetId = c.preset) {
  c = aiConfig(provider, presetId);
  editing = !c.key; models = knownModels(c); result = null;
  saveAi($state.snapshot(c)); onchange?.();
 }
 function saveKey() { editing = !c.key && !local; changed(); }
 function forget() { c.key = ''; editing = true; changed(); }
 async function check() {
  checking = true; result = null;
  try {
   const config = $state.snapshot(c) as AiConfig;
   models = await listModels(config, ui.lang === 'zh');
   const missing = !!c.model && models.length > 0 && !models.includes(c.model);
   const using = c.model || bestModel(config, models);
   result = missing
    ? {ok: false, text: t(`連線成功，但 ${name} 沒有「${c.model}」這個模型，請改選清單中的模型。`, `Connected, but ${name} has no model "${c.model}"; choose one from the list.`)}
    : {ok: true, text: t(`連線成功，金鑰可以使用${using ? `，將使用 ${using}` : ''}。`, `Connected: the key works${using ? `; using ${using}` : ''}.`)};
  } catch (e) {result = {ok: false, text: e instanceof AiError ? e.message : t('無法確認金鑰，請稍後再試。', 'Could not check the key; try again later.')};}
  checking = false;
 }
 const where = $derived(c.provider === 'claude' ? t('到 Claude Console（platform.claude.com）建立 API key 後貼上。', 'Create an API key in the Claude Console (platform.claude.com) and paste it here.')
  : c.provider === 'openai' ? t('到 OpenAI Platform（platform.openai.com）建立 API key 後貼上；API 的費用另計，不包含在 ChatGPT 訂閱裡。', 'Create an API key on the OpenAI Platform (platform.openai.com) and paste it here; API usage is billed separately from a ChatGPT subscription.')
  : c.provider === 'gemini' ? t('到 Google AI Studio（aistudio.google.com）建立 API key 後貼上。', 'Create an API key in Google AI Studio (aistudio.google.com) and paste it here.')
  : local ? t(`先在這台電腦上安裝並開啟 ${name}，下載一個能看圖片的模型（vision），本機服務通常不需要 API key，照片也不會離開這台電腦。`, `Install and open ${name} on this computer and download a model that can read images (vision). Local services usually need no key, and nothing leaves this computer.`)
  : preset?.hint ? t(`到 ${preset.hint} 建立 API key 後貼上，並選一個能看圖片的模型。`, `Create an API key at ${preset.hint}, paste it here and choose a model that can read images.`)
  : t('填入 OpenAI 相容服務的網址和金鑰，並選一個能看圖片的模型。', 'Enter the address and key of an OpenAI-compatible service and choose a model that can read images.'));
</script>

<div class="ai-box">
 <div class="seg ai-seg" role="group" aria-label={t('AI 服務', 'AI service')}>
  {#each PROVIDERS as p (p.id)}
   <button class:on={c.provider === p.id} onclick={() => choose(p.id)} data-testid="ai-provider-{p.id}">{p.id === 'compatible' ? t('其他', 'Other') : p.name}</button>
  {/each}
 </div>
 {#if c.provider === 'compatible'}
  <label class="field">{t('服務（OpenAI 相容）', 'Service (OpenAI-compatible)')}
   <select value={c.preset} onchange={e => choose('compatible', e.currentTarget.value)} data-testid="ai-preset">
    {#each PRESETS as p (p.id)}<option value={p.id}>{p.id === 'custom' ? t('自訂網址…', 'Custom address…') : p.local ? `${p.name}${t('（本機）', ' (this computer)')}` : p.name}</option>{/each}
   </select>
  </label>
  {#if c.preset === 'custom'}
   <label class="field">{t('服務網址（通常以 /v1 結尾）', 'Address (usually ending in /v1)')}
    <input type="url" spellcheck="false" placeholder="https://…/v1" bind:value={c.base} onchange={changed} data-testid="ai-base"/>
   </label>
   {#if c.base && !validBase(c.base)}<p class="hint warn">{t('網址要用 https，或這台電腦的 http://localhost。', 'Use an https address, or http://localhost on this computer.')}</p>{/if}
  {/if}
 {/if}
 {#if editing || local}
  <label class="field">{name} API key{local ? t('（選填）', ' (optional)') : ''}
   <input type="password" autocomplete="off" spellcheck="false" placeholder={PROVIDERS.find(p => p.id === c.provider)?.placeholder || '…'} bind:value={c.key} onchange={saveKey} data-testid="ai-key"/>
  </label>
  <p class="hint">{where}{local ? '' : t('金鑰只存在這台裝置，費用由你在該服務的帳號支付；IG 選圖每次約幾美分，整本相簿約十幾到幾十美分（依模型而定）。', ' The key stays on this device and usage is billed to your account there: usually a few cents per post pick and some tens of cents per album, depending on the model.')}</p>
 {:else}
  <div class="ai-key"><span>{name} API key <code>{masked}</code></span>
   <button class="chip small ghost" onclick={() => editing = true}>{t('更換', 'Change')}</button><button class="chip small ghost" onclick={forget}>{t('移除', 'Remove')}</button>
  </div>
 {/if}
 {#if full}
  <div class="ai-model">
   <label class="field">{t('模型', 'Model')}
    {#if c.provider === 'compatible'}
     <input list="ai-model-list" spellcheck="false" placeholder={t('從清單選或輸入名稱（要能看圖片）', 'Choose or type a name (must read images)')} bind:value={c.model} onchange={changed} data-testid="ai-model"/>
     <datalist id="ai-model-list">{#each models as m (m)}<option value={m}></option>{/each}</datalist>
    {:else}
     <select bind:value={c.model} onchange={changed} data-testid="ai-model">
      <option value="">{c.provider === 'claude' ? t(`預設（${CLAUDE_MODEL}）`, `Default (${CLAUDE_MODEL})`) : t('自動選最新的模型', 'Newest model, chosen automatically')}</option>
      {#each models as m (m)}<option value={m}>{m}</option>{/each}
      {#if c.model && !models.includes(c.model)}<option value={c.model}>{c.model}</option>{/if}
     </select>
    {/if}
   </label>
   <button class="chip small ghost" onclick={check} disabled={checking || (!c.key && !local) || (c.provider === 'compatible' && !validBase(c.base))} data-testid="ai-check">{checking ? t('檢查中…', 'Checking…') : t('測試連線', 'Test')}</button>
  </div>
  {#if result}<p class="hint" class:ok={result.ok} class:warn={!result.ok} role="status">{result.ok ? '✓ ' : ''}{result.text}</p>
  {:else if !models.length}<p class="hint">{t('按「測試連線」會確認金鑰並載入可用的模型清單，不會產生費用。', 'Test checks the key and loads the models you can use, at no cost.')}</p>{/if}
 {/if}
 <label class="toggle"><input type="checkbox" bind:checked={c.consent} onchange={changed} data-testid="ai-consent"/>
  {local
   ? t(`同意把縮圖（長邊約 360 px，IG 貼文最多 ${SHORTLIST} 張、相簿最多 ${ALBUM_SHORTLIST} 張）和拍攝時間、星等交給這台電腦上的 ${name} 分析。`, `Allow sending thumbnails (about 360 px; up to ${SHORTLIST} for a post, ${ALBUM_SHORTLIST} for an album) with capture times and ratings to ${name} on this computer.`)
   : t(`同意把縮圖（長邊約 360 px，IG 貼文最多 ${SHORTLIST} 張、相簿最多 ${ALBUM_SHORTLIST} 張）和拍攝時間、星等傳給 ${recipient(c)} 分析；原始照片不會上傳。`, `Allow sending thumbnails (about 360 px; up to ${SHORTLIST} for a post, ${ALBUM_SHORTLIST} for an album) with capture times and ratings to ${recipient(c)}; originals are never uploaded.`)}
 </label>
</div>
