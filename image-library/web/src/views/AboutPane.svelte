<script>
  /**
   * 設定 → 關於：名稱、版本、作者與聯絡方式、使用條款、第三方元件與資料的授權；
   * 「技術資訊」（附加工具有沒有裝、資料放在哪裡）平常收起來，回報問題時才需要。
   */
  import { Button, List, ListRow } from "../ui/index.js";
  import Wordmark from "../components/Wordmark.svelte";
  import { ABOUT, THIRD_PARTY } from "../lib/about.js";
  import { copyText } from "../lib/actions.js";
  import { t, i18n } from "../i18n/index.svelte.js";
  import { app } from "../lib/state.svelte.js";

  const licenseUrl = $derived(ABOUT.license.url[i18n.locale] || ABOUT.license.url.en);
  let showThird = $state(false);
  let showTech = $state(false);
  const tools = $derived(app.server?.tools ? [["exiftool", "padv.tool.exiftool"], ["ffmpeg", "padv.tool.ffmpeg"], ["heif", "padv.tool.heif"]] : []);
</script>

<div class="head">
  <img src="/icon.png" alt="" width="64" height="64" />
  <Wordmark size={28} />
  <span class="mac-callout sub">{t("about.tagline")}</span>
  <span class="mac-footnote sub">{t("about.version", { v: app.server?.version || "—" })} · © {ABOUT.year} {ABOUT.author}</span>
</div>

<List header={t("about.contact")}>
  <ListRow title={ABOUT.email}>
    {#snippet trailing()}<Button size="small" variant="bordered" onclick={() => copyText(ABOUT.email)}>{t("about.copy")}</Button>{/snippet}
  </ListRow>
</List>

<List header={t("about.terms")} footer={t("about.termsFooter", { name: ABOUT.author })}>
  <ListRow title={t("about.license")} subtitle={ABOUT.license.short} />
  {#each ABOUT.license.terms as k (k)}
    <ListRow title={t(`about.term.${k}`)} subtitle={t(`about.term.${k}.hint`, { name: ABOUT.author })} />
  {/each}
  <div class="pad"><a class="link mac-callout" href={licenseUrl} target="_blank" rel="noopener">{t("about.readLicense")}</a></div>
</List>

<List header={t("about.third")} footer={t("about.thirdFooter")}>
  {#if showThird}
    {#each THIRD_PARTY as p (p.key || p.name)}
      <ListRow title={p.key ? t(`about.tp.${p.key}`) : p.name} detail={p.licenseKey ? t(`about.lic.${p.licenseKey}`) : p.license} />
    {/each}
  {:else}
    <ListRow title={t("about.thirdShow", { n: THIRD_PARTY.length })} accessory="disclosure" onclick={() => (showThird = true)} />
  {/if}
</List>

<List header={t("about.tech")} footer={showTech ? t("padv.toolsFooter") : ""}>
  {#if showTech}
    {#each tools as [key, label] (key)}
      <ListRow title={t(label)} detail={app.server.tools[key] ? t("padv.tool.ok") : t("padv.tool.missing")} />
    {/each}
    {#if app.server?.home}<ListRow title={t("padv.home")} subtitle={app.server.home} />{/if}
  {:else}
    <ListRow title={t("about.techShow")} accessory="disclosure" onclick={() => (showTech = true)} />
  {/if}
</List>

<style>
  .head { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); text-align: center; padding: var(--space-3) 0; }
  .sub { color: var(--label-secondary); }
  .pad { padding: var(--space-2) var(--space-3); }
  .link { color: var(--accent); text-decoration: none; }
  .link:hover { text-decoration: underline; }
  .link:focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 2px; border-radius: var(--radius-sm); }
</style>
