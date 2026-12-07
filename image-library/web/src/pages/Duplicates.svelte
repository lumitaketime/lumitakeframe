<script>
  /**
   * 空間與重複 → 相似照片：幾乎一樣的照片（連拍、縮小或重新壓縮過的版本）。
   * 每組先建議保留一張（星等、最愛、RAW、解析度高的優先），點照片切換要不要保留；
   * 按「其餘移到垃圾桶」前一定先問本人，移到垃圾桶後清空前都可以還原。完全相同的檔案在「重複檔案」那一頁（會完整比對內容）。
   */
  import { Button, Icon, ProgressIndicator } from "../ui/index.js";
  import { api, thumbUrl } from "../lib/api.js";
  import { app, openViewer, refresh, toast } from "../lib/state.svelte.js";
  import { confirm } from "../lib/actions.js";
  import { setFrame } from "../shell/frame.svelte.js";
  import { t, formatNumber, formatBytes, formatDateTime } from "../i18n/index.svelte.js";

  let data = $state(null);
  let error = $state("");
  let keep = $state({}); // 每組選擇保留的 id
  const running = $derived((app.server?.jobs?.active || []).some((j) => j.kind === "dups"));

  $effect(() => {
    app.refreshKey;
    api("/api/duplicates").then((d) => {
      data = d;
      error = "";
      const k = {};
      for (const g of d.similar) k[key(g)] = new Set([g.keep]);
      keep = k;
    }).catch((e) => (error = e.message));
  });
  $effect(() => {
    setFrame({ crumbs: [], location: null, info: null, status: data?.computed_at ? t("similar.status", { n: formatNumber(data.total_similar) }) : "" });
  });

  const key = (g) => g.items.map((i) => i.id).sort((a, b) => a - b).join(",");
  const groups = $derived(data ? data.similar : []);

  async function start() {
    try {
      await api("/api/jobs", { body: { kind: "dups" } });
      toast(t("similar.started"));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  function toggleKeep(g, id) {
    const set = new Set(keep[key(g)]);
    set.has(id) ? set.delete(id) : set.add(id);
    keep = { ...keep, [key(g)]: set };
  }

  async function cleanGroup(g) {
    const kept = keep[key(g)];
    if (!kept?.size) return toast(t("similar.keepOne"), "error");
    const ids = g.items.filter((i) => !kept.has(i.id)).map((i) => i.id);
    if (!ids.length) return;
    const ok = await confirm(t("similar.trashTitle"), t("similar.trashMessage", { keep: formatNumber(kept.size), n: formatNumber(ids.length) }),
      { ok: t("similar.trashOk"), danger: true });
    if (!ok) return;
    try {
      const res = await api("/api/assets/bulk", { body: { ids, action: "trash" } });
      toast(t("similar.trashed", { n: formatNumber(res.done) }));
      data.similar = data.similar.filter((x) => x !== g);
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function ignore(g) {
    try {
      await api("/api/duplicates/ignore", { body: { ids: g.items.map((i) => i.id) } });
      data.similar = data.similar.filter((x) => x !== g);
    } catch (e) {
      toast(e.message, "error");
    }
  }
</script>

<div class="similar">
  <header class="top">
    <p class="mac-body sub">{t("similar.lead")}</p>
    <span class="grow"></span>
    {#if running}
      <span class="mac-callout sub busy"><ProgressIndicator kind="spinner" size="small" label={t("similar.running")} />{t("similar.running")}</span>
    {:else}
      <Button variant={data?.computed_at ? "bordered" : "borderedProminent"} onclick={start} disabled={!data}>
        {data?.computed_at ? t("similar.again") : t("similar.start")}
      </Button>
    {/if}
  </header>
  {#if data?.computed_at}<p class="mac-caption-1 sub when">{t("similar.when", { time: formatDateTime(new Date(data.computed_at)) })}</p>{/if}

  {#if error}
    <div class="state" role="alert"><p class="mac-body">{error}</p></div>
  {:else if !data}
    <div class="state"><ProgressIndicator kind="spinner" label={t("view.loading")} /></div>
  {:else if !data.computed_at}
    <div class="state">
      <Icon name="duplicate" size={40} />
      <h2 class="mac-title-3">{t("similar.emptyTitle")}</h2>
      <p class="mac-body">{t("similar.emptyHint")}</p>
    </div>
  {:else if !groups.length}
    <div class="state"><h2 class="mac-title-3">{t("similar.none")}</h2></div>
  {:else}
    <p class="mac-callout sub hint">{t("similar.howto")}</p>
    <ul class="groups">
      {#each groups as g (key(g))}
        <li class="group">
          <div class="items">
            {#each g.items as item (item.id)}
              {@const kept = keep[key(g)]?.has(item.id)}
              <div class="item" class:kept>
                <button class="pic" onclick={() => toggleKeep(g, item.id)} ondblclick={() => openViewer(g.items, g.items.indexOf(item))}
                  aria-pressed={kept} aria-label={t(kept ? "similar.kept" : "similar.notKept", { name: item.name })}>
                  <img src={thumbUrl(item)} alt="" loading="lazy" />
                  {#if kept}<span class="badge"><Icon name="checkmark" size={12} weight="bold" />{t("similar.keep")}</span>{/if}
                </button>
                <span class="name mac-callout" title={item.name}>{item.name}</span>
                <span class="meta mac-caption-1">{item.width}×{item.height} · {formatBytes(item.size)}{item.raw ? " · RAW" : ""}</span>
                <span class="meta mac-caption-1" title={item.path}>{item.folder || t("similar.rootFolder")}</span>
              </div>
            {/each}
          </div>
          <div class="actions">
            <Button size="small" role="destructive" onclick={() => cleanGroup(g)}>{t("similar.trashRest")}</Button>
            <Button size="small" variant="borderless" onclick={() => ignore(g)}>{t("similar.ignore")}</Button>
          </div>
        </li>
      {/each}
    </ul>
    {#if data.total_similar > groups.length}<p class="mac-caption-1 sub more">{t("similar.more", { n: formatNumber(data.total_similar - groups.length) })}</p>{/if}
  {/if}
</div>

<style>
  .similar { padding: var(--space-4) var(--space-6) var(--space-8); max-width: 1100px; color: var(--label-primary); }
  h2, p { margin: 0; }
  .sub { color: var(--label-secondary); }
  .top { display: flex; align-items: center; gap: var(--space-4); flex-wrap: wrap; }
  .top p { max-width: 640px; }
  .grow { flex: 1; }
  .busy { display: flex; align-items: center; gap: var(--space-2); }
  .when { margin-top: var(--space-1); }
  .hint { margin: var(--space-5) 0 var(--space-3); }
  .groups { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
  .group { padding: var(--space-3); border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--separator); }
  .items { display: flex; gap: var(--space-3); overflow-x: auto; padding-bottom: var(--space-1); }
  .item { width: 168px; flex: none; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .pic { position: relative; display: block; width: 100%; padding: 0; border: 0; border-radius: var(--radius-sm); background: var(--fill-quaternary); cursor: pointer;
    box-shadow: 0 0 0 1px var(--separator); }
  .pic img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: var(--radius-sm); }
  .item.kept .pic { box-shadow: 0 0 0 3px var(--accent); }
  .pic:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .badge { position: absolute; left: var(--space-1); top: var(--space-1); display: flex; align-items: center; gap: 2px; padding: 1px var(--space-2) 1px var(--space-1);
    border-radius: var(--radius-capsule); background: var(--accent); color: var(--label-on-accent, white); font-size: var(--text-caption-1); font-weight: 600; }
  .name { margin-top: var(--space-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { color: var(--label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .actions { display: flex; gap: var(--space-2); margin-top: var(--space-3); flex-wrap: wrap; }
  .more { margin-top: var(--space-3); }
  .state { display: flex; flex-direction: column; align-items: center; gap: var(--space-3); padding: var(--space-10) var(--space-6); text-align: center; color: var(--label-secondary); }
  .state h2 { color: var(--label-primary); }
  .state p { max-width: 460px; }
  @media (max-width: 760px) { .similar { padding: var(--space-3) var(--space-4) var(--space-8); } .item { width: 132px; } }
</style>
