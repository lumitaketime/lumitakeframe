<script>
  /**
   * 設定 → 照片 → 圖像搜尋：
   * - 用 AI 把搜尋詞翻成中英文同義詞（「貓」也找 cat、kitten）：用看照片的模型或另外指定的文字模型
   * - 圖像搜尋（多語言 CLIP）：直接用文字比對畫面內容，不必等 AI 描述做完；模型在這台電腦上執行
   */
  import { Button, List, ListRow, Toggle } from "../ui/index.js";
  import JobRows from "./JobRows.svelte";
  import { deleteExtraModel, loadClipModels, startJob } from "../data/photoSettings.js";
  import { t, tOr, formatNumber } from "../i18n/index.svelte.js";
  import { app, refresh, toast } from "../lib/state.svelte.js";
  import { confirm } from "../lib/actions.js";

  let { settings, set } = $props();

  const s = $derived(app.server);
  let list = $state([]);
  $effect(() => {
    app.refreshKey;
    loadClipModels().then((d) => (list = d)).catch(() => {});
  });

  const pulling = (name) => (s?.jobs?.active || []).find((j) => j.kind === "clip_model" && j.model === name) || null;
  const label = (m) => tOr(`psearch.m.${m.name}`, m.label);
  const note = (m) => (m.custom && !m.repo ? t("psearch.customEmpty") : m.custom ? m.repo : tOr(`psearch.m.${m.name}.note`, m.note));
  const ready = $derived(!!list.find((m) => m.active)?.installed);
  const textModel = $derived(settings?.text_model || settings?.vision_model_effective || "");

  async function run(kind, extra = {}) {
    try {
      await startJob(kind, extra);
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function setClip(on) {
    await set("clip_enabled", on ? 1 : 0);
    if (on && ready) run("clip");
  }
  async function use(name) {
    await set("clip_model", name);
    list = await loadClipModels();
    run("clip");
  }
  async function remove(m) {
    if (!(await confirm(t("pface.deleteTitle", { name: label(m) }), t("pface.deleteMessage"), { ok: t("pai.installed.delete"), danger: true }))) return;
    await deleteExtraModel("clip", m.name).catch((e) => toast(e.message, "error"));
    list = await loadClipModels();
  }
</script>

{#if settings}
  <List header={t("psearch.rewrite")} footer={textModel ? t("psearch.rewriteFooter", { model: textModel }) : t("psearch.rewriteFooterNone")}>
    <ListRow title={t("psearch.rewriteOn")} subtitle={t("psearch.rewriteHint")}>
      {#snippet trailing()}<Toggle checked={!!settings.query_rewrite} onchange={(v) => set("query_rewrite", v ? 1 : 0)} aria-label={t("psearch.rewriteOn")} />{/snippet}
    </ListRow>
  </List>

  <List header={t("psearch.clip")} footer={t("psearch.clipFooter")}>
    <ListRow title={t("psearch.clipOn")} subtitle={t("psearch.clipHint")}>
      {#snippet trailing()}<Toggle checked={!!settings.clip_enabled} onchange={setClip} aria-label={t("psearch.clipOn")} />{/snippet}
    </ListRow>
    {#each list as m (m.name)}
      {@const job = pulling(m.name)}
      <ListRow title={label(m)} subtitle={note(m)} detail={m.active ? t("pface.inUse") : ""}>
        {#snippet trailing()}
          <span class="acts">
            {#if !m.installed}
              <Button size="small" variant="bordered" icon="arrow-down" disabled={!!job || (m.custom && !m.repo)} onclick={() => run("clip_model", { model: m.name })}>
                {job?.total ? `${Math.round((job.done / job.total) * 100)}%` : t("ai.setup.download")}</Button>
            {:else if !m.active}
              <Button size="small" variant="bordered" onclick={() => use(m.name)}>{t("pai.use")}</Button>
              <Button size="small" variant="borderless" icon="trash" iconOnly aria-label={t("pface.deleteTitle", { name: label(m) })} onclick={() => remove(m)} />
            {/if}
          </span>
        {/snippet}
      </ListRow>
    {/each}
    {#if s?.stats}
      <ListRow title={t("psearch.indexed", { done: formatNumber(s.stats.clip_done), total: formatNumber(s.stats.images) })} />
    {/if}
    <JobRows kinds={["clip", "clip_model"]} />
    <div class="pad"><Button variant="bordered" disabled={!ready} onclick={() => run("clip")}>{t("psearch.build")}</Button></div>
  </List>
{/if}

<style>
  .pad { padding: var(--space-2) var(--space-3); }
  .acts { display: inline-flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
</style>
