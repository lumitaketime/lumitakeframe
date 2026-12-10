<script lang="ts">
 // About Lumitake Album: who made it, how to reach them, the terms it comes under and the parts
 // of others it is built with. The full texts open inside the sheet, so they read offline too.
 import {AUTHOR, CONTACT, CREDITS, SOURCE, TERMS, YEAR} from '../about.ts';
 import {build} from '../diagnostics.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import Icon from './Icon.svelte';

 let {onclose}: {onclose: () => void} = $props();
 let copied = $state(false), all = $state(false);
 let full: {title: string; text: string} | null = $state(null);

 async function copy() {
  try {await navigator.clipboard.writeText(CONTACT);}
  catch {
   // Older engines: copy through a hidden field.
   const f = document.createElement('textarea'); f.value = CONTACT; document.body.append(f); f.select(); document.execCommand('copy'); f.remove();
  }
  copied = true; setTimeout(() => copied = false, 1600);
 }
 async function open(title: string, path: string) {
  full = {title, text: t('載入中…', 'Loading…')};
  try {const r = await fetch(path); full = {title, text: r.ok ? await r.text() : t('找不到這份文件。', 'This document is missing.')};}
  catch {full = {title, text: t('找不到這份文件。', 'This document is missing.')};}
 }
 const key = (e: KeyboardEvent) => {if (e.key === 'Escape') {e.stopPropagation(); if (full) full = null; else onclose();}};
</script>

<svelte:window onkeydown={key}/>
<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal about" role="dialog" aria-modal="true" aria-labelledby="about-title" data-testid="about">
  <button class="icon-btn about-close" onclick={onclose} aria-label={t('關閉', 'Close')}><Icon name="close"/></button>
  {#if full}
   <div class="about-doc">
    <button class="chip" onclick={() => full = null}><Icon name="back" size={14}/>{t('關於', 'About')}</button>
    <h2 id="about-title">{full.title}</h2>
    <pre>{full.text}</pre>
   </div>
  {:else}
   <header class="about-head">
    <img class="about-icon" src="./album-icon.svg" alt="" width="88" height="88"/>
    <h2 id="about-title">Lumitake Album</h2>
    <p class="about-sub">{t('相簿排版、幻燈片與相片牆', 'Albums, slideshows and photo walls')}</p>
    <p class="about-ver">{t('版本', 'Version')} {build.version}{build.commit ? ` (${build.commit})` : ''} · © {YEAR} {AUTHOR}</p>
   </header>

   <h3>{t('聯絡', 'Contact')}</h3>
   <div class="about-box about-contact">
    <span data-testid="about-contact">{CONTACT}</span>
    <button class="btn small" onclick={copy} aria-live="polite">{copied ? t('已拷貝', 'Copied') : t('拷貝', 'Copy')}</button>
   </div>

   <h3>{t('使用條款', 'Terms of use')}</h3>
   <div class="about-box">
    {#each TERMS as term (term.en[0])}
     {@const [title, text] = ui.lang === 'zh' ? term.zh : term.en}
     <div class="about-row"><b>{title}</b><span>{text}</span></div>
    {/each}
    <button class="about-link" onclick={() => open(t('完整授權條款', 'Full license'), './licenses/application.txt')}>{t('閱讀完整授權條款', 'Read the full license')}</button>
   </div>
   <p class="hint">{t(`轉載、分享或改作時，請標示原作者 ${AUTHOR} 並附上授權條款連結。`, `When you share or adapt it, credit ${AUTHOR} and link the license.`)} <a href={SOURCE} target="_blank" rel="noreferrer">{t('專案來源', 'Project source')}</a></p>

   <h3>{t('第三方元件與資料', 'Third-party components and data')}</h3>
   <div class="about-box">
    <button class="about-more" onclick={() => all = !all} aria-expanded={all}>
     <span>{all ? t('收合', 'Hide') : t(`顯示全部 ${CREDITS.length} 項`, `Show all ${CREDITS.length}`)}</span><Icon name={all ? 'down' : 'right'} size={16}/>
    </button>
    {#if all}
     <ul class="about-credits" data-testid="about-credits">
      {#each CREDITS as c (c.name)}
       <li>
        <a href={c.url} target="_blank" rel="noreferrer"><b>{c.name}</b>{#if c.version} <small>{c.version}</small>{/if}</a>
        <span class="about-license">{c.license}</span>
        <span class="about-what">{t(c.zh, c.en)}</span>
       </li>
      {/each}
     </ul>
     <button class="about-link" onclick={() => open(t('第三方授權聲明', 'Third-party notices'), './THIRD-PARTY-NOTICES.txt')}>{t('閱讀完整第三方聲明', 'Read the full third-party notices')}</button>
    {/if}
   </div>
   <p class="hint">{t('這些元件與資料各自依原本的授權使用，不受上方條款影響。', 'Each of these keeps its own license; the terms above do not change them.')}</p>
   <p class="hint about-thanks">{t('靈感致敬', 'Inspired by')} <a href="https://github.com/ssssota/exif.photos" target="_blank" rel="noreferrer">ssssota · exif.photos</a></p>
  {/if}
 </div>
</div>
