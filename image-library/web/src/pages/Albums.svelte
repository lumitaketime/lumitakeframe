<script>
  import Loading from "../components/Loading.svelte";
  import Icon from "../components/Icon.svelte";
  import { api, thumbUrl } from "../lib/api.js";
  import { navigate, link } from "../lib/router.svelte.js";
  import { app, showDialog, toast } from "../lib/state.svelte.js";
  import Menu from "../components/Menu.svelte";
  import { flip } from "svelte/animate";
  import { DUR } from "../lib/motion.js";
  import { mdiImageAlbum, mdiPlus, mdiAutoFix, mdiSort, mdiStar, mdiStarOutline } from "../lib/icons.js";
  import { reorder, sortCards, moveKey } from "../lib/reorder.js";
  import { refresh } from "../lib/state.svelte.js";
  import { t, quote, formatNumber } from "../i18n/index.svelte.js";

  // ---- 排序、收藏、拖曳 ----
  const SORTS = ["updated", "name", "created", "count", "custom"]; // 語言檔 alb.sort.<值>
  const sortMode = $derived(app.server?.ui?.album_sort || "updated");
  let dragOrder = $state(null); // 拖曳中的順序（album id）
  const fields = (a) => ({ name: a.name, updated: a.updated_at, created: a.created_at, count: a.count, position: a.position });
  const display = $derived.by(() => {
    if (!albums) return [];
    if (!dragOrder) return sortCards(albums, sortMode, fields);
    const byId = new Map(albums.map((a) => [a.id, a]));
    return dragOrder.map((id) => byId.get(Number(id))).filter(Boolean);
  });
  const favs = $derived(display.filter((a) => a.favorite));
  const rest = $derived(display.filter((a) => !a.favorite));

  async function setSort(mode) {
    if (app.server?.ui) app.server.ui.album_sort = mode;
    await api("/api/settings", { body: { album_sort: mode } });
  }
  const sortItems = $derived([{ section: t("alb.sort") }, ...SORTS.map((v) => ({ label: t(`alb.sort.${v}`), checked: sortMode === v, run: () => setSort(v) }))]);

  async function toggleFav(e, a) {
    e.preventDefault();
    e.stopPropagation();
    a.favorite = a.favorite ? 0 : 1;
    await api(`/api/albums/${a.id}`, { body: { favorite: !!a.favorite } });
    toast(a.favorite ? t("alb.faved", { name: quote(a.name) }) : t("alb.unfaved", { name: quote(a.name) }));
    refresh();
  }

  const dragOpts = {
    onmove(from, to) {
      dragOrder = moveKey(dragOrder || display.map((a) => String(a.id)), from, to).map(String);
    },
    async ondrop() {
      if (!dragOrder) return;
      const ids = dragOrder.map(Number);
      ids.forEach((id, i) => { const a = albums.find((x) => x.id === id); if (a) a.position = i; });
      dragOrder = null;
      await api("/api/albums/order", { body: { ids } });
      if (sortMode !== "custom") {
        await setSort("custom");
        toast(t("alb.customSort"));
      }
    },
  };

  let albums = $state(null);
  let smart = $state([]);
  $effect(() => {
    app.refreshKey;
    api("/api/albums").then((a) => (albums = a));
    api("/api/smart-albums").then((a) => (smart = a));
  });

  async function create() {
    const name = await showDialog("prompt", { title: t("alb.create"), placeholder: t("alb.namePlaceholder"), ok: t("alb.createOk"), value: "" });
    if (!name?.trim()) return;
    const a = await api("/api/albums", { body: { name: name.trim() } });
    toast(t("alb.created"));
    navigate(`/albums/${a.id}`);
  }

  const range = (a) => {
    if (!a.start_at) return "";
    const s = a.start_at.slice(0, 7).replace("-", "/");
    const e = a.end_at.slice(0, 7).replace("-", "/");
    return s === e ? s : `${s} – ${e}`;
  };
</script>

<div class="page">
  <div class="page-head">
    <h1>{t("photos.albums")}</h1>
    {#if albums?.length > 1}<Menu icon={mdiSort} label={t("alb.sort")} items={sortItems} />{/if}
    <button class="btn" onclick={create}><Icon path={mdiPlus} size={18} />{t("alb.create")}</button>
  </div>
  {#if smart.length}
    <h2 class="section-title">{t("alb.smart")} <span class="muted small">{t("alb.smartHint")}</span></h2>
    <div class="card-grid smart">
      {#each smart as a (a.id)}
        <a class="cover-card" href={`/albums/smart/${a.id}`} use:link>
          <div class="cover">
            {#if a.cover}<img src={thumbUrl({ id: a.cover })} alt="" loading="lazy" />{:else}<Icon path={mdiAutoFix} size={48} />{/if}
            <span class="smart-badge"><Icon path={mdiAutoFix} size={14} /></span>
          </div>
          <div class="name">{a.name}</div>
          <div class="sub">{t("alb.items", { n: formatNumber(a.count) })} · {a.query}</div>
        </a>
      {/each}
    </div>
    <h2 class="section-title">{t("photos.albums")}</h2>
  {/if}
  {#if !albums}<Loading kind="cards" />{/if}
  {#if albums && !albums.length}
    <div class="empty">
      <h2>{t("alb.empty")}</h2>
      <p>{t("alb.emptyHint")}</p>
    </div>
  {/if}
  {#snippet card(a)}
    <a class="cover-card" href={`/albums/${a.id}`} use:link data-reorder-key={a.id} draggable="false">
      <div class="cover">
        {#if a.cover}<img src={thumbUrl({ id: a.cover })} alt="" loading="lazy" draggable="false" />{:else}<Icon path={mdiImageAlbum} size={48} />{/if}
        <button class="fav-btn" class:on={a.favorite} onclick={(e) => toggleFav(e, a)} aria-pressed={!!a.favorite}
          aria-label={a.favorite ? t("alb.unfav") : t("alb.fav")} title={a.favorite ? t("alb.unfav") : t("alb.favHint")}>
          <Icon path={a.favorite ? mdiStar : mdiStarOutline} size={20} />
        </button>
      </div>
      <div class="name">{a.name}</div>
      <div class="sub">{t("alb.items", { n: formatNumber(a.count) })}{range(a) ? ` · ${range(a)}` : ""}</div>
    </a>
  {/snippet}
  {#if favs.length}
    <h2 class="section-title">{t("alb.favs")}</h2>
    <div class="card-grid favs" use:reorder={dragOpts}>
      {#each favs as a (a.id)}<div class="slot" animate:flip={{ duration: DUR.quick }}>{@render card(a)}</div>{/each}
    </div>
    {#if rest.length}<h2 class="section-title">{t("alb.all")}</h2>{/if}
  {/if}
  <div class="card-grid" use:reorder={dragOpts}>
    {#each rest as a (a.id)}<div class="slot" animate:flip={{ duration: DUR.quick }}>{@render card(a)}</div>{/each}
  </div>
  {#if albums?.length > 1}<p class="muted tiny tip">{t("alb.dragTip")}</p>{/if}
</div>

<style>
  a.cover-card { text-decoration: none; display: block; }
  .favs { margin-bottom: 8px; }
  .tip { margin-top: 20px; }
  .smart { margin-bottom: 8px; }
  .smart-badge { position: absolute; right: 8px; top: 8px; background: var(--primary); color: var(--on-primary); border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; }
</style>
