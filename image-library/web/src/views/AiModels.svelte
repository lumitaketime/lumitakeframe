<script>
  /**
   * 設定 → AI → 模型：AI 相關的模型只在這裡選、這裡管。
   * 1. 這台電腦的 AI（Ollama）：有沒有裝、有沒有開，晶片與記憶體。
   * 2. 每件事用的模型：助理、看照片可以自己選（預設「自動」＝依這台電腦挑實測過、跑得動、品質最好的）；
   *    讀文件、用意思找文件、用畫面找照片、人臉辨識只顯示現在用哪個，點一下到那個功能的設定。
   * 3. 新的 AI 模型、實測比較。
   * 4. 已下載的模型：每個佔多少空間、用在哪些工作，不用的可以刪掉（先確認）。
   * 下載模型是唯一會連網的時候，一律先問本人（核心原則二）。
   */
  import { Alert, Button, List, ListRow, PopUpButton } from "../ui/index.js";
  import OllamaSetup from "./OllamaSetup.svelte";
  import ModelUpdates from "./ModelUpdates.svelte";
  import ModelCompare from "./ModelCompare.svelte";
  import { api } from "../lib/api.js";
  import { loadModels } from "../data/settings.js";
  import { downloadModel } from "../data/assistant.js";
  import { confirm } from "../lib/actions.js";
  import { settingsPath } from "../lib/settings.js";
  import { navigate } from "../lib/router.svelte.js";
  import { t, tOr, formatBytes, joinList } from "../i18n/index.svelte.js";
  import { app, toast, refresh } from "../lib/state.svelte.js";

  let { settings, set } = $props();

  let models = $state(null); // /api/models：已下載、推薦清單、這台電腦
  let disk = $state(null); // /api/models/disk：每個模型的大小與用途
  const load = () => {
    loadModels().then((d) => (models = d)).catch(() => {});
    api("/api/models/disk", { quiet: true }).then((d) => (disk = d)).catch(() => {});
  };
  $effect(() => {
    app.refreshKey;
    load();
  });

  const machine = $derived(models?.machine || null);
  const installed = $derived((models?.installed || []).map((m) => m.name));
  const embeds = $derived((models?.recommended || []).filter((m) => m.kind === "embed").map((m) => m.name));
  const vision = $derived((models?.recommended || []).filter((m) => m.kind === "vision"));
  const same = (a, b) => {
    const n = (x) => (x.includes(":") ? x : `${x}:latest`);
    return !!a && !!b && n(a) === n(b);
  };
  const isInstalled = (name) => installed.some((n) => same(n, name));
  const using = $derived(disk?.using || {});
  const pulling = (name) => (app.server?.jobs?.active || []).find((j) => j.kind === "pull" && same(j.model, name)) || null;
  const pct = (j) => (j?.total ? `${Math.round((j.done / j.total) * 100)}%` : "");

  // 跑得順的在前，同樣跑得順的品質好的在前（依推薦清單的評分，不依模型名稱）
  const RANK = { good: 0, tight: 1, too_big: 2 };
  const badge = (m, pick) => [m.name === pick ? t("set.ai.badge.best") : m.fit === "too_big" ? t("set.ai.badge.slow") : m.fit === "tight" ? t("set.ai.badge.tight") : "",
    m.verified === false ? t("set.ai.badge.untested") : ""].filter(Boolean).join(" · ");
  function optionsFor(chosen, pick, autoLabel) {
    const out = [{ value: "", label: autoLabel }];
    for (const m of [...vision].sort((a, b) => (RANK[a.fit] ?? 3) - (RANK[b.fit] ?? 3) || b.quality - a.quality || b.speed - a.speed)) {
      out.push({ value: m.name, label: [m.name, `${m.size_gb} GB`, badge(m, pick), m.installed ? t("set.ai.installed") : ""].filter(Boolean).join(" · ") });
    }
    for (const n of installed) {
      if (!out.some((o) => same(o.value, n)) && !embeds.some((e) => same(e, n))) out.push({ value: n, label: `${n} · ${t("set.ai.installed")}` });
    }
    if (chosen && !out.some((o) => o.value === chosen)) out.push({ value: chosen, label: chosen });
    return out;
  }
  function fitText(chosen, current, pick, autoHint) {
    if (!chosen) return autoHint;
    const info = vision.find((m) => same(m.name, current));
    if (!info || !machine?.ram_gb) return "";
    return t(`set.ai.fit.${info.fit}`, { ram: machine.ram_gb, need: info.min_ram, pick });
  }

  // ---- 助理 ----
  const SERVICE = { claude: "Claude", gemini: "Gemini", openai: "OpenAI" };
  const host = (u) => { try { return new URL(u).host; } catch { return u || ""; } };
  const provider = $derived(settings?.assistant_provider || "ollama");
  const local = $derived(provider === "ollama");
  const service = $derived(SERVICE[provider] || host(settings?.assistant_api_url));
  const aPick = $derived(models?.assistant_pick || "");
  const aChosen = $derived(settings?.assistant_model || "");
  const aCurrent = $derived(aChosen || aPick);
  const aOptions = $derived(optionsFor(aChosen, aPick, `${t("set.ai.auto", { model: aPick })} · ${t("set.ai.badge.best")}`));

  // ---- 看照片 ----
  const vPick = $derived(models?.active?.vision_pick || "");
  const vChosen = $derived(settings?.vision_model || "");
  const vCurrent = $derived(vChosen || vPick);
  const vOptions = $derived(optionsFor(vChosen, vPick, vPick ? t("pai.model.autoNow", { model: vPick }) : t("pai.model.auto")));
  async function chooseVision(v) {
    await set("vision_model", v);
    toast(v ? t("pai.model.using", { model: v }) : t("pai.model.usingAuto"));
    refresh();
  }

  // ---- 下載（先確認大小；這是唯一會連網的時候） ----
  let asking = $state(""); // 要下載的模型
  const askingInfo = $derived(vision.find((m) => same(m.name, asking)));
  async function pull() {
    const name = asking;
    asking = "";
    try {
      await downloadModel(name);
      toast(t("ai.downloading", { model: name }));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  // ---- 其他工作：只顯示，點一下到那個功能 ----
  const clipName = $derived(disk?.models?.find((m) => m.kind === "clip" && m.roles.length)?.name || "");
  const faceName = $derived(disk?.models?.find((m) => m.kind === "face" && m.roles.length)?.name || "");
  const docsText = $derived(using.doc_fast ? (using.doc_fine ? t("aim.docsBoth", { fast: using.doc_fast, fine: using.doc_fine }) : using.doc_fast) : "");
  const others = $derived([
    { role: "docs", detail: docsText, subtitle: docsText ? t("aim.docsHint") : t("aim.docsNone"), href: settingsPath("ai", "docs") },
    { role: "doc_embed", detail: settings?.doc_semantic ? using.doc_embed || "" : t("aim.off"),
      subtitle: settings?.doc_semantic && using.doc_embed && !isInstalled(using.doc_embed) ? t("aim.needsDownload") : "", href: settingsPath("search") },
    { role: "clip", detail: settings?.clip_enabled ? tOr(`psearch.m.${clipName}`, clipName) || t("aim.needsDownload") : t("aim.off"), subtitle: "", href: settingsPath("search") },
    { role: "face", detail: settings?.face_enabled ? tOr(`pface.m.${faceName}`, faceName) || t("aim.needsDownload") : t("aim.off"), subtitle: "", href: settingsPath("photos") },
  ]);

  // ---- 已下載的模型 ----
  const list = $derived([...(disk?.models || [])].sort((a, b) => b.bytes - a.bytes));
  const total = $derived(list.reduce((s, m) => s + m.bytes, 0));
  const nameOf = (m) => (m.kind === "clip" ? tOr(`psearch.m.${m.name}`, m.name) : m.kind === "face" ? tOr(`pface.m.${m.name}`, m.name) : m.name);
  const jobs = (m) => joinList(m.roles.map((r) => t(`aim.role.${r}`)));
  async function remove(m) {
    const message = (m.roles.length ? t("aim.deleteInUse", { jobs: jobs(m) }) : "") + t("aim.deleteMessage", { size: formatBytes(m.bytes) });
    if (!(await confirm(t("aim.delete", { name: nameOf(m) }), message, { ok: t("pai.installed.delete"), danger: true }))) return;
    try {
      await api("/api/storage/models/delete", { body: { kind: m.kind, name: m.name } });
      toast(t("aim.deleted", { name: nameOf(m), size: formatBytes(m.bytes) }));
      load();
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
</script>

{#snippet status(name)}
  {#if models && !models.ollama_ok}
    <ListRow title={t("oll.needFirst")} icon="exclamation-triangle" iconTint="orange" />
  {:else if name && pulling(name)}
    <ListRow title={t("ai.setup.downloading", { model: name })} detail={pct(pulling(name))} />
  {:else if models && name && !isInstalled(name)}
    <ListRow title={t("ai.setup.noModel", { model: name })}>
      {#snippet trailing()}<Button size="small" variant="borderedProminent" icon="arrow-down" onclick={() => (asking = name)}>{t("ai.setup.download")}</Button>{/snippet}
    </ListRow>
  {/if}
{/snippet}

{#if settings}
  <OllamaSetup header={t("aim.engine")} footer={t("aim.engineFooter")} onready={load} />

  <List header={t("aim.using")} footer={t("aim.usingFooter")}>
    {#if machine}
      <ListRow title={t("set.ai.machine")} icon="house"
        detail={machine.ram_gb ? t("set.ai.machineInfo", { chip: machine.chip || "", ram: machine.ram_gb }) : t("set.ai.machineUnknown")} />
    {/if}
    {#if local}
      <ListRow title={t("aim.role.assistant")} subtitle={fitText(aChosen, aCurrent, aPick, t("set.ai.fit.auto"))}>
        {#snippet trailing()}<PopUpButton value={aChosen} onchange={(v) => set("assistant_model", v)} options={aOptions} menuWidth={400} />{/snippet}
      </ListRow>
      {@render status(aCurrent)}
    {:else}
      <ListRow title={t("aim.role.assistant")} subtitle={t("aim.elsewhere", { service })} accessory="disclosure"
        onclick={() => navigate(settingsPath("ai", "assistant"))} />
    {/if}
    <ListRow title={t("aim.role.vision")} subtitle={fitText(vChosen, vCurrent, vPick, t("pai.model.autoHint"))}>
      {#snippet trailing()}<PopUpButton value={vChosen} onchange={chooseVision} options={vOptions} menuWidth={400} />{/snippet}
    </ListRow>
    {#if !same(vCurrent, aCurrent) || !local}{@render status(vCurrent)}{/if}
    {#each others as o (o.role)}
      <ListRow title={t(`aim.role.${o.role}`)} subtitle={o.subtitle} detail={o.detail} accessory="disclosure" onclick={() => navigate(o.href)} />
    {/each}
  </List>

  <ModelUpdates />
  <ModelCompare />

  <List header={t("aim.disk")} footer={disk ? t("aim.diskFooter", { size: formatBytes(total) || "0 KB" }) : ""}>
    {#if disk && !disk.ollama_ok}<ListRow title={t("aim.ollamaOff")} icon="exclamation-triangle" iconTint="orange" />{/if}
    {#each list as m (m.kind + m.name)}
      <ListRow title={nameOf(m)} subtitle={m.roles.length ? t("aim.usedFor", { jobs: jobs(m) }) : t("aim.unused")}
        detail={[m.detail, formatBytes(m.bytes)].filter(Boolean).join(" · ")}>
        {#snippet trailing()}<Button size="small" variant="borderless" icon="trash" iconOnly aria-label={t("aim.delete", { name: nameOf(m) })}
          onclick={() => remove(m)} />{/snippet}
      </ListRow>
    {:else}
      {#if disk}<ListRow title={t("pai.installed.none")} />{/if}
    {/each}
  </List>
{/if}

{#if asking}
  <div class="backdrop">
    <Alert title={t("ai.setup.confirmTitle", { model: asking })}
      message={t("set.ai.pullMessage", { size: askingInfo ? `${askingInfo.size_gb} GB` : "" }) + (askingInfo?.fit === "too_big" ? `\n\n${t("set.ai.pullBig")}` : "")}
      actions={[
        { label: t("ai.setup.download"), role: "default", onPress: pull },
        { label: t("common.cancel"), role: "cancel", onPress: () => (asking = "") },
      ]} />
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 320; display: flex; align-items: center; justify-content: center; background: var(--media-scrim-light); }
</style>
