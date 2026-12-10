<script>
  /**
   * 設定 → 照片 → AI：新的 AI 模型。
   * - 每週檢查一次（可以關、可以按「立即檢查」）：下載 Re'memor 的推薦清單，並看看 Ollama 上有沒有新推出的視覺模型
   * - 只下載公開的模型清單，不送出任何檔案資料；新推出、還沒實測的模型不會自動下載或使用
   * - 每個模型可以「下載」（先確認大小），下載好可以「實測比較」：用自己的照片和現在的模型比一比再決定
   */
  import { Alert, Button, List, ListRow, Toggle } from "../ui/index.js";
  import { api } from "../lib/api.js";
  import { loadModels, saveSetting } from "../data/settings.js";
  import { downloadModel } from "../data/assistant.js";
  import { compareTarget } from "../lib/modelpick.svelte.js";
  import { app, toast, refresh } from "../lib/state.svelte.js";
  import { t, i18n, formatNumber, formatDateTime, formatDate, joinList } from "../i18n/index.svelte.js";

  let models = $state(null);
  let checking = $state(false);
  let asking = $state(null); // { name, size_gb }
  let markedSeen = false;

  async function load() {
    try {
      models = await loadModels();
      if (!markedSeen && models?.feed?.fresh?.length) {
        markedSeen = true;
        api("/api/models/seen", { body: {} }).catch(() => {}); // 看過了：不再提醒同一批（這次的「新」標記照樣顯示）
      }
    } catch {
      /* Ollama 沒開時上面的區塊會說明 */
    }
  }
  $effect(() => {
    app.refreshKey;
    load();
  });

  const feed = $derived(models?.feed || null);
  const en = $derived(i18n.locale.startsWith("en"));
  const note = (m) => (en && m.note_en) || m.note;
  // 推薦清單裡新加入、還沒實測的
  const untested = $derived((models?.recommended || []).filter((m) => m.kind === "vision" && !m.verified));
  const pulls = $derived((app.server?.jobs?.active || []).filter((j) => j.kind === "pull"));
  const pulling = (name) => pulls.find((j) => j.model === name);
  const pct = (j) => (j.total ? `${Math.round((j.done / j.total) * 100)}%` : "…");
  let wasPulling = false;
  $effect(() => {
    const busy = pulls.length > 0;
    if (wasPulling && !busy) load();
    wasPulling = busy;
  });

  const status = $derived.by(() => {
    if (!feed) return "";
    const parts = [t("mf.version", { date: formatDate(new Date(feed.updated + "T00:00:00")) })];
    parts.push(feed.checked_at ? t("mf.checked", { time: formatDateTime(new Date(feed.checked_at)) }) : t("mf.never"));
    return parts.join(" · ");
  });

  async function checkNow() {
    checking = true;
    try {
      const r = await api("/api/models/check", { body: {} });
      toast(r.ok ? t("mf.checkedNow") : t("mf.checkFailed"), r.ok ? "info" : "error");
      markedSeen = false;
      await load();
    } catch (e) {
      toast(e.message, "error");
    } finally {
      checking = false;
    }
  }
  async function setAuto(on) {
    try {
      await saveSetting("model_check", on ? 1 : 0);
      models = { ...models, feed: { ...feed, auto: on } };
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function pull() {
    const name = asking.name;
    asking = null;
    try {
      await downloadModel(name);
      toast(t("ai.downloading", { model: name }));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  function compare(name) {
    compareTarget.name = name;
  }
  const fitText = (fit) => t(`mf.fit.${fit}`);
</script>

{#snippet modelRow(name, size, fit, installed, subtitle)}
  <ListRow title={name} subtitle={[`${formatNumber(size)} GB`, fitText(fit), subtitle].filter(Boolean).join(" · ")}>
    {#snippet trailing()}
      {#if pulling(name)}<span class="mac-callout sub">{t("mf.downloading", { pct: pct(pulling(name)) })}</span>
      {:else if installed}<Button size="small" variant="bordered" onclick={() => compare(name)}>{t("mf.compare")}</Button>
      {:else}<Button size="small" variant="bordered" icon="arrow-down" disabled={!models?.ollama_ok} onclick={() => (asking = { name, size_gb: size })}>{t("mf.download")}</Button>{/if}
    {/snippet}
  </ListRow>
{/snippet}

{#if feed}
  <List header={t("mf.title")} footer={t("mf.footer")}>
    <ListRow title={t("mf.auto")} subtitle={status}>
      {#snippet trailing()}
        <Button size="small" variant="bordered" loading={checking} onclick={checkNow}>{t("mf.checkNow")}</Button>
        <Toggle checked={feed.auto} onchange={setAuto} aria-label={t("mf.auto")} />
      {/snippet}
    </ListRow>
    {#if feed.errors.length}
      <ListRow title={t("mf.lastFailed")} subtitle={feed.failed?.length ? `${joinList(feed.failed.map((k) => t(`mf.failed.${k}`)))}${t("mf.failedHint")}` : joinList(feed.errors)} icon="exclamation-triangle" iconTint="orange" />
    {/if}
  </List>

  {#if untested.length}
    <List header={t("mf.curated")} footer={t("mf.curatedFooter")}>
      {#each untested as m (m.name)}
        {@render modelRow(m.name, m.size_gb, m.fit, m.installed, "")}
        <p class="note mac-callout">{note(m)}</p>
      {/each}
    </List>
  {/if}

  {#if feed.discovered.length}
    <List header={t("mf.ollama")} footer={t("mf.ollamaFooter")}>
      {#each feed.discovered as d (d.name)}
        <div class="family">
          <div class="head"><b class="mac-headline">{d.title}</b>{#if d.fresh}<span class="new mac-caption-1">{t("mf.new")}</span>{/if}
            {#if d.updated}<span class="sub mac-caption-1">{t("mf.updatedOn", { when: d.updated })}</span>{/if}</div>
          {#if d.description}<p class="desc mac-callout" lang="en">{d.description}</p>{/if}
        </div>
        {#each d.tags as tag (tag.name)}
          {@render modelRow(tag.name, tag.size_gb, tag.fit, tag.installed, t("mf.needRam", { ram: tag.min_ram }))}
        {/each}
      {/each}
    </List>
  {/if}
{/if}

{#if asking}
  <div class="backdrop">
    <Alert title={t("mf.askTitle", { model: asking.name })} message={t("mf.askMessage", { size: formatNumber(asking.size_gb) })}
      actions={[
        { label: t("mf.download"), role: "default", onPress: pull },
        { label: t("common.cancel"), role: "cancel", onPress: () => (asking = null) },
      ]} />
  </div>
{/if}

<style>
  .sub { color: var(--label-secondary); }
  .note, .desc { margin: 0; padding: 0 var(--space-3) var(--space-3); color: var(--label-secondary); }
  .family { padding: var(--space-3) var(--space-3) var(--space-1); display: flex; flex-direction: column; gap: var(--space-1); }
  .head { display: flex; align-items: baseline; gap: var(--space-2); flex-wrap: wrap; }
  .desc { padding: 0; }
  .new { color: var(--system-blue); border: 1px solid currentColor; border-radius: var(--radius-sm); padding: 0 var(--space-1); }
  .backdrop { position: fixed; inset: 0; z-index: 320; display: flex; align-items: center; justify-content: center; background: var(--media-scrim-light); }
</style>
