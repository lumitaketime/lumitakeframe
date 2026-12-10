<script>
  /**
   * 設定 → AI → 進階：一般使用不需要改這裡。
   * - Ollama 位址：可以指向區網內另一台電腦（照片會透過區網傳過去分析，只在本人填了位址之後才會）
   * - 搜尋翻譯用的文字模型、AI 描述的提示詞
   * - 用名稱下載推薦清單以外的 Ollama 模型、照片的語意搜尋（向量模型，選用）
   * - 推薦清單之外的圖像搜尋模型與人臉模型（由本人填網址，按下載才會連網）
   * 附加工具（exiftool、ffmpeg、HEIC）的狀態在「關於 → 技術資訊」。
   */
  import { Button, List, ListRow, PopUpButton, TextField } from "../ui/index.js";
  import { loadModels } from "../data/settings.js";
  import { startJob, testOllama } from "../data/photoSettings.js";
  import { t, formatBytes, formatNumber } from "../i18n/index.svelte.js";
  import { app, refresh, toast } from "../lib/state.svelte.js";

  let { settings, set } = $props();

  const s = $derived(app.server);
  let models = $state(null);
  $effect(() => {
    app.refreshKey;
    loadModels().then((d) => (models = d)).catch(() => {});
  });

  // 輸入框的草稿：按「儲存」才寫進設定
  let url = $state("");
  let prompt = $state("");
  let clipRepo = $state("");
  let face = $state({ url: "", det: "", rec: "" });
  let loaded = false;
  $effect(() => {
    if (!settings || loaded) return;
    loaded = true;
    url = settings.ollama_url || "";
    prompt = settings.analysis_prompt || "";
    clipRepo = settings.clip_custom_repo || "";
    face = { url: settings.face_custom_url || "", det: settings.face_custom_det || "", rec: settings.face_custom_rec || "" };
  });

  let test = $state(null); // null、"busy"、{ ok, count, error }
  async function runTest() {
    test = "busy";
    test = await testOllama(url.trim()).catch((e) => ({ ok: false, error: e.message }));
  }
  async function save(values, message) {
    for (const [k, v] of Object.entries(values)) await set(k, v);
    toast(message || t("padv.saved"));
    models = await loadModels().catch(() => models);
  }

  const installed = $derived(models?.installed || []);
  const textOptions = $derived([
    { value: "", label: t("padv.textSame") },
    ...(settings?.text_model && !installed.some((m) => m.name === settings.text_model) ? [{ value: settings.text_model, label: t("padv.notInstalled", { name: settings.text_model }) }] : []),
    ...installed.map((m) => ({ value: m.name, label: [m.name, m.parameter_size, m.size ? formatBytes(m.size) : ""].filter(Boolean).join(" · ") })),
  ]);
  const promptDirty = $derived(prompt !== (settings?.analysis_prompt || ""));

  // ---- 用名稱下載其他模型、照片的語意搜尋（向量模型） ----
  const same = (a, b) => {
    const n = (x) => (x.includes(":") ? x : `${x}:latest`);
    return !!a && !!b && n(a) === n(b);
  };
  const isInstalled = (name) => installed.some((m) => same(m.name, name));
  const pulling = (name) => (s?.jobs?.active || []).find((j) => j.kind === "pull" && same(j.model, name)) || null;
  async function run(kind, extra = {}, message = "") {
    try {
      await startJob(kind, extra);
      if (message) toast(message);
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const download = (name) => run("pull", { model: name }, t("pai.model.downloading", { model: name }));
  let custom = $state("");
  async function useCustom() {
    await set("vision_model", custom.trim());
    toast(t("pai.model.using", { model: custom.trim() }));
    refresh();
  }
  const embeds = $derived((models?.recommended || []).filter((m) => m.kind === "embed"));
  const embed = $derived(settings?.embed_model || "");
  const embedOptions = $derived([
    { value: "", label: t("pai.embed.off") },
    ...embeds.map((m) => ({ value: m.name, label: [m.name, `${m.size_gb} GB`, m.installed ? t("set.ai.installed") : ""].filter(Boolean).join(" · ") })),
    ...(embed && !embeds.some((m) => same(m.name, embed)) ? [{ value: embed, label: embed }] : []),
  ]);
  async function chooseEmbed(v) {
    await set("embed_model", v);
    if (v && isInstalled(v)) run("embed");
    refresh();
  }
</script>

{#if settings}
  <List>
    <ListRow title={t("aim.advancedNote")} icon="info" iconTint="gray-1" />
  </List>

  <List header={t("padv.ollama")} footer={t("padv.ollamaFooter")}>
    <div class="pad">
      <TextField label={t("padv.ollamaUrl")} bind:value={url} placeholder="http://127.0.0.1:11434" spellcheck="false" autocapitalize="off" />
      <div class="acts">
        <Button size="small" variant="bordered" loading={test === "busy"} loadingLabel={t("padv.testing")} onclick={runTest}>{t("padv.test")}</Button>
        <Button size="small" variant="borderedProminent" disabled={!url.trim() || url.trim() === settings.ollama_url} onclick={() => save({ ollama_url: url.trim() }, t("padv.ollamaSaved"))}>{t("common.save")}</Button>
        {#if test && test !== "busy"}
          <span class="mac-callout" class:ok={test.ok} class:bad={!test.ok} role="status">
            {test.ok ? t("padv.testOk", { n: formatNumber(test.count) }) : t("padv.testFail", { error: test.error || "" })}</span>
        {/if}
      </div>
    </div>
  </List>

  <List header={t("padv.text")} footer={t("padv.textFooter")}>
    <ListRow title={t("padv.textModel")}>
      {#snippet trailing()}<PopUpButton value={settings.text_model || ""} options={textOptions} menuWidth={300} onchange={(v) => save({ text_model: v })} />{/snippet}
    </ListRow>
  </List>

  <List header={t("padv.prompt")} footer={t("padv.promptFooter")}>
    <div class="pad">
      <textarea class="prompt mac-body" rows="9" bind:value={prompt} placeholder={settings.default_prompt || ""} aria-label={t("padv.prompt")} spellcheck="false"></textarea>
      <div class="acts">
        <Button size="small" variant="borderedProminent" disabled={!promptDirty} onclick={() => save({ analysis_prompt: prompt }, t("padv.promptSaved"))}>{t("common.save")}</Button>
        <Button size="small" variant="bordered" disabled={!settings.default_prompt} onclick={() => (prompt = settings.default_prompt)}>{t("padv.promptStart")}</Button>
        <Button size="small" variant="borderless" disabled={!settings.analysis_prompt} onclick={() => { prompt = ""; save({ analysis_prompt: "" }, t("padv.promptRestored")); }}>{t("padv.promptRestore")}</Button>
      </div>
    </div>
  </List>

  <List header={t("padv.custom")} footer={t("padv.customFooter")}>
    <div class="pad">
      <TextField label={t("padv.clipRepo")} bind:value={clipRepo} hint={t("padv.clipRepoHint")} spellcheck="false" autocapitalize="off" />
      <div class="acts">
        <Button size="small" variant="bordered" disabled={!clipRepo.trim() || clipRepo.trim() === settings.clip_custom_repo}
          onclick={() => save({ clip_custom_repo: clipRepo.trim() }, t("padv.clipSaved"))}>{t("common.save")}</Button>
      </div>
    </div>
    <div class="pad">
      <TextField label={t("padv.faceUrl")} bind:value={face.url} spellcheck="false" autocapitalize="off" />
      <div class="two">
        <TextField label={t("padv.faceDet")} bind:value={face.det} placeholder="det_10g.onnx" spellcheck="false" autocapitalize="off" />
        <TextField label={t("padv.faceRec")} bind:value={face.rec} placeholder="w600k_r50.onnx" spellcheck="false" autocapitalize="off" />
      </div>
      <div class="acts">
        <Button size="small" variant="bordered" disabled={!face.url.trim() || !face.det.trim() || !face.rec.trim()}
          onclick={() => save({ face_custom_url: face.url.trim(), face_custom_det: face.det.trim(), face_custom_rec: face.rec.trim() }, t("padv.faceSaved"))}>{t("common.save")}</Button>
      </div>
    </div>
  </List>

  {#if models?.ollama_ok}
    <List header={t("aim.otherModel")} footer={t("pai.customHint")}>
      <div class="pad">
        <TextField label={t("set.ai.modelName")} bind:value={custom} placeholder="" spellcheck="false" autocapitalize="off" />
        <div class="acts">
          <Button size="small" variant="bordered" icon="arrow-down" disabled={!custom.trim()} onclick={() => download(custom.trim())}>{t("ai.setup.download")}</Button>
          <Button size="small" variant="bordered" disabled={!custom.trim()} onclick={useCustom}>{t("aim.useForPhotos")}</Button>
        </div>
      </div>
    </List>

    <List header={t("pai.embed")} footer={t("pai.embedFooter")}>
      <ListRow title={t("pai.embed.model")}>
        {#snippet trailing()}<PopUpButton value={embed} onchange={chooseEmbed} options={embedOptions} menuWidth={320} />{/snippet}
      </ListRow>
      {#if embed && pulling(embed)}
        <ListRow title={t("ai.setup.downloading", { model: embed })} detail={pulling(embed)?.total ? `${Math.round((pulling(embed).done / pulling(embed).total) * 100)}%` : ""} />
      {:else if embed && !isInstalled(embed)}
        <ListRow title={t("ai.setup.noModel", { model: embed })}>
          {#snippet trailing()}<Button size="small" variant="borderedProminent" icon="arrow-down" onclick={() => download(embed)}>{t("ai.setup.download")}</Button>{/snippet}
        </ListRow>
      {/if}
    </List>
  {/if}
{/if}

<style>
  .pad { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-2) var(--space-3); }
  .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); }
  @media (max-width: 520px) { .two { grid-template-columns: 1fr; } }
  .ok { color: var(--system-green); }
  .bad { color: var(--system-red); }
  .prompt { width: 100%; box-sizing: border-box; resize: vertical; min-height: 140px; padding: var(--space-2); border-radius: var(--radius-sm);
    border: 1px solid var(--separator); background: var(--fill-quaternary); color: var(--label-primary); font-family: var(--font-mono); }
  .prompt:focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 0; }
</style>
