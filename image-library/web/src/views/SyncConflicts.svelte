<script>
  /**
   * 與其他 Mac 同步：兩台都改過、改得不一樣的項目，列出來讓本人選（選之前保留這台的）。
   * 每一項可以選「這台的」或「另一台的」，也可以一次全部選同一邊；按「套用」才生效。
   * 選好的下次同步時會帶到另一台，兩台就一樣了。只改目錄，不碰硬碟上的檔案。
   */
  import { Button, List, ListRow, ProgressIndicator, SegmentedControl } from "../ui/index.js";
  import { loadConflicts, resolveConflicts } from "../data/sync.js";
  import { t, formatNumber, formatDateTime, colon, paren } from "../i18n/index.svelte.js";
  import { app, toast, refresh } from "../lib/state.svelte.js";
  import { prettyName } from "../lib/names.js";

  let { onchange, compact = false } = $props();

  let items = $state(null);
  let names = $state({});
  let picks = $state({});
  let busy = $state(false);
  let error = $state("");

  async function load() {
    try {
      const d = await loadConflicts();
      items = d.items;
      names = d.categories || {};
      picks = Object.fromEntries(d.items.map((x) => [x.key, picks[x.key] || "local"]));
      error = "";
    } catch (e) {
      error = e.message;
    }
  }
  $effect(() => {
    app.refreshKey;
    load();
  });

  const STARS = (n) => "★".repeat(Math.max(0, Math.min(5, n || 0)));
  /** 把一項的內容寫成一句話（給本人比較兩邊） */
  function summarize(kind, v) {
    if (v == null) return t("sync.c.none");
    switch (kind) {
      case "doc": return [v.doc_type, v.summary].filter(Boolean).join(" · ") || t("sync.c.empty");
      case "cat": return names[v.category] || v.category;
      case "category": return v.merged_into ? t("sync.c.merged", { name: names[v.merged_into] || v.merged_into }) : [v.name, v.description].filter(Boolean).join(" · ");
      case "label": return v.label ? t(`label.${v.label}`) : t("sync.c.none");
      case "photo": return [STARS(v.rating), v.favorite ? t("sync.c.favorite") : "", v.note || "",
        ...(JSON.parse(v.user_tags || "[]") || [])].filter(Boolean).join(" · ") || t("sync.c.empty");
      case "album": return v.description || t("sync.c.album");
      case "albumitem": return t("sync.c.inAlbum");
      case "smart": return t("sync.c.smart");
      case "link": return v.name || t("sync.c.link");
      case "pref": return v.favorite ? t("sync.c.favorite") : t("sync.c.notFavorite");
      case "mark": return t("sync.c.marked");
      case "health": return t(`sync.c.health.${v.decision}`) || v.decision;
      case "rule": return t("sync.c.rule");
      default: return typeof v.value === "string" ? v.value : JSON.stringify(v);
    }
  }
  const KIND_ICON = { doc: "document", cat: "tag", category: "tag", label: "tag", photo: "photo", album: "photo", albumitem: "photo",
    smart: "magnifyingglass", link: "star", pref: "star", mark: "trash", health: "external-drive", rule: "tag", cover: "photo", kv: "gear" };
  const target = (x) => (x.target || "").split("/").map(prettyName).join("/");

  const setAll = (side) => (picks = Object.fromEntries(items.map((x) => [x.key, side])));
  async function apply() {
    busy = true;
    try {
      const d = await resolveConflicts(picks);
      toast(t("sync.c.applied", { n: formatNumber(d.done) }));
      items = d.items;
      refresh();
      onchange?.();
    } catch (e) {
      toast(e.message, "error");
    } finally {
      busy = false;
    }
  }
  const peer = $derived(items?.[0]?.peer || t("sync.otherMac"));
</script>

{#if error}
  <p class="mac-callout err" role="alert">{error}</p>
{:else if !items}
  <div class="pad"><ProgressIndicator kind="spinner" size="small" label={t("view.loading")} /></div>
{:else if items.length}
  <List header={compact ? "" : t("sync.c.title", { n: formatNumber(items.length) })} footer={t("sync.c.hint")}>
    {#each items as x (x.key)}
      <ListRow title={`${t(`sync.kind.${x.kind}`)} · ${target(x)}`} icon={KIND_ICON[x.kind] || "info"}
        subtitle={`${colon(t("sync.c.thisMac"), summarize(x.kind, x.local))}  |  ${colon(x.peer || peer, summarize(x.kind, x.remote))}${x.remote_at ? paren(formatDateTime(new Date(x.remote_at))) : ""}`}>
        {#snippet trailing()}<SegmentedControl size="small" value={picks[x.key]} onchange={(v) => (picks = { ...picks, [x.key]: v })}
          segments={[{ value: "local", label: t("sync.c.keepLocal") }, { value: "remote", label: t("sync.c.useRemote", { name: x.peer || peer }) }]} />{/snippet}
      </ListRow>
    {/each}
    <div class="bar">
      <Button size="small" variant="bordered" disabled={busy} onclick={() => setAll("local")}>{t("sync.c.allLocal")}</Button>
      <Button size="small" variant="bordered" disabled={busy} onclick={() => setAll("remote")}>{t("sync.c.allRemote", { name: peer })}</Button>
      <span class="grow"></span>
      <Button size="small" variant="borderedProminent" loading={busy} onclick={apply}>{t("sync.c.apply")}</Button>
    </div>
  </List>
{/if}

<style>
  .pad { padding: var(--space-2) var(--space-3); }
  .err { color: var(--destructive); margin: 0; }
  .bar { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); flex-wrap: wrap; }
  .grow { flex: 1; }
</style>
