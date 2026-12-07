<script>
  /**
   * 選了幾張照片時，畫面下方浮起來的動作列（Mac 樣式的膠囊）：
   * 我的最愛、顏色標籤、加到相簿、關鍵字、移到垃圾桶；不常用的（AI 分析、匯出、疊放、封面、人物）收在「更多」。
   * 星等與挑片是攝影師工具，設定裡打開才出現。移到垃圾桶一定先問本人。
   */
  import { Icon, Menu } from "../ui/index.js";
  import { dismiss } from "../ui/platform.js";
  import ExportDialog from "./ExportDialog.svelte";
  import TagDialog from "./TagDialog.svelte";
  import { app, selection, toast, refresh, showDialog } from "../lib/state.svelte.js";
  import { addToAlbum, analyzeAssets, removeFromAlbum, setFavorite, trashAssets } from "../lib/actions.js";
  import { api } from "../lib/api.js";
  import { navigate } from "../lib/router.svelte.js";
  import { undoable } from "../lib/undo.svelte.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";

  const LABELS = ["red", "yellow", "green", "blue", "purple"];
  let open = $state(""); // 打開的選單："marks" | "more" | ""
  let exporting = $state(false);
  let tagging = $state(false);

  const ids = $derived([...selection]);
  const n = $derived(formatNumber(ids.length));
  const pro = $derived(!!app.server?.ui?.pro_tools);
  const albumId = $derived(app.context?.album);
  const personId = $derived(app.context?.person);
  const folderCtx = $derived(app.context?.folder);

  async function bulk(action, value) {
    const res = await api("/api/assets/bulk", { body: { ids, action, value } });
    toast(res.errors?.length ? t("sel.partial", { n: formatNumber(res.errors.length), error: res.errors[0] }) : t("sel.updated", { n }),
      res.errors?.length ? "error" : "info");
    refresh();
  }
  async function stackSelected() {
    await api("/api/assets/bulk", { body: { ids, action: "stack" } });
    toast(t("sel.stacked", { n }));
    refresh();
  }
  async function setFolderCover() {
    await api("/api/folders/cover", { body: { root_id: folderCtx.root, path: folderCtx.path, image_id: ids[0] } });
    toast(t("sel.folderCover"));
    refresh();
  }
  async function setCover() {
    await api(`/api/albums/${albumId}`, { body: { cover_id: ids[0] } });
    toast(t("sel.albumCover"));
    refresh();
  }
  async function notThisPerson() {
    await api(`/api/people/${personId}/remove`, { body: { ids } });
    toast(t("sel.notPerson", { n }));
    refresh();
  }
  // 移到另一個人物，或拆成新人物（在選擇視窗輸入新名字）；可以復原
  async function moveToPerson() {
    const target = await showDialog("person", { exclude: personId, allowNew: true, title: t("sel.moveTitle", { n }) });
    if (!target) return "keep";
    const body = target.id ? { ids, to: target.id } : { ids, name: target.name };
    const res = await api(`/api/people/${personId}/move`, { body });
    const back = personId;
    undoable(target.id ? t("sel.moved", { name: target.name || t("dlg.unnamed") }) : t("sel.split", { name: target.name }), async () => {
      await api("/api/people/move/undo", { body: { undo: res.undo } });
      navigate(`/people/${back}`, { replace: true });
    });
    refresh();
  }

  async function run(fn) {
    open = "";
    try {
      const keep = await fn();
      if (keep !== "keep") selection.clear();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  const moreItems = $derived([
    { label: t("sel.keywords"), onSelect: () => { open = ""; tagging = true; } },
    { label: t("pd.analyze"), onSelect: () => run(() => analyzeAssets(ids)) },
    { label: t("sel.export"), onSelect: () => { open = ""; exporting = true; } },
    ...(pro && ids.length > 1 ? [{ label: t("sel.stack"), onSelect: () => run(stackSelected) }] : []),
    ...(albumId ? [{ separator: true }, { label: t("sel.removeFromAlbum"), onSelect: () => run(() => removeFromAlbum(albumId, ids)) },
      ...(ids.length === 1 ? [{ label: t("sel.setAlbumCover"), onSelect: () => run(setCover) }] : [])] : []),
    ...(folderCtx && ids.length === 1 ? [{ label: t("sel.setFolderCover"), onSelect: () => run(setFolderCover) }] : []),
    ...(personId ? [{ separator: true }, { label: t("sel.moveToPerson"), onSelect: () => run(moveToPerson) },
      { label: t("sel.notThisPerson"), onSelect: () => run(notThisPerson) }] : []),
  ]);
  function onkey(e) {
    if (e.key === "Escape" && !open && !e.target.closest?.("input, textarea, [role=dialog], [role=alertdialog]")) selection.clear();
  }
</script>

<svelte:window onkeydown={onkey} />

<div class="selbar" role="toolbar" aria-label={t("sel.toolbar")}>
  <button class="tb" onclick={() => selection.clear()} aria-label={t("sel.clear")} title={t("sel.clear")}><Icon name="xmark" size={14} weight="semibold" /></button>
  <b class="mac-body count">{t("sel.count", { n })}</b>
  <span class="sep" aria-hidden="true"></span>
  <button class="tb" onclick={() => run(() => setFavorite(ids, true))} aria-label={t("pd.favorite")} title={t("pd.favorite")}><Icon name="heart" size={17} /></button>
  <span class="wrap" use:dismiss={() => open === "marks" && (open = "")}>
    <button class="tb" class:active={open === "marks"} onclick={() => (open = open === "marks" ? "" : "marks")} aria-haspopup="true" aria-expanded={open === "marks"}
      aria-label={t("pd.label")} title={t("pd.label")}><Icon name="tag" size={17} /></button>
    {#if open === "marks"}
      <div class="pop lg-glass lg-glass-regular" role="group" aria-label={t("pd.label")}>
        <div class="row">
          {#each LABELS as key (key)}
            <button class="dot" style:--c="var(--label-{key})" aria-label={t(`label.${key}`)} title={t(`label.${key}`)} onclick={() => run(() => bulk("label", key))}></button>
          {/each}
          <button class="plain mac-callout" onclick={() => run(() => bulk("label", ""))}>{t("sel.clearLabel")}</button>
        </div>
        {#if pro}
          <div class="row">
            {#each [1, 2, 3, 4, 5] as k (k)}
              <button class="plain star mac-callout" aria-label={t("pd.stars", { n: k })} onclick={() => run(() => bulk("rating", k))}>{k}<Icon name="star-fill" size={11} /></button>
            {/each}
          </div>
          <div class="row">
            <button class="plain mac-callout" onclick={() => run(() => bulk("rating", 0))}>{t("sel.clearRating")}</button>
            <button class="plain mac-callout" onclick={() => run(() => bulk("rating", -1))}><Icon name="reject" size={13} />{t("sel.reject")}</button>
          </div>
        {/if}
      </div>
    {/if}
  </span>
  <button class="tb" onclick={() => run(() => addToAlbum(ids))} aria-label={t("viewer.addToAlbum")} title={t("viewer.addToAlbum")}><Icon name="album" size={17} /></button>
  <span class="wrap" use:dismiss={() => open === "more" && (open = "")}>
    <button class="tb" class:active={open === "more"} onclick={() => (open = open === "more" ? "" : "more")} aria-haspopup="menu" aria-expanded={open === "more"}
      aria-label={t("viewer.more")} title={t("viewer.more")}><Icon name="ellipsis" size={17} /></button>
    {#if open === "more"}
      <Menu items={moreItems} width={230} autofocus onclose={() => (open = "")} class="up" />
    {/if}
  </span>
  <span class="sep" aria-hidden="true"></span>
  <button class="tb danger" onclick={() => run(async () => ((await trashAssets(ids)).length ? null : "keep"))} aria-label={t("viewer.trash")} title={t("viewer.trash")}>
    <Icon name="trash" size={17} />
  </button>
</div>

{#if tagging}
  <TagDialog {ids} onclose={() => (tagging = false)} />
{/if}
{#if exporting}
  <ExportDialog {ids} onclose={(done) => { exporting = false; if (done) selection.clear(); }} />
{/if}

<style>
  /* 浮在畫面下方中央的膠囊，不蓋住工具列和搜尋欄 */
  .selbar { position: fixed; left: 50%; bottom: calc(var(--space-8) + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 60;
    display: flex; align-items: center; gap: 2px; padding: var(--space-1) var(--space-2); border-radius: var(--radius-capsule);
    background: var(--control-bg); color: var(--label-primary); box-shadow: 0 0 0 1px var(--separator), var(--shadow-lg, 0 8px 28px var(--media-scrim-light));
    animation: up var(--dur-fast) ease-out; max-width: calc(100vw - var(--space-6)); }
  @keyframes up { from { transform: translate(-50%, 16px); opacity: 0; } }
  .count { padding: 0 var(--space-2) 0 var(--space-1); white-space: nowrap; font-weight: 600; font-feature-settings: "tnum"; }
  .sep { width: 1px; height: var(--space-5); margin: 0 var(--space-1); background: var(--separator); }
  .tb { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--radius-capsule);
    background: none; color: var(--label-primary); cursor: pointer; }
  .tb:hover, .tb.active { background: var(--fill-tertiary); }
  .tb:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .tb.danger { color: var(--system-red); }
  .wrap { position: relative; display: flex; }
  .pop { position: absolute; bottom: calc(100% + var(--space-2)); left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; gap: var(--space-2);
    padding: var(--space-3); border-radius: var(--radius-lg, var(--radius-md)); min-width: 220px; }
  .row { display: flex; align-items: center; gap: var(--space-2); }
  .dot { width: 20px; height: 20px; padding: 0; border: 0; border-radius: var(--radius-capsule); background: var(--c); cursor: pointer; }
  .dot:hover { box-shadow: 0 0 0 2px var(--control-bg), 0 0 0 4px var(--c); }
  .plain { display: inline-flex; align-items: center; gap: 2px; padding: 2px var(--space-2); border: 0; border-radius: var(--radius-sm); background: var(--fill-tertiary);
    color: var(--label-primary); cursor: pointer; }
  .plain:hover { background: var(--fill-secondary); }
  .star :global(svg) { color: var(--system-yellow); }
  .wrap :global(.up) { position: absolute; bottom: calc(100% + var(--space-2)); right: 0; z-index: 2; }
  @media (max-width: 600px) { .count { display: none; } }
</style>
