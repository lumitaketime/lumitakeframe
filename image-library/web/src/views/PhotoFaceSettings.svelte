<script>
  /**
   * 設定 → 照片 → 人臉：自動找出照片裡的人臉，把同一個人放在一起，命名後可以搜尋名字。
   * 全部在這台電腦上運算，臉部特徵只存在這台電腦。重新分群會保留已命名的人物與本人改過的結果（核心原則八）。
   */
  import { Button, List, ListRow, PopUpButton, Toggle } from "../ui/index.js";
  import JobRows from "./JobRows.svelte";
  import { clearFaces, deleteExtraModel, loadFaceModels, startJob } from "../data/photoSettings.js";
  import { t, tOr, formatNumber } from "../i18n/index.svelte.js";
  import { app, refresh, toast } from "../lib/state.svelte.js";
  import { confirm } from "../lib/actions.js";

  let { settings, set } = $props();

  const s = $derived(app.server);
  let list = $state([]);
  $effect(() => {
    app.refreshKey;
    loadFaceModels().then((d) => (list = d)).catch(() => {});
  });

  const pulling = (name) => (s?.jobs?.active || []).find((j) => j.kind === "face_model" && j.model === name) || null;
  const label = (m) => tOr(`pface.m.${m.name}`, m.label);
  const note = (m) => (m.custom && !m.url ? t("pface.customEmpty") : tOr(`pface.m.${m.name}.note`, m.note));
  const size = (m) => (m.download_mb ? t("pface.size", { dl: formatNumber(m.download_mb), disk: formatNumber(m.disk_mb) }) : "");
  const ready = $derived(!!list.find((m) => m.active)?.installed);

  async function run(kind, extra = {}) {
    try {
      await startJob(kind, extra);
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function use(name) {
    if (settings.face_model !== name && s?.stats?.faces) {
      if (!(await confirm(t("pface.switchTitle"), t("pface.switchMessage"), { ok: t("pface.switch"), danger: true }))) return;
    }
    await set("face_model", name);
    list = await loadFaceModels();
    refresh();
  }
  async function remove(m) {
    if (!(await confirm(t("pface.deleteTitle", { name: label(m) }), t("pface.deleteMessage"), { ok: t("pai.installed.delete"), danger: true }))) return;
    await deleteExtraModel("faces", m.name).catch((e) => toast(e.message, "error"));
    list = await loadFaceModels();
  }
  async function clearAll() {
    if (!(await confirm(t("pface.clearTitle"), t("pface.clearMessage"), { ok: t("pface.clear"), danger: true }))) return;
    await clearFaces();
    toast(t("pface.cleared"));
    refresh();
  }
</script>

{#if settings}
  <List header={t("pface.title")} footer={t("pface.footer")}>
    <ListRow title={t("pface.enabled")} subtitle={t("pface.enabledHint")}>
      {#snippet trailing()}<Toggle checked={!!settings.face_enabled} onchange={(v) => set("face_enabled", v ? 1 : 0)} aria-label={t("pface.enabled")} />{/snippet}
    </ListRow>
    <ListRow title={t("pface.strict")}>
      {#snippet trailing()}<PopUpButton value={String(settings.face_similarity)} onchange={(v) => set("face_similarity", Number(v))}
        options={[["42", "loose"], ["50", "normal"], ["58", "strict"]].map(([v, k]) => ({ value: v, label: t(`pface.strict.${k}`) }))} />{/snippet}
    </ListRow>
    <ListRow title={t("pface.minFaces")} subtitle={t("pface.minFacesHint")}>
      {#snippet trailing()}<PopUpButton value={String(settings.face_min_faces)} onchange={(v) => set("face_min_faces", Number(v))}
        options={[2, 3, 5, 10].map((n) => ({ value: String(n), label: t("pface.times", { n }) }))} />{/snippet}
    </ListRow>
  </List>

  <List header={t("pface.models")} footer={t("pface.modelsFooter")}>
    {#each list as m (m.name)}
      {@const job = pulling(m.name)}
      <ListRow title={label(m)} subtitle={[note(m), size(m)].filter(Boolean).join(" · ")} detail={m.active ? t("pface.inUse") : ""}>
        {#snippet trailing()}
          <span class="acts">
            {#if !m.installed}
              <Button size="small" variant="bordered" icon="arrow-down" disabled={!!job || (m.custom && !m.url)} onclick={() => run("face_model", { model: m.name })}>
                {job?.total ? `${Math.round((job.done / job.total) * 100)}%` : t("ai.setup.download")}</Button>
            {:else if !m.active}
              <Button size="small" variant="bordered" onclick={() => use(m.name)}>{t("pai.use")}</Button>
              <Button size="small" variant="borderless" icon="trash" iconOnly aria-label={t("pface.deleteTitle", { name: label(m) })} onclick={() => remove(m)} />
            {/if}
          </span>
        {/snippet}
      </ListRow>
    {/each}
  </List>

  <List header={t("pface.progress")} footer={t("pface.progressFooter")}>
    {#if s?.stats}
      <ListRow title={t("pface.found", { faces: formatNumber(s.stats.faces), people: formatNumber(s.stats.people) })}
        subtitle={s.stats.faces_pending ? t("pface.pending", { n: formatNumber(s.stats.faces_pending) }) : ""} />
    {/if}
    <JobRows kinds={["faces", "cluster", "face_model"]} />
    <div class="pad acts">
      <Button variant="borderedProminent" disabled={!ready} onclick={() => run("faces")}>{t("pface.detect")}</Button>
      <Button variant="bordered" onclick={() => run("cluster")}>{t("pface.recluster")}</Button>
      <Button variant="borderless" role="destructive" onclick={clearAll}>{t("pface.clearTitle")}</Button>
    </div>
  </List>
{/if}

<style>
  .pad { padding: var(--space-2) var(--space-3); }
  .acts { display: inline-flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
</style>
