<script>
  /**
   * 設定 → 目錄 → 與其他 Mac 同步（例如 M5 Pro 掃描、M1 Pro 拿來用；兩台都可以掃描、修改）。
   * - 同步密碼：同步檔一律先在這台用這組密碼加密，雲端業者只看得到亂碼。忘了就打不開，誰都救不回來。
   * - 雲端資料夾：本人選 iCloud Drive／Google 雲端硬碟／Dropbox 裡的一個資料夾，Re'memor 只在裡面放加密過的同步檔，傳輸交給雲端軟體。
   * - 用檔案傳：匯出一個加密的檔案（AirDrop、隨身碟），在另一台匯入；匯入前先看會改到什麼，本人確認才合併。
   * - 兩台都改過、改得不一樣的項目列出來讓本人選（SyncConflicts）。
   * 合併只動目錄，不碰硬碟上的檔案；合併前先備份目錄（有選備份位置時）。
   */
  import { Alert, Button, List, ListRow, ProgressIndicator, TextField, Toggle } from "../ui/index.js";
  import SyncConflicts from "./SyncConflicts.svelte";
  import { loadSync, setSyncPassword, pickSyncFolder, setSyncFolder, enableSync, syncNow, exportSync, openSync, importSync, cancelSync, revealPath } from "../data/sync.js";
  import { t, formatNumber, formatBytes, formatDateTime } from "../i18n/index.svelte.js";
  import { app, toast, refresh } from "../lib/state.svelte.js";

  let st = $state(null);
  let error = $state("");
  let busy = $state("");
  let form = $state(null); // 設定同步密碼：{password, again, error}
  let ask = $state(null); // 匯入：要密碼 {path, value, error, hasKey}
  let preview = $state(null); // 匯入：先看 {token, name, preview}
  let exportedFrom = $state(0); // 按下「匯出」的時間（找剛做好的那一份）

  function load() {
    return loadSync().then((d) => { st = d; error = ""; }).catch((e) => (error = e.message));
  }
  $effect(() => {
    app.refreshKey;
    load();
  });
  const local = $derived(!!app.server?.local);
  const isMac = $derived(app.server?.platform === "darwin");
  const job = $derived(app.server?.jobs?.active?.find((j) => j.kind === "sync" || j.kind === "sync_export" || j.kind === "sync_import") || null);
  let wasRunning = false;
  $effect(() => {
    const running = !!job;
    if (wasRunning && !running) load();
    wasRunning = running;
  });
  // 剛匯出好的同步檔（給「在 Finder 中顯示」）
  const exported = $derived.by(() => {
    if (!exportedFrom) return null;
    const j = (app.server?.jobs?.recent || []).find((x) => x.kind === "sync_export");
    return j && new Date(j.finished_at).getTime() >= exportedFrom - 2000 ? j : null;
  });

  async function run(key, fn, message) {
    busy = key;
    try {
      const out = await fn();
      if (out && out.enabled !== undefined) st = out;
      if (message) toast(typeof message === "function" ? message(out) : message);
      refresh();
      return out;
    } catch (e) {
      toast(e.message, "error");
    } finally {
      busy = "";
    }
  }

  // ---- 同步密碼 ----
  function savePassword() {
    const f = form;
    if ((f.password || "").length < 8) return (form = { ...f, error: t("sync.pw.short") });
    if (f.password !== f.again) return (form = { ...f, error: t("sync.pw.mismatch") });
    run("password", () => setSyncPassword(f.password), t("sync.pw.saved")).then((out) => {
      if (out) form = null;
    });
  }

  // ---- 雲端資料夾 ----
  async function choose(path) {
    const p = path || (await pickSyncFolder().catch((e) => toast(e.message, "error")));
    if (p) run("folder", () => setSyncFolder(p), t("sync.folder.set"));
  }
  const toggle = (v) => run("enable", () => enableSync(v));
  const now = () => run("now", syncNow, t("sync.started"));

  // ---- 用檔案傳 ----
  async function doExport() {
    const out = await run("export", () => exportSync());
    if (out && !out.cancelled) {
      exportedFrom = Date.now();
      toast(t("sync.export.started"));
    }
  }
  async function doOpen(path, password) {
    const out = await run("import", () => openSync(path, password));
    if (!out || out.cancelled) return;
    if (out.need_password) {
      ask = { path: out.path, value: "", hasKey: out.has_key, error: out.wrong ? t("sync.pw.wrong") : "" };
      return;
    }
    ask = null;
    preview = out;
  }
  async function doImport() {
    const p = preview;
    preview = null;
    await run("import", () => importSync(p.token, p.preview.machine), t("sync.import.started", { name: p.preview.machine }));
  }
  function closePreview() {
    cancelSync(preview.token);
    preview = null;
  }
  /** 預覽的內容寫成幾行字 */
  function previewText(p) {
    const lines = [];
    const fresh = p.roots.filter((r) => r.state === "new");
    const upd = p.roots.filter((r) => r.state === "update");
    if (fresh.length) lines.push(t("sync.pv.new", { n: formatNumber(fresh.length), names: fresh.slice(0, 3).map((r) => r.name).join(t("common.listSep")) + (fresh.length > 3 ? "…" : "") }));
    if (upd.length) lines.push(t("sync.pv.update", { n: formatNumber(upd.length), names: upd.slice(0, 3).map((r) => r.name).join(t("common.listSep")) + (upd.length > 3 ? "…" : "") }));
    const files = p.roots.filter((r) => r.state !== "keep").reduce((a, r) => a + (r.files || 0), 0);
    if (files) lines.push(t("sync.pv.files", { n: formatNumber(files), size: formatBytes(p.roots.filter((r) => r.state !== "keep").reduce((a, r) => a + (r.bytes || 0), 0)) || "0 KB" }));
    if (p.user) lines.push(t("sync.pv.user", { n: formatNumber(p.user) }));
    if (p.thumbs) lines.push(t("sync.pv.thumbs", { n: formatNumber(p.thumbs) }));
    if (p.conflicts) lines.push(t("sync.pv.conflicts", { n: formatNumber(p.conflicts) }));
    if (!lines.length) lines.push(t("sync.pv.nothing"));
    return lines.map((l) => `・${l}`).join("\n") + "\n\n" + t("sync.pv.safe");
  }

  const when = (iso) => (iso ? formatDateTime(new Date(iso)) : "");
  const folderName = $derived(st?.folder ? st.folder.split("/").filter(Boolean).pop() : "");
