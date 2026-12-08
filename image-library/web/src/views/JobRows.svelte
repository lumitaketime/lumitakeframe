<script>
  /**
   * 進行中與排隊中的背景工作（放在設定的清單裡）：進度、剩餘時間、停止。kinds：只列出這幾種工作。
   * 工作名稱與訊息由引擎提供。
   */
  import { Button, ListRow, ProgressIndicator } from "../ui/index.js";
  import { stopJob } from "../data/find.svelte.js";
  import { t, colon, formatDuration } from "../i18n/index.svelte.js";
  import { app, refresh } from "../lib/state.svelte.js";

  let { kinds = null } = $props();

  const match = (j) => !kinds || kinds.includes(j.kind);
  const active = $derived((app.server?.jobs?.active || []).filter(match));
  const queued = $derived((app.server?.jobs?.queued || []).filter(match));
  const pct = (j) => (j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : null);

  async function stop(id) {
    await stopJob(id).catch(() => {});
    refresh();
  }
</script>

{#each active as j (j.id)}
  {@const p = pct(j)}
  {@const left = formatDuration(j.eta)}
  <ListRow title={j.model ? colon(j.label, j.model) : j.label} subtitle={j.message || ""}
    detail={p === null ? "" : left ? t("job.pctLeft", { pct: p, left }) : `${p}%`}>
    {#snippet trailing()}<Button size="small" variant="borderless" icon="xmark" iconOnly aria-label={t("job.stopNamed", { name: j.label })} onclick={() => stop(j.id)} />{/snippet}
  </ListRow>
  <div class="pad"><ProgressIndicator value={j.total ? j.done / j.total : undefined} label={j.label} /></div>
{/each}
{#each queued as j (j.id)}
  <ListRow title={j.label} subtitle={t("job.queued")}>
    {#snippet trailing()}<Button size="small" variant="borderless" icon="xmark" iconOnly aria-label={t("job.cancelNamed", { name: j.label })} onclick={() => stop(j.id)} />{/snippet}
  </ListRow>
{/each}

<style>
  .pad { padding: 0 var(--space-3) var(--space-2); }
</style>
