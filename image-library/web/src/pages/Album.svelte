<script>
  import Loading from "../components/Loading.svelte";
  import DateGroups from "../components/DateGroups.svelte";
  import Icon from "../components/Icon.svelte";
  import CoverPicker from "../components/CoverPicker.svelte";
  import { api } from "../lib/api.js";
  import { navigate, link } from "../lib/router.svelte.js";
  import { app, showDialog, toast, refresh } from "../lib/state.svelte.js";
  import { t, quote } from "../i18n/index.svelte.js";
  import { confirm } from "../lib/actions.js";
  import { mdiPencilOutline, mdiDeleteOutline, mdiCreation, mdiImageOutline } from "../lib/icons.js";

  let { id } = $props();
  let album = $state(null);
  let error = $state("");
  let picking = $state(false);

  async function saveCover(imageId) {
    await api(`/api/albums/${id}`, { body: { cover_id: imageId || 0 } });
    toast(imageId ? t("album.coverSet") : t("album.coverAuto"));
    refresh();
  }

  $effect(() => {
    app.context = { album: id };
  });

  $effect(() => {
    app.refreshKey;
    api(`/api/albums/${id}`).then((a) => (album = a)).catch((e) => (error = e.message));
  });

  async function rename() {
    const name = await showDialog("prompt", { title: t("album.renameTitle"), value: album.name, ok: t("common.save") });
    if (!name?.trim()) return;
    await api(`/api/albums/${id}`, { body: { name: name.trim() } });
    refresh();
  }

  async function remove() {
    if (!(await confirm(t("album.deleteTitle"), t("album.deleteMessage", { name: quote(album.name) }), { ok: t("album.delete"), danger: true }))) return;
    await api(`/api/albums/${id}`, { method: "DELETE" });
    toast(t("album.deleted"));
    navigate("/albums");
  }

  async function analyze() {
    await api("/api/jobs", { body: { kind: "analyze", album_id: id } });
    toast(t("album.analyzeQueued"));
    refresh();
  }
</script>

<div class="page">
  {#if error}
    <div class="empty"><h2>{error}</h2><a href="/albums" use:link>{t("album.back")}</a></div>
  {:else if album}
    <DateGroups
      assets={album.assets}
      storeKey={`album:${id}`}
      title={album.name}
      back="/albums"
      crumbs={[{ label: t("photos.albums"), href: "/albums" }]}
      menu={[
        { label: t("album.rename"), icon: mdiPencilOutline, run: rename },
        { label: t("album.changeCover"), icon: mdiImageOutline, run: () => (picking = true), disabled: !album.assets.length },
        { label: t("album.analyze"), icon: mdiCreation, run: analyze },
        { label: t("album.delete"), icon: mdiDeleteOutline, run: remove, danger: true },
      ]}
    />
    {#if !album.assets.length}
      <div class="empty"><p>{t("album.empty")}</p></div>
    {/if}
  {:else}
    <Loading kind="grid" />
  {/if}
</div>

{#if picking && album}
  <CoverPicker title={album.name} scope={`album:${id}`} current={album.cover_id} auto={album.assets[0]?.id}
    onsave={saveCover} onclose={() => (picking = false)} />
{/if}

