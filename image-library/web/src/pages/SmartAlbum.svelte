<script>
  import Loading from "../components/Loading.svelte";
  import BackButton from "../components/BackButton.svelte";
  import Grid from "../components/Grid.svelte";
  import Icon from "../components/Icon.svelte";
  import { api } from "../lib/api.js";
  import { navigate, link } from "../lib/router.svelte.js";
  import { app, showDialog, toast, refresh } from "../lib/state.svelte.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";
  import { confirm } from "../lib/actions.js";
  import { mdiArrowLeft, mdiPencilOutline, mdiDeleteOutline, mdiAutoFix } from "../lib/icons.js";

  let { id } = $props();
  let album = $state(null);
  let error = $state("");

  $effect(() => {
    app.refreshKey;
    api(`/api/smart-albums/${id}`).then((a) => (album = a)).catch((e) => (error = e.message));
  });

  async function edit() {
    const name = await showDialog("prompt", { title: t("smart.nameTitle"), value: album.name, ok: t("smart.next") });
    if (name === null || name === undefined) return;
    const query = await showDialog("prompt", { title: t("smart.queryTitle"), value: album.query, ok: t("common.save") });
    if (!query) return;
    await api("/api/smart-albums", { body: { id, name, query } });
    refresh();
  }

  async function remove() {
    if (!(await confirm(t("smart.deleteTitle"), t("smart.deleteMessage"), { ok: t("common.delete"), danger: true }))) return;
    await api(`/api/smart-albums/${id}`, { method: "DELETE" });
    toast(t("smart.deleted"));
    navigate("/albums");
  }
</script>

<div class="page">
  {#if error}
    <div class="empty"><h2>{error}</h2><a href="/albums" use:link>{t("album.back")}</a></div>
  {:else if album}
    <div class="page-head">
      <BackButton to="/albums" label={t("album.back")} />
      <h1><Icon path={mdiAutoFix} size={22} />{album.name}</h1>
      <button class="icon-btn" onclick={edit} title={t("common.edit")} aria-label={t("common.edit")}><Icon path={mdiPencilOutline} /></button>
      <button class="icon-btn" onclick={remove} title={t("common.delete")} aria-label={t("common.delete")}><Icon path={mdiDeleteOutline} /></button>
    </div>
    <p class="muted small sub">{t("alb.items", { n: formatNumber(album.count) })} · {t("smart.query")}<code>{album.query}</code> · {t("smart.auto")}</p>
    {#if album.assets.length}
      <Grid assets={album.assets} />
    {:else}
      <div class="empty"><p>{t("smart.empty")}</p></div>
    {/if}
  {:else}
    <Loading kind="grid" />
  {/if}
</div>

<style>
  h1 { display: flex; align-items: center; gap: 8px; }
  h1 :global(svg) { color: var(--primary); }
  .sub { margin: -8px 0 16px 52px; }
  code { background: var(--surface-container); padding: 1px 6px; border-radius: var(--corner-small); }
</style>
