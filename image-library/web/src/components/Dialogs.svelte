<script>
  import { composing, submitEnter } from "../lib/ime.js";
  import Modal from "./Modal.svelte";
  import Icon from "./Icon.svelte";
  import { api, thumbUrl } from "../lib/api.js";
  import { dialogs, closeDialog } from "../lib/state.svelte.js";
  import { mdiImageAlbum, mdiPlus } from "../lib/icons.js";
  import { Alert } from "../ui/index.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";

  const d = $derived(dialogs.current);

  // ---- 相簿 ----
  let albums = $state([]);
  let newName = $state("");
  let people = $state([]);
  let personQuery = $state("");
  const filteredPeople = $derived(
    people.filter((p) => p.id !== d?.props?.exclude && (!personQuery || (p.name || "").toLowerCase().includes(personQuery.toLowerCase()))),
  );

  $effect(() => {
    if (d?.kind === "person") {
      personQuery = "";
      api("/api/people").then((p) => (people = p));
    }
    if (d?.kind === "album") {
      newName = "";
      api("/api/albums").then((a) => (albums = a));
    }
  });
</script>

{#if d?.kind === "confirm"}
  <!-- 確認視窗用 Mac 的警示樣式；會刪東西的按鈕是紅色，Esc 等於取消 -->
  <div class="alert-backdrop">
    <Alert title={d.props.title} message={d.props.message} presented actions={[
      ...(d.props.noCancel ? [] : [{ label: d.props.cancel || t("common.cancel"), role: "cancel", onPress: () => closeDialog(false) }]),
      { label: d.props.ok || t("common.ok"), role: d.props.danger ? "destructive" : "default", onPress: () => closeDialog(true) },
    ]} />
  </div>
{:else if d?.kind === "prompt"}
  <Modal title={d.props.title} onclose={() => closeDialog(null)}>
    <!-- svelte-ignore a11y_autofocus -->
    <input class="input" bind:value={d.props.value} placeholder={d.props.placeholder || ""} autofocus
      onkeydown={(e) => submitEnter(e) && closeDialog(d.props.value)} />
    {#snippet actions()}
      <button class="btn ghost" onclick={() => closeDialog(null)}>{t("common.cancel")}</button>
      <button class="btn" onclick={() => closeDialog(d.props.value)}>{d.props.ok || t("common.ok")}</button>
    {/snippet}
  </Modal>
{:else if d?.kind === "person"}
  <Modal title={d.props.title || t("dlg.pickPerson")} onclose={() => closeDialog(null)}>
    <input class="input" bind:value={personQuery} placeholder={t("dlg.filterPeople")} />
    {#if d.props.allowNew && personQuery.trim()}
      <button class="item" onclick={() => closeDialog({ name: personQuery.trim() })}>
        <span class="thumb"><Icon path={mdiPlus} /></span><span class="label"><b>{t("dlg.newPerson", { name: personQuery.trim() })}</b></span>
      </button>
    {/if}
    <div class="list">
      {#each filteredPeople as p (p.id)}
        <button class="item" onclick={() => closeDialog(p)}>
          <span class="thumb round"><img src={`/api/faces/${p.cover_face_id}/thumb`} alt="" /></span>
          <span class="label"><b>{p.name || t("dlg.unnamed")}</b><span class="muted small">{t("dlg.photoCount", { n: formatNumber(p.count) })}</span></span>
        </button>
      {:else}
        <p class="muted small">{t("dlg.noPeople")}</p>
      {/each}
    </div>
  </Modal>
{:else if d?.kind === "album"}
  <Modal title={t("dlg.addToAlbum", { n: formatNumber(d.props.count) })} onclose={() => closeDialog(null)}>
    <div class="new">
      <input class="input" bind:value={newName} placeholder={t("dlg.newAlbum")}
        onkeydown={(e) => submitEnter(e) && newName.trim() && closeDialog({ name: newName.trim() })} />
      <button class="btn" disabled={!newName.trim()} onclick={() => closeDialog({ name: newName.trim() })}>
        <Icon path={mdiPlus} size={18} />{t("dlg.create")}
      </button>
    </div>
    <div class="list">
      {#each albums as a (a.id)}
        <button class="item" onclick={() => closeDialog({ id: a.id, name: a.name })}>
          <span class="thumb">
            {#if a.cover}<img src={thumbUrl({ id: a.cover })} alt="" />{:else}<Icon path={mdiImageAlbum} />{/if}
          </span>
          <span class="label"><b>{a.name}</b><span class="muted small">{t("photos.count", { count: formatNumber(a.count) })}</span></span>
        </button>
      {:else}
        <p class="muted small">{t("dlg.noAlbums")}</p>
      {/each}
    </div>
  </Modal>
{/if}

<style>
  /* 警示自己會畫半透明的底（presented），這裡只負責蓋在所有畫面（包括看照片的畫面）上面 */
  .alert-backdrop { position: fixed; inset: 0; z-index: 320; display: flex; }
  .alert-backdrop :global(.lg-scrim) { flex: 1; }
  .new { display: flex; gap: 8px; margin: 4px 0 12px; }
  .list { display: flex; flex-direction: column; gap: 2px; max-height: 46vh; overflow-y: auto; }
  .item {
    display: flex; align-items: center; gap: 12px; padding: 8px; border: 0; background: none;
    border-radius: var(--corner-medium); cursor: pointer; text-align: left; color: inherit;
  }
  .item:hover { background: var(--surface-container); }
  .thumb {
    width: 48px; height: 48px; border-radius: var(--corner-medium); overflow: hidden; background: var(--surface-container);
    display: flex; align-items: center; justify-content: center; color: var(--on-surface-variant); flex-shrink: 0;
  }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .thumb.round { border-radius: 50%; }
  .label { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .label b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