</script>

{#if !st}
  <List header={t("sync.title")} footer={error}>
    <div class="pad">{#if !error}<ProgressIndicator kind="spinner" size="small" label={t("view.loading")} />{/if}</div>
  </List>
{:else}
  <List header={t("sync.title")} footer={t("sync.footer")}>
    <ListRow title={t("sync.thisMac")} subtitle={t("sync.thisMacHint")} detail={st.machine.name} icon="house" />
    <ListRow title={t("sync.password")} icon="lock" iconTint={st.has_key ? undefined : "orange"}
      subtitle={st.has_key ? t("sync.pw.set") : t("sync.pw.none")}>
      {#snippet trailing()}{#if local && !form}<Button size="small" variant={st.has_key ? "bordered" : "borderedProminent"} disabled={!!busy}
        onclick={() => (form = { password: "", again: "", error: "" })}>{st.has_key ? t("sync.pw.change") : t("sync.pw.setButton")}</Button>{/if}{/snippet}
    </ListRow>
    {#if form}
      <div class="pad fields">
        <p class="mac-callout sub">{st.peers.length || st.new_peers ? t("sync.pw.same") : t("sync.pw.first")}</p>
        <TextField label={t("sync.pw.label")} secure bind:value={form.password} placeholder={t("sync.pw.placeholder")} />
        <TextField label={t("sync.pw.again")} secure bind:value={form.again} error={form.error} />
        <p class="mac-caption-1 warn">{t("sync.pw.warn")}</p>
        <div class="row">
          <Button size="small" variant="bordered" onclick={() => (form = null)}>{t("common.cancel")}</Button>
          <Button size="small" variant="borderedProminent" loading={busy === "password"} onclick={savePassword}>{t("sync.pw.save")}</Button>
        </div>
      </div>
    {/if}
    <ListRow title={t("sync.folder")} icon="folder" iconTint={st.folder && !st.folder_ok ? "orange" : undefined}
      subtitle={st.folder ? (st.folder_error || [st.provider, st.folder].filter(Boolean).join(" · ")) : t("sync.folder.none")}>
      {#snippet trailing()}{#if local}<span class="acts">
        {#if st.folder && st.folder_ok}<Button size="small" variant="bordered" onclick={() => revealPath(st.folder).catch((e) => toast(e.message, "error"))}>{t("menu.reveal")}</Button>{/if}
        {#if isMac}<Button size="small" variant={st.folder ? "bordered" : "borderedProminent"} loading={busy === "folder"} disabled={!!busy || !st.has_key}
          onclick={() => choose()}>{st.folder ? t("set.backup.change") : t("sync.folder.choose")}</Button>{/if}
      </span>{/if}{/snippet}
    </ListRow>
    {#if local && !st.folder && st.has_key && st.suggestions.length}
      <div class="pad quick">
        <span class="mac-callout sub">{t("sync.folder.quick")}</span>
        {#each st.suggestions as s (s.path)}
          <Button size="small" variant="bordered" icon="folder" disabled={!!busy} onclick={() => choose(s.path)}>{s.name}</Button>
        {/each}
      </div>
    {/if}
    {#if st.folder}
      <ListRow title={t("sync.auto")} subtitle={t("sync.autoHint")}>
        {#snippet trailing()}<Toggle checked={st.enabled} disabled={!!busy || !st.has_key} onchange={toggle} aria-label={t("sync.auto")} />{/snippet}
      </ListRow>
    {/if}
    {#if job}
      <ListRow title={t(`sync.running.${job.kind}`)} subtitle={job.message || ""}>
        {#snippet trailing()}<ProgressIndicator kind="circular" size="small" value={job.total ? job.done / job.total : undefined} label={job.label} />{/snippet}
      </ListRow>
    {:else if local && st.folder}
      <ListRow title={t("sync.now")} subtitle={st.new_peers ? t("sync.newPeers", { n: formatNumber(st.new_peers) }) : t("sync.nowHint")}>
        {#snippet trailing()}<Button size="small" variant="bordered" loading={busy === "now"} disabled={!!busy || !st.has_key || !st.folder_ok} onclick={now}>{t("sync.nowButton")}</Button>{/snippet}
      </ListRow>
    {/if}
  </List>

  {#if st.conflicts}
    <SyncConflicts onchange={load} />
  {/if}

  {#if st.peers.length}
    <List header={t("sync.peers")} footer={st.waiting ? t("sync.waiting", { n: formatNumber(st.waiting) }) : t("sync.peersHint")}>
      {#each st.peers as p (p.id)}
        <ListRow title={p.name || t("sync.otherMac")} icon="external-drive"
          subtitle={t("sync.peer", { date: when(p.imported_at), made: when(p.generated_at), n: formatNumber(p.drives || 0) })} />
      {/each}
    </List>
  {/if}

  {#if local}
    <List header={t("sync.file")} footer={t("sync.fileHint")}>
      <ListRow title={t("sync.export")} subtitle={t("sync.exportHint")} icon="share">
        {#snippet trailing()}<Button size="small" variant="bordered" loading={busy === "export"} disabled={!!busy || !st.has_key || !isMac} onclick={doExport}>{t("sync.exportButton")}</Button>{/snippet}
      </ListRow>
      {#if exported}
        <ListRow title={exported.error ? exported.message : exported.message} icon={exported.error ? "exclamation-triangle" : "checkmark"} iconTint={exported.error ? "orange" : "green"}>
          {#snippet trailing()}{#if exported.result?.path}<Button size="small" variant="bordered" onclick={() => revealPath(exported.result.path).catch((e) => toast(e.message, "error"))}>{t("menu.reveal")}</Button>{/if}{/snippet}
        </ListRow>
      {/if}
      <ListRow title={t("sync.import")} subtitle={t("sync.importHint")} icon="archive">
        {#snippet trailing()}<Button size="small" variant="bordered" loading={busy === "import"} disabled={!!busy || !!job || !isMac} onclick={() => doOpen()}>{t("sync.importButton")}</Button>{/snippet}
      </ListRow>
    </List>
  {/if}

  {#if st.log.length}
    <List header={t("sync.log")}>
      {#each st.log as l, i (i)}
        <ListRow title={l.summary} subtitle={when(l.at)} icon={l.kind === "error" ? "exclamation-triangle" : l.kind === "export" ? "share" : "refresh"}
          iconTint={l.kind === "error" ? "orange" : undefined} />
      {/each}
    </List>
  {/if}
{/if}

{#if ask}
  <div class="backdrop">
    <Alert title={t("sync.ask.title")} message={ask.hasKey ? t("sync.ask.other") : t("sync.ask.first")}
      textField={{ placeholder: t("sync.pw.label"), secure: true, value: ask.value, error: ask.error, onchange: (v) => (ask.value = v) }}
      actions={[
        { label: t("sync.ask.open"), role: "default", disabled: !ask.value || busy === "import", onPress: () => doOpen(ask.path, ask.value) },
        { label: t("common.cancel"), role: "cancel", onPress: () => (ask = null) },
      ]} />
  </div>
{/if}

{#if preview}
  <div class="backdrop">
    <Alert title={t("sync.pv.title", { name: preview.preview.machine || t("sync.otherMac") })}
      message={`${t("sync.pv.made", { date: when(preview.preview.generated_at) })}\n\n${previewText(preview.preview)}`}
      actions={[
        { label: t("sync.pv.merge"), role: "default", onPress: doImport },
        { label: t("common.cancel"), role: "cancel", onPress: closePreview },
      ]} />
  </div>
{/if}

<style>
  .pad { padding: var(--space-2) var(--space-3); }
  .fields { display: flex; flex-direction: column; gap: var(--space-2); max-width: 520px; }
  .row { display: flex; gap: var(--space-2); justify-content: flex-end; }
  .quick { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  .sub { color: var(--label-secondary); margin: 0; }
  .warn { color: var(--system-orange); margin: 0; }
  .acts { display: inline-flex; align-items: center; gap: var(--space-2); }
  .backdrop { position: fixed; inset: 0; z-index: 320; display: flex; align-items: center; justify-content: center; background: var(--media-scrim-light); }
</style>
