<script>
  /**
   * 設定 → AI 助理 →「AI 讀懂文件」：晚上（AI 時段）讓這台電腦上的模型一份一份讀文件，記下摘要、種類、主題；
   * 之後可以用描述找檔案，分類與助理也更準。先用快的模型讀一輪，再用中文最好的模型精讀最近幾年的。
   * 這裡看得到進度、用哪些模型、預估還要多久，也可以馬上開始或停止。只在這台電腦上，不上傳。
   */
  import { Alert, Button, List, ListRow, ProgressIndicator, Toggle } from "../ui/index.js";
  import { api } from "../lib/api.js";
  import { downloadModel } from "../data/assistant.js";
  import { t, formatNumber, formatDuration } from "../i18n/index.svelte.js";
  import { app, toast, refresh } from "../lib/state.svelte.js";

  let { settings, set } = $props();
  let st = $state(null);
  let confirmPull = $state("");

  async function load() {
    try {
      st = await api("/api/understand/status", { quiet: true });
    } catch {
      /* Ollama 沒開等：上面的 Ollama 區塊會說明 */
    }
  }
  $effect(() => {
    app.refreshKey;
    load();
  });
  const job = $derived([...(app.server?.jobs?.active || [])].find((j) => j.kind === "understand") || null);
  const queued = $derived((app.server?.jobs?.queued || []).some((j) => j.kind === "understand"));
  let was = false;
  $effect(() => {
    const now = !!job || queued;
    if (was && !now) load();
    was = now;
  });
  const todo = $derived(st ? st.todo_fast + st.todo_fine : 0);
  const pulling = $derived((name) => (app.server?.jobs?.active || []).find((j) => j.kind === "pull" && j.model === name));

  async function start() {
    try {
      await api("/api/understand/start", { body: {} });
      toast(t("und.started"));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function stop() {
    if (!job) return;
    try {
      await api("/api/jobs/stop", { body: { id: job.id } });
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function pull() {
    const name = confirmPull;
    confirmPull = "";
    try {
      await downloadModel(name);
      toast(t("ai.downloading", { model: name }));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
</script>

{#if st && settings}
  <List header={t("und.settings")} footer={t("und.footer")}>
    <ListRow title={t("und.auto")} subtitle={t("und.autoHint")}>
      {#snippet trailing()}<Toggle checked={settings.auto_understand !== 0 && settings.auto_understand !== "0"}
        onchange={(v) => set("auto_understand", v ? 1 : 0)} aria-label={t("und.auto")} />{/snippet}
    </ListRow>
    <ListRow title={t("und.progress", { done: formatNumber(st.done), total: formatNumber(st.total) })}
      subtitle={todo ? t("und.todo", { fast: formatNumber(st.todo_fast), fine: formatNumber(st.todo_fine), eta: formatDuration(st.eta_seconds) || "—" })
        : st.total ? t("und.allDone") : t("und.noDocs")}>
      {#snippet trailing()}
        {#if job || queued}<Button size="small" variant="bordered" onclick={stop} disabled={!job}>{t("drives.stop")}</Button>
        {:else}<Button size="small" variant="borderedProminent" icon="sparkles" disabled={!todo || !st.models.fast} onclick={start}>{t("und.start")}</Button>{/if}
      {/snippet}
    </ListRow>
    {#if job}
      <div class="pad">
        <ProgressIndicator value={job.total ? job.done / job.total : undefined} label={t("und.reading")} />
        <p class="mac-caption-1 sub">{job.message}</p>
      </div>
    {:else if todo && !st.allowed_now}
      <ListRow title={t("und.waiting")} subtitle={st.reason} />
    {/if}
    {#each [["fast", st.suggest.fast], ["fine", st.suggest.fine]] as [which, name] (which)}
      {@const using = st.models[which]}
      <ListRow title={t(`und.model.${which}`)} subtitle={t(`und.model.${which}Hint`)} detail={using || ""}>
        {#snippet trailing()}
          {#if !using && pulling(name)}<span class="mac-caption-1 sub">{t("ai.setup.downloading", { model: name })}</span>
          {:else if !using && st.ollama}<Button size="small" variant="bordered" icon="arrow-down" onclick={() => (confirmPull = name)}>{t("und.download", { model: name })}</Button>{/if}
        {/snippet}
      </ListRow>
    {/each}
  </List>
{/if}

{#if confirmPull}
  <div class="backdrop">
    <Alert title={t("ai.setup.confirmTitle", { model: confirmPull })} message={t("und.pullMessage")} actions={[
      { label: t("ai.setup.download"), role: "default", onPress: pull },
      { label: t("common.cancel"), role: "cancel", onPress: () => (confirmPull = "") },
    ]} />
  </div>
{/if}

<style>
  .pad { padding: var(--space-1) var(--space-4) var(--space-3); display: flex; flex-direction: column; gap: var(--space-1); }
  .sub { margin: 0; color: var(--label-secondary); }
  .backdrop { position: fixed; inset: 0; z-index: 320; display: flex; align-items: center; justify-content: center; background: var(--media-scrim-light); }
</style>
