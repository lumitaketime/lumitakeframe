<script lang="ts">
 // The user's own Anthropic API key and their consent to send thumbnails, for Claude photo picks
 // and album plans. Both stay in this browser (or the Mac app) only.
 import {t, ui} from '../i18n.svelte.ts';
 import {ALBUM_SHORTLIST, checkKey, claudeConsent, claudeKey, ClaudeError, setClaudeConsent, setClaudeKey, SHORTLIST} from '../claude.ts';

 let {onchange, test = false}: {onchange?: () => void; test?: boolean} = $props();

 let key = $state(claudeKey());
 let consent = $state(claudeConsent());
 let editing = $state(!claudeKey());
 const masked = $derived(key ? `${key.slice(0, 7)}…${key.slice(-4)}` : '');
 let checking = $state(false), result = $state<{ok: boolean; text: string} | null>(null);
 function save() { setClaudeKey(key); editing = !key; result = null; onchange?.(); }
 function forget() { key = ''; setClaudeKey(''); editing = true; result = null; onchange?.(); }
 async function check() {
  checking = true; result = null;
  try {await checkKey(key, ui.lang === 'zh'); result = {ok: true, text: t('連線成功，金鑰可以使用。', 'Connected: the key works.')};}
  catch (e) {result = {ok: false, text: e instanceof ClaudeError ? e.message : t('無法確認金鑰，請稍後再試。', 'Could not check the key; try again later.')};}
  checking = false;
 }
</script>

<div class="claude-box">
 {#if editing}
  <label class="field">Anthropic API key
   <input type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" bind:value={key} onchange={save} data-testid="claude-key"/>
  </label>
  <p class="hint">{t('到 Claude Console（platform.claude.com）建立 API key 後貼上。金鑰只存在這台裝置，費用由你的 Anthropic 帳號支付；IG 選圖每次約幾美分到十幾美分，整本相簿約十幾到幾十美分。', 'Create an API key in the Claude Console (platform.claude.com) and paste it here. It stays on this device and usage is billed to your Anthropic account, usually a few cents per post pick and some tens of cents per album.')}</p>
 {:else}
  <div class="claude-key"><span>API key <code>{masked}</code></span>
   {#if test}<button class="chip small ghost" onclick={check} disabled={checking} data-testid="claude-check">{checking ? t('檢查中…', 'Checking…') : t('測試連線', 'Test')}</button>{/if}
   <button class="chip small ghost" onclick={() => editing = true}>{t('更換', 'Change')}</button><button class="chip small ghost" onclick={forget}>{t('移除', 'Remove')}</button>
  </div>
  {#if result}<p class="hint" class:ok={result.ok} class:warn={!result.ok} role="status">{result.ok ? '✓ ' : ''}{result.text}</p>{/if}
 {/if}
 <label class="toggle"><input type="checkbox" bind:checked={consent} onchange={() => {setClaudeConsent(consent); onchange?.();}} data-testid="claude-consent"/>
  {t(`同意把縮圖（長邊約 360 px，IG 貼文最多 ${SHORTLIST} 張、相簿最多 ${ALBUM_SHORTLIST} 張）和拍攝時間、星等傳給 Anthropic 分析；原始照片不會上傳。`, `Allow sending thumbnails (about 360 px; up to ${SHORTLIST} for a post, ${ALBUM_SHORTLIST} for an album) with capture times and ratings to Anthropic; originals are never uploaded.`)}
 </label>
</div>
