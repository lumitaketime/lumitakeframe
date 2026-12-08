<script>
  /**
   * 設定：左邊分類、右邊內容（手冊「設定」）。一般、目錄、掃描、文字與搜尋是檔案目錄的設定；
   * 改了就生效，不需要按「儲存」。所有設定與資料都在這台電腦上，不上傳。
   */
  import { Alert, Button, Checkbox, Icon, List, ListRow, PopUpButton, ProgressIndicator, RadioGroup, SegmentedControl, Toggle } from "../ui/index.js";
  import PhotoAiSettings from "../views/PhotoAiSettings.svelte";
  import PhotoFaceSettings from "../views/PhotoFaceSettings.svelte";
  import PhotoSearchSettings from "../views/PhotoSearchSettings.svelte";
  import PhotoOrganizeSettings from "../views/PhotoOrganizeSettings.svelte";
  import PhotoLookSettings from "../views/PhotoLookSettings.svelte";
  import PhotoAdvancedSettings from "../views/PhotoAdvancedSettings.svelte";
  import AboutPane from "../views/AboutPane.svelte";
  import StoragePanel from "../components/StoragePanel.svelte";
  import CatalogLocation from "../views/CatalogLocation.svelte";
  import CatalogBackup from "../views/CatalogBackup.svelte";
  import SyncSettings from "../views/SyncSettings.svelte";
  import AssistantSettings from "../views/AssistantSettings.svelte";
  import ClassifySettings from "../views/ClassifySettings.svelte";
  import PhoneSettings from "../views/PhoneSettings.svelte";
  import ShareLinksSettings from "../views/ShareLinksSettings.svelte";
  import QuickLookTimes from "../views/QuickLookTimes.svelte";
  import OllamaSetup from "../views/OllamaSetup.svelte";
  import ModelCompare from "../views/ModelCompare.svelte";
  import ModelUpdates from "../views/ModelUpdates.svelte";
  import { api } from "../lib/api.js";
  import SemanticSettings from "../views/SemanticSettings.svelte";
  import { loadSettings, saveSetting, loadStorage, resetText } from "../data/settings.js";
  import { loadTextStatus, startExtract, startOcr, stopJob } from "../data/find.svelte.js";
  import { setFrame, frame } from "../shell/frame.svelte.js";
  import { CATS, OLD } from "../lib/settings.js";
  import { tick } from "svelte";
  import { t, i18n, LOCALES, setLocale, formatNumber, formatBytes, formatDuration } from "../i18n/index.svelte.js";
  import { app, toast, refresh, isMacApp } from "../lib/state.svelte.js";
  import { route, navigate } from "../lib/router.svelte.js";

  let { section = "" } = $props();

  const sub = $derived(route.path.split("/").filter(Boolean)[2] || "");
  const mapped = $derived(OLD[section] || null);
  const current = $derived(mapped ? mapped[0] : CATS.some((c) => c.id === section) ? section : "");
  const photoTab = $derived((mapped && mapped[0] === "photos" ? mapped[1] : sub) || "ai");
  let width = $state(1200);
  // 分類清單：平常在左邊的「設定側邊欄」（shell/SettingsSidebar）；側邊欄收起或視窗太窄時，才放在頁面裡
  const inlineCats = $derived(frame.compact || !frame.sidebar);
  const narrow = $derived(inlineCats && width < 640);
  const shown = $derived(current || (narrow ? "" : "general")); // 窄視窗先顯示分類清單
  const cat = $derived(CATS.find((c) => c.id === shown) || null);
  const tint = (c) => (/^gray/.test(c) ? `var(--${c})` : `var(--system-${c})`);

  // 從「搜尋設定」點進來：捲到那一項，閃一下讓人看到
  let paneEl = $state();
  $effect(() => {
    const label = frame.settingsFocus;
    if (!label || !shown || !paneEl) return;
    shown;
    const find = () => [...paneEl.querySelectorAll(".lg-list-header, .lg-row-title, h2, h3, .lg-seg-label, button, label")]
      .find((el) => el.textContent.trim() === label);
    let tries = 0;
    const timer = setInterval(async () => {
      await tick();
      const el = find();
      if (el || ++tries > 20) {
        clearInterval(timer);
        frame.settingsFocus = "";
        if (!el) return;
        const box = el.closest(".lg-list, section, .lg-row-li") || el;
        box.scrollIntoView({ block: "center", behavior: "smooth" });
        box.classList.add("set-flash");
        setTimeout(() => box.classList.remove("set-flash"), 1600);
      }
    }, 100);
    return () => clearInterval(timer);
  });

  $effect(() => {
    setFrame({ crumbs: [], status: "", location: null, info: null });
  });

  // ---- 設定值 ----
  let settings = $state(null);
  let error = $state("");
  function load() {
    loadSettings().then((d) => { settings = d; error = ""; }).catch((e) => (error = e.message));
  }
  $effect(() => {
    load();
  });
  async function set(key, value) {
    const before = settings?.[key];
    if (settings) settings[key] = value;
    try {
      await saveSetting(key, value);
    } catch (e) {
      if (settings) settings[key] = before;
      toast(e.message, "error");
    }
  }

  // ---- 目錄與文字索引的狀態 ----
  let storage = $state(null);
  let text = $state(null);
  $effect(() => {
    app.refreshKey;
    if (shown === "catalog") loadStorage().then((d) => (storage = d)).catch(() => {});
    if (shown === "catalog" || shown === "text") loadTextStatus().then((d) => (text = d)).catch(() => {});
  });
  const textJob = $derived(app.server?.jobs?.active?.find((j) => j.kind === "extract" || j.kind === "ocr") || null);
  $effect(() => {
    if (!textJob) return;
    const timer = setInterval(() => loadTextStatus().then((d) => (text = d)).catch(() => {}), 5000);
    return () => clearInterval(timer);
  });
  async function start(kind) {
    try {
      await (kind === "ocr" ? startOcr() : startExtract(kind === "retry"));
      toast(kind === "ocr" ? t("find.ocrStarted") : t("find.extractStarted"));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function stop() {
    try {
      await stopJob(textJob?.id);
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  let confirmReset = $state(false);
  async function doReset() {
    confirmReset = false;
    try {
      const { cleared } = await resetText();
      toast(t("set.text.resetDone", { count: formatNumber(cleared) }));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  // ---- 語言包：中文、英文內建；日、韓、德、法可以加入（文字辨識的語言、搜尋的詞形變化跟著改） ----
  const PACKS = ["ja", "ko", "de", "fr"];
  const packs = $derived(new Set((settings?.lang_packs || "").split(",").filter(Boolean)));
  const reindexJob = $derived(app.server?.jobs?.active?.find((j) => j.kind === "reindex_text") || null);
  async function togglePack(code, on) {
    const next = PACKS.filter((c) => (c === code ? on : packs.has(c)));
    await set("lang_packs", next.join(","));
    load();
    toast(t("set.lang.changed"));
  }

  // ---- 文字辨識的語言（Apple Vision 的語言代碼） ----
  const langs = $derived(new Set((settings?.ocr_languages || "").split(",").filter(Boolean)));

  const local = $derived(!!app.server?.local);
  const isMac = $derived(app.server?.platform === "darwin");
  const go = (id) => navigate(`/settings/${id}`);
  let spot = $state(null);
  async function rebuildSpotlight() {
    try {
      await api("/api/spotlight/rebuild", { body: {} });
      toast(t("set.spotlight.rebuilding"));
    } catch (e) {
      toast(e.message, "error");
    }
  }
  $effect(() => {
    app.refreshKey;
    if (!(shown === "general" && isMac)) return;
    const load = () => api("/api/spotlight/status", { quiet: true }).then((d) => (spot = d)).catch(() => {});
    load();
    const timer = setInterval(load, 5000); // 第一次放進 Spotlight 時看得到進度
    return () => clearInterval(timer);
  });
  const FORMATS = ["pdf", "office", "iwork", "text", "ebook", "mac", "archive", "music"];
</script>

<div class="settings" bind:clientWidth={width} class:narrow class:single={!inlineCats}>
  {#if inlineCats && (!narrow || !shown)}
    <nav class="cats" aria-label={t("set.categories")}>
      <List appearance="plain">
        {#each CATS as c (c.id)}
          <ListRow title={t(`set.cat.${c.id}`)} icon={c.icon} iconTint={c.tint} selected={shown === c.id} onclick={() => go(c.id)} accessory={narrow ? "disclosure" : "none"} />
        {/each}
      </List>
    </nav>
  {/if}

  {#if shown}
  <div class="pane" class:wide={shown === "photos" || shown === "system" || shown === "about"} bind:this={paneEl}>
    {#if narrow}<div class="back"><Button variant="borderless" icon="chevron-left" onclick={() => navigate("/settings")}>{t("nav.settings")}</Button></div>{/if}
    {#if cat}
      <header class="hero">
        <span class="hero-tile" style:background={tint(cat.tint)} aria-hidden="true"><Icon name={cat.icon} size={30} weight="medium" /></span>
        <h1 class="mac-title-2">{t(`set.cat.${shown}`)}</h1>
        <p class="mac-callout">{t(`set.desc.${shown}`)}</p>
      </header>
    {/if}
    {#if error}
      <p class="err mac-body" role="alert">{error} <Button size="small" variant="bordered" onclick={load}>{t("view.retry")}</Button></p>
    {/if}

    {#if shown === "general"}
      <List header={t("set.general.ui")}>
        <ListRow title={t("set.general.language")} subtitle={t("set.general.languageHint")}>
          {#snippet trailing()}<PopUpButton value={i18n.locale} onchange={setLocale} options={LOCALES.map((l) => ({ value: l.id, label: l.label }))} />{/snippet}
        </ListRow>
        <ListRow title={t("set.general.appearance")} detail={t("set.general.appearanceSystem")} />
        <ListRow title={t("set.general.onboarding")} subtitle={t("set.general.onboardingHint")}>
          {#snippet trailing()}<Button size="small" variant="bordered" onclick={() => navigate("/welcome")}>{t("set.general.onboardingOpen")}</Button>{/snippet}
        </ListRow>
        <ListRow title={t("set.general.version")} subtitle={t("set.general.versionHint")} detail={`${app.server?.version || ""}（${app.server?.build || "—"}）`} />
      </List>
      {#if settings}
        <List header={t("set.general.start")} footer={t("set.general.startHint")}>
          <ListRow title={t("set.general.startPage")}>
            {#snippet trailing()}<PopUpButton value={settings.start_page || "overview"} onchange={(v) => set("start_page", v)}
              options={["overview", "folders", "drives", "find", "photos"].map((v) => ({ value: v, label: t(`set.start.${v}`) }))} />{/snippet}
          </ListRow>
        </List>
        {#if isMac}
          <List header={t("set.spotlight.title")} footer={t("set.spotlight.hint")}>
            <ListRow title={t("set.spotlight.toggle")} subtitle={t("set.spotlight.what")}>
              {#snippet trailing()}<Toggle checked={!!settings.spotlight} onchange={(v) => set("spotlight", v ? 1 : 0)} aria-label={t("set.spotlight.toggle")} />{/snippet}
            </ListRow>
            {#if settings.spotlight && spot}
              {@const r = spot.report}
              {@const counts = { n: formatNumber(spot.items), total: formatNumber(spot.total || spot.items) }}
              <ListRow title={!r ? t("set.spotlight.noReport") : !r.ok ? t("set.spotlight.failed") : r.running ? t("set.spotlight.running", counts) : t("set.spotlight.ok", counts)}
                subtitle={r && !r.ok ? r.error : !r ? t("set.spotlight.noReportHint") : r.running ? t("set.spotlight.runningHint") : t("set.spotlight.okHint")}
                icon={!r?.ok ? "exclamation-triangle" : r.running ? "clock" : "checkmark"} iconTint={!r?.ok ? "orange" : r.running ? "blue" : "green"} />
              {#if r?.ok && !r.running && (r.probe != null || r.probe_error)}
                <!-- 自我檢查：數一數 Spotlight 裡真的有幾項 Re'memor 的項目 -->
                {@const enough = r.probe != null && r.probe >= Math.floor(spot.items * 0.95)}
                <ListRow title={r.probe != null ? t("set.spotlight.probeCount", { n: formatNumber(r.probe) }) : t("set.spotlight.probeMissing")}
                  subtitle={r.probe_error || (enough ? t("set.spotlight.probeOkHint") : t("set.spotlight.probeMissingHint"))}
                  icon={enough ? "checkmark" : "exclamation-triangle"} iconTint={enough ? "green" : "orange"} />
              {/if}
              <ListRow title={t("set.spotlight.internal")} subtitle={t("set.spotlight.internalHint")}>
                {#snippet trailing()}<Toggle checked={!!settings.spotlight_internal} onchange={(v) => set("spotlight_internal", v ? 1 : 0)} aria-label={t("set.spotlight.internal")} />{/snippet}
              </ListRow>
              <ListRow title={t("set.spotlight.rebuild")} subtitle={t("set.spotlight.rebuildHint")}>
                {#snippet trailing()}<Button size="small" variant="bordered" onclick={rebuildSpotlight}>{t("set.spotlight.rebuildButton")}</Button>{/snippet}
              </ListRow>
            {/if}
          </List>
        {/if}
        <List header={t("settings.open.title")} footer={t("settings.open.hint")}>
          <div class="pad">
            <RadioGroup value={settings.open_action || ""} onchange={(v) => set("open_action", v)} options={[
              { value: "", label: t("settings.open.ask") },
              { value: "open", label: t("open.optOpen") },
              { value: "reveal", label: t("open.optReveal") },
            ]} />
          </div>
        </List>
      {/if}

    {:else if shown === "catalog"}
      <CatalogLocation showSize={false} />
      <SyncSettings />
      <CatalogBackup size={storage?.database?.bytes || 0} />
      <List header={t("set.catalog.size")} footer={t("set.catalog.sizeHint")}>
        {#if storage}
          <ListRow title={t("set.catalog.db")} subtitle={t("set.catalog.dbHint")} detail={formatBytes(storage.database.bytes)} />
          <ListRow title={t("set.catalog.textIndex")} detail={text ? formatBytes(text.bytes) || "0 KB" : "…"} />
          <ListRow title={t("set.catalog.thumbs")} subtitle={t("set.catalog.thumbsHint", { count: formatNumber(storage.thumbs.files + storage.face_thumbs.files) })}
            detail={formatBytes(storage.thumbs.bytes + storage.face_thumbs.bytes) || "0 KB"} />
        {:else}
          <div class="pad"><ProgressIndicator kind="spinner" size="small" label={t("view.loading")} /></div>
        {/if}
      </List>
      <List header={t("set.catalog.skip")} footer={t("set.catalog.skipHint")}>
        <ListRow title={t("set.catalog.skipHidden")} />
        <ListRow title={t("set.catalog.skipSystem")} subtitle="$RECYCLE.BIN · System Volume Information · .Trashes · .Spotlight-V100 · node_modules" />
        <ListRow title={t("set.catalog.skipLibrary")} subtitle={t("set.catalog.skipLibraryHint")} />
        <ListRow title={t("set.catalog.skipNoindex")} subtitle={t("set.catalog.skipNoindexHint")} />
      </List>
      <List>
        <ListRow title={t("set.catalog.drives")} subtitle={t("set.catalog.drivesHint")} icon="external-drive-fill" accessory="disclosure" onclick={() => navigate("/drives")} />
      </List>

    {:else if shown === "scan"}
      <List header={t("set.scan.promise")}>
        <ListRow title={t("set.scan.readOnly")} subtitle={t("set.scan.readOnlyHint")} icon="checkmark" iconTint="green" />
        <ListRow title={t("set.scan.resume")} subtitle={t("set.scan.resumeHint")} icon="checkmark" iconTint="green" />
      </List>
      {#if settings}
        <List header={t("set.scan.when")}>
          <ListRow title={t("set.scan.onStart")} subtitle={t("set.scan.onStartHint")}>
            {#snippet trailing()}<Toggle checked={!!settings.scan_on_start} aria-label={t("set.scan.onStart")} onchange={(v) => set("scan_on_start", v ? 1 : 0)} />{/snippet}
          </ListRow>
          <ListRow title={t("set.scan.autoContinue")} subtitle={t("set.scan.autoContinueHint")}>
            {#snippet trailing()}<Toggle checked={settings.auto_continue !== 0} aria-label={t("set.scan.autoContinue")} onchange={(v) => set("auto_continue", v ? 1 : 0)} />{/snippet}
          </ListRow>
          <ListRow title={t("set.scan.parallel")} subtitle={t("set.scan.parallelHint")}>
            {#snippet trailing()}<PopUpButton value={String(settings.scan_parallel || 2)} onchange={(v) => set("scan_parallel", Number(v))}
              options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: t("set.scan.parallelN", { n }) }))} />{/snippet}
          </ListRow>
          <ListRow title={t("set.scan.autoText")} subtitle={t("set.scan.autoTextHint")}>
            {#snippet trailing()}<Toggle checked={!!settings.auto_extract} aria-label={t("set.scan.autoText")} onchange={(v) => set("auto_extract", v ? 1 : 0)} />{/snippet}
          </ListRow>
          {#if isMac}
            <ListRow title={t("set.scan.awake")} subtitle={t("set.scan.awakeHint")}>
              {#snippet trailing()}<Toggle checked={!!settings.keep_awake} aria-label={t("set.scan.awake")} onchange={(v) => set("keep_awake", v ? 1 : 0)} />{/snippet}
            </ListRow>
          {/if}
        </List>
      {/if}
      <List header={t("set.scan.manual")} footer={t("set.scan.manualHint")}>
        <ListRow title={t("nav.duplicates")} subtitle={t("set.scan.compare")} icon="duplicate" accessory="disclosure" onclick={() => navigate("/duplicates")} />
        <ListRow title={t("nav.scanProgress")} subtitle={t("set.scan.log")} icon="clock" accessory="disclosure" onclick={() => navigate("/activity")} />
      </List>

    {:else if shown === "text"}
      <List header={t("set.lang.title")} footer={t("set.lang.footer")}>
        <ListRow title={t("set.lang.builtin")} subtitle={t("set.lang.builtinHint")} icon="checkmark" iconTint="green" />
        {#each PACKS as code (code)}
          <ListRow title={t(`set.lang.${code}`)} subtitle={t(`set.lang.${code}Hint`)}>
            {#snippet trailing()}<Toggle checked={packs.has(code)} aria-label={t(`set.lang.${code}`)} onchange={(v) => togglePack(code, v)} />{/snippet}
          </ListRow>
        {/each}
        {#if reindexJob}
          <ListRow title={t("set.lang.reindexing")} detail={reindexJob.total ? `${formatNumber(reindexJob.done)} / ${formatNumber(reindexJob.total)}` : ""} />
        {/if}
      </List>
      <List header={t("set.text.status")}>
        {#if !text}
          <div class="pad"><ProgressIndicator kind="spinner" size="small" label={t("view.loading")} /></div>
        {:else}
          {#if textJob}
            <ListRow title={t(textJob.kind === "ocr" ? "find.ocring" : "find.extracting")}
              subtitle={(textJob.total ? t("find.progress", { done: formatNumber(textJob.done), total: formatNumber(textJob.total) }) : t("dupes.waiting")) + (textJob.eta ? ` · ${t("dupes.remaining", { time: formatDuration(textJob.eta) })}` : "")}>
              {#snippet trailing()}<span class="job"><ProgressIndicator kind="circular" size="small" value={textJob.total ? textJob.done / textJob.total : undefined} label={t("find.extracting")} /><Button size="small" variant="bordered" onclick={stop}>{t("drives.stop")}</Button></span>{/snippet}
            </ListRow>
          {/if}
          <ListRow title={t("set.text.done")} detail={formatNumber(text.extract.done)} />
          <ListRow title={t("set.text.todo")} subtitle={text.extract.offline.files ? t("find.offline", { count: formatNumber(text.extract.offline.files) }) : ""} detail={formatNumber(text.extract.todo.files)}>
            {#snippet trailing()}{#if !textJob && text.extract.todo.files}<Button size="small" variant="borderedProminent" onclick={() => start("extract")}>{t("find.extract")}</Button>{/if}{/snippet}
          </ListRow>
          {#if text.extract.failed}
            <ListRow title={t("set.text.failed")} subtitle={t("set.text.failedHint")} detail={formatNumber(text.extract.failed)}>
              {#snippet trailing()}{#if !textJob && text.extract.errors}<Button size="small" variant="bordered" onclick={() => start("retry")}>{t("set.text.retry")}</Button>{/if}{/snippet}
            </ListRow>
          {/if}
          {#if text.extract.cloud}<ListRow title={t("set.text.cloud")} subtitle={t("set.text.cloudHint")} detail={formatNumber(text.extract.cloud)} />{/if}
          <ListRow title={t("set.text.indexSize")} detail={formatBytes(text.bytes) || "0 KB"} />
        {/if}
      </List>

      <SemanticSettings {settings} {set} />

      <List header={t("set.text.formats")} footer={t("set.text.formatsLater")}>
        {#each FORMATS as f (f)}
          <ListRow title={t(`set.fmt.${f}`)} subtitle={t(`set.fmt.${f}.ext`)} detail={f === "mac" && !isMac ? t("set.fmt.macOnly") : ""} />
        {/each}
      </List>

      {#if settings}
        <List header={t("set.ocr.title")} footer={text?.ocr.available === false ? t("set.ocr.unavailable") : t("find.ocrHint")}>
          <div class="pad">
            <RadioGroup value={settings.ocr_scope || "scans"} onchange={(v) => set("ocr_scope", v)} options={[
              { value: "scans", label: t("set.ocr.scans") },
              { value: "all", label: t("set.ocr.all") },
              { value: "off", label: t("set.ocr.off") },
            ]} />
          </div>
          {#if settings.ocr_scope !== "off"}
            <ListRow title={t("set.ocr.languages")} subtitle={t("set.ocr.byPacks")} detail={[...langs].map((c) => t(`set.ocr.lang.${c}`)).join("、")} />
            {#if text?.ocr.available}
              <ListRow title={t("set.ocr.todo")} detail={formatNumber(text.ocr.todo)}>
                {#snippet trailing()}{#if !textJob && text.ocr.todo}<Button size="small" variant="bordered" onclick={() => start("ocr")}>{t("find.ocr")}</Button>{/if}{/snippet}
              </ListRow>
            {/if}
          {/if}
        </List>
      {/if}

      <List header={t("set.text.reset")} footer={t("set.text.resetHint")}>
        <ListRow title={t("set.text.resetAll")}>
          {#snippet trailing()}<Button size="small" variant="bordered" disabled={!!textJob} onclick={() => (confirmReset = true)}>{t("set.text.resetButton")}</Button>{/snippet}
        </ListRow>
      </List>

    {:else if shown === "assistant"}
      <AssistantSettings {settings} {set} />

    {:else if shown === "classify"}
      <ClassifySettings {settings} {set} />

    {:else if shown === "photos"}
      <p class="lead mac-body">{t("set.photos.lead")}</p>
      {#if settings}
        <!-- 攝影師工具：星等、挑片、篩選按鈕與 Lightroom 快捷鍵。一般人用不到，預設關掉讓畫面簡單 -->
        <List header={t("set.photos.show")}>
          <ListRow title={t("set.photos.pro")} subtitle={t("set.photos.proHint")}>
            {#snippet trailing()}<Toggle checked={!!settings.pro_tools} onchange={(v) => set("pro_tools", v ? 1 : 0)} aria-label={t("set.photos.pro")} />{/snippet}
          </ListRow>
        </List>
      {/if}
      <SegmentedControl value={photoTab} onchange={(v) => navigate(`/settings/photos/${v}`, { replace: true })} ariaLabel={t("set.cat.photos")}
        segments={["ai", "recog", "search", "organize", "library"].map((v) => ({ value: v, label: t(`set.photos.${v}`) }))} />
      {#if photoTab === "ai"}
        <OllamaSetup showRunning={false} />
        <PhotoAiSettings {settings} {set} />
        <ModelUpdates />
        <ModelCompare />
      {:else if photoTab === "recog"}
        <PhotoFaceSettings {settings} {set} />
      {:else if photoTab === "search"}
        <PhotoSearchSettings {settings} {set} />
      {:else if photoTab === "organize"}
        <PhotoOrganizeSettings {settings} {set} />
      {:else}
        <PhotoLookSettings {settings} {set} />
      {/if}

    {:else if shown === "system"}
      <PhoneSettings />
      {#if app.server?.local}<ShareLinksSettings />{/if}
      <div class="legacy"><StoragePanel /></div>
      <PhotoAdvancedSettings {settings} {set} />

    {:else if shown === "about"}
      <AboutPane />
      {#if isMacApp}<QuickLookTimes />{/if}
    {/if}
  </div>
  {/if}
</div>

{#if confirmReset}
  <div class="backdrop">
    <Alert title={t("set.text.resetTitle")} message={t("set.text.resetMessage")} actions={[
      { label: t("set.text.resetButton"), role: "default", onPress: doReset },
      { label: t("common.cancel"), role: "cancel", onPress: () => (confirmReset = false) },
    ]} />
  </div>
{/if}

<style>
  .settings { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: var(--space-6); align-items: start; padding: var(--space-5) var(--space-6) var(--space-8); }
  .settings.single { grid-template-columns: minmax(0, 1fr); justify-items: center; }
  .settings.single .pane { width: 100%; }
  .settings.narrow { grid-template-columns: minmax(0, 1fr); padding: var(--space-4); }
  .narrow .hero { flex-direction: row; text-align: left; align-items: center; padding: var(--space-3) var(--space-4); gap: var(--space-3); }
  .narrow .hero-tile { flex: none; width: 40px; height: 40px; border-radius: var(--radius-md); }
  .narrow .hero h1 { display: none; }
  /* 每一頁最上面的說明卡（像「系統設定」）：大圖示、名稱、一句話說明 */
  .hero { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); text-align: center; padding: var(--space-5) var(--space-6);
    border-radius: var(--radius-lg); background: var(--fill-quaternary); }
  .hero-tile { width: 56px; height: 56px; display: inline-flex; align-items: center; justify-content: center; border-radius: var(--radius-lg); color: var(--on-accent);
    box-shadow: var(--shadow-rim); }
  .hero p { margin: 0; max-width: 520px; color: var(--label-secondary); }
  .pane :global(.set-flash) { animation: set-flash calc(var(--dur-slow) * 4) var(--ease-out); border-radius: var(--radius-lg); }
  @keyframes set-flash { 0%, 40% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 55%, transparent); } 100% { box-shadow: 0 0 0 3px transparent; } }
  .cats { position: sticky; top: var(--space-4); }
  .pane { min-width: 0; max-width: 680px; display: flex; flex-direction: column; gap: var(--space-5); }
  .pane.wide { max-width: 980px; }
  h1 { margin: 0; color: var(--label-primary); }
  .pad { padding: var(--space-2) var(--space-3); }
  .job { display: inline-flex; align-items: center; gap: var(--space-2); }
  .lead { margin: 0; color: var(--label-secondary); }
  .err { margin: 0; color: var(--system-red); display: flex; align-items: center; gap: var(--space-2); }
  .legacy { min-width: 0; }
  .back { display: flex; margin-left: calc(-1 * var(--space-3)); }
  .backdrop { position: fixed; inset: 0; z-index: 320; display: flex; align-items: center; justify-content: center; background: var(--media-scrim-light); }
</style>
