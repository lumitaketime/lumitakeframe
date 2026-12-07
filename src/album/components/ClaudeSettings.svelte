<script lang="ts">
 // The user's own Anthropic API key and their consent to send thumbnails, for Claude photo picks.
 // Both stay in this browser (or the Mac app) only.
 import {t} from '../i18n.svelte.ts';
 import {claudeConsent, claudeKey, setClaudeConsent, setClaudeKey, SHORTLIST} from '../claude.ts';

 let key = $state(claudeKey());
 let consent = $state(claudeConsent());
 let editing = $state(!claudeKey());
 const masked = $derived(key ? `${key.slice(0, 7)}…${key.slice(-4)}` : '');
 function save() { setClaudeKey(key); editing = !key; }
 function forget() { key = ''; setClaudeKey(''); editing = true; }
</script>

<div class="claude-box">
 {#if editing}
  <label class="field">Anthropic API key
   <input type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" bind:value={key} onchange={save}/>
  </label>
  <p class="hint">{t('到 Claude Console（platform.claude.com）建立 API key 後貼上。金鑰只存在這台裝置，費用由你的 Anthropic 帳號支付；每次選圖約幾美分到十幾美分。', 'Create an API key in the Claude Console (platform.claude.com) and paste it here. It stays on this device and usage is billed to your Anthropic account, usually a few cents to a little over ten cents per pick.')}</p>
 {:else}
  <div class="claude-key"><span>API key <code>{masked}</code></span><button class="chip small ghost" onclick={() => editing = true}>{t('更換', 'Change')}</button><button class="chip small ghost" onclick={forget}>{t('移除', 'Remove')}</button></div>
 {/if}
 <label class="toggle"><input type="checkbox" bind:checked={consent} onchange={() => setClaudeConsent(consent)}/>
  {t(`同意把最多 ${SHORTLIST} 張縮圖（長邊約 360 px）和拍攝時間、星等傳給 Anthropic 分析；原始照片不會上傳。`, `Allow sending up to ${SHORTLIST} thumbnails (about 360 px) with capture times and ratings to Anthropic; originals are never uploaded.`)}
 </label>
</div>
