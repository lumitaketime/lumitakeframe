<script>
  import { composing, submitEnter } from "../lib/ime.js";
  import Loading from "../components/Loading.svelte";
  import BackButton from "../components/BackButton.svelte";
  /**
   * 人物頁（參考 Google 相簿）：上方直接輸入名字按「完成」，下方是分類與依日期分組的照片。
   * 輸入的名字和現有人物相同時，詢問是否為同一個人並合併。
   */
  import DateGroups from "../components/DateGroups.svelte";
  import Icon from "../components/Icon.svelte";
  import FaceCoverPicker from "../components/FaceCoverPicker.svelte";
  import { api } from "../lib/api.js";
  import { navigate, link } from "../lib/router.svelte.js";
  import { app, showDialog, toast, refresh } from "../lib/state.svelte.js";
  import { confirm } from "../lib/actions.js";
  import { undoable } from "../lib/undo.svelte.js";
  import { t, quote, formatNumber as count } from "../i18n/index.svelte.js";
  import { mdiArrowLeft, mdiEyeOffOutline, mdiEyeOutline, mdiAccountMultiplePlusOutline, mdiPlus, mdiCheck } from "../lib/icons.js";

  let { id } = $props();
  let person = $state(null);
  let error = $state("");
  let groups = $state([]);
  let draft = $state("");
  let saving = $state(false);
  let input = $state();
  let picking = $state(false);

  async function saveCover(faceId) {
    await api(`/api/people/${id}`, { body: { cover_face_id: faceId } });
    toast(t("person.coverChanged"));
    refresh();
  }

  $effect(() => {
    app.context = { person: id };
  });
  $effect(() => {
    app.refreshKey;
    api("/api/people/groups").then((g) => (groups = g)).catch(() => {});
    api(`/api/people/${id}`)
      .then((p) => {
        const first = !person || person.id !== p.id;
        person = p;
        if (first || document.activeElement !== input) draft = p.name || "";
      })
      .catch((e) => (error = e.message));
  });

  const changed = $derived(!!person && draft.trim() !== (person.name || ""));

  async function save() {
    const name = draft.trim();
    if (!changed || saving) return;
    saving = true;
    try {
      if (name) {
        const all = await api("/api/people", { params: { all: 1 } });
        const same = all.find((p) => p.id !== person.id && (p.name || "").trim().toLowerCase() === name.toLowerCase());
        if (same) {
          const ok = await confirm(t("person.sameTitle", { name: quote(same.name) }), t("person.sameMessage"), { ok: t("person.sameOk"), cancel: t("person.sameNo") });
          if (ok) {
            const res = await api("/api/people/merge", { body: { target: same.id, sources: [person.id] } });
            const back = person.id;
            undoable(t("person.merged", { name: quote(same.name) }), async () => {
              await api("/api/people/unmerge", { body: { undo: res.undo } });
              navigate(`/people/${back}`, { replace: true });
            });
            refresh();
            navigate(`/people/${same.id}`, { replace: true });
            return;
          }
        }
      }
      await api(`/api/people/${id}`, { body: { name } });
      toast(name ? t("person.named", { name: quote(name) }) : t("person.nameCleared"));
      refresh();
      input?.blur();
    } catch (e) {
      toast(e.message, "error");
    } finally {
      saving = false;
    }
  }

  function onkey(e) {
    if (submitEnter(e)) save();
    if (e.key === "Escape") {
      draft = person?.name || "";
      input?.blur();
    }
  }

  async function toggleGroup(name) {
    const next = person.groups.includes(name) ? person.groups.filter((g) => g !== name) : [...person.groups, name];
    await api(`/api/people/${id}`, { body: { groups: next } });
    person.groups = next;
    refresh();
  }

  async function newGroup() {
    const name = await showDialog("prompt", { title: t("ppl.newGroup"), placeholder: t("person.groupPlaceholder"), ok: t("ppl.add"), value: "" });
    if (name?.trim()) await toggleGroup(name.trim());
  }

  async function toggleHidden() {
    await api(`/api/people/${id}`, { body: { hidden: !person.hidden } });
    toast(person.hidden ? t("person.unhidden") : t("person.hiddenToast"));
    refresh();
  }

  async function merge() {
    const target = await showDialog("person", { exclude: id, title: t("person.mergeTitle") });
    if (!target) return;
    const res = await api("/api/people/merge", { body: { target: target.id, sources: [id] } });
    const back = id;
    undoable(t("person.merged", { name: quote(target.name || t("person.another")) }), async () => {
      await api("/api/people/unmerge", { body: { undo: res.undo } });
      navigate(`/people/${back}`, { replace: true });
    });
    navigate(`/people/${target.id}`, { replace: true });
  }

  const allGroups = $derived(person ? [...new Set([...groups.map((g) => g.name), ...person.groups])] : []);
</script>

<div class="page">
  {#if error}
    <div class="empty"><h2>{error}</h2><a href="/people" use:link>{t("person.back")}</a></div>
  {:else if person}
    <div class="name-row">
      <BackButton to="/people" label={t("person.back")} />
      <button class="avatar-btn" onclick={() => (picking = true)} title={t("person.changeCover")} aria-label={t("person.changeCover")}>
        <img class="avatar" src={`/api/faces/${person.cover_face_id}/thumb`} alt="" />
      </button>
      <input
        class="name-input"
        bind:this={input}
        bind:value={draft}
        onkeydown={onkey}
        placeholder={t("person.namePlaceholder")}
        aria-label={t("person.name")}
        maxlength="60"
      />
      {#if changed}
        <button class="done" onclick={save} disabled={saving}>{saving ? t("person.saving") : t("common.done")}</button>
      {/if}
      <span class="spacer"></span>
      <button class="icon-btn" onclick={merge} title={t("person.merge")} aria-label={t("person.merge")}><Icon path={mdiAccountMultiplePlusOutline} /></button>
      <button class="icon-btn" onclick={toggleHidden} title={person.hidden ? t("person.unhide") : t("person.hide")} aria-label={person.hidden ? t("person.unhide") : t("person.hide")}>
        <Icon path={person.hidden ? mdiEyeOutline : mdiEyeOffOutline} />
      </button>
    </div>

    <div class="pills" role="group" aria-label={t("person.groups")}>
      {#each allGroups as g (g)}
        <button class="pill" class:on={person.groups.includes(g)} onclick={() => toggleGroup(g)} aria-pressed={person.groups.includes(g)}>
          {#if person.groups.includes(g)}<Icon path={mdiCheck} size={16} />{/if}{g}
        </button>
      {/each}
      <button class="pill add" onclick={newGroup}><Icon path={mdiPlus} size={16} />{t("person.group")}</button>
      <span class="muted small cnt">{t("person.photos", { n: count(person.count) })}</span>
    </div>

    {#key id}<DateGroups assets={person.assets} storeKey={`person:${id}`} defaultGroup="day" />{/key}
    <p class="muted tiny tip">{t("person.tip")}</p>
  {:else}
    <Loading kind="grid" />
  {/if}
</div>

{#if picking && person}
  <FaceCoverPicker kind="person" {id} name={person.name} current={person.cover_face_id} onsave={saveCover} onclose={() => (picking = false)} />
{/if}

<style>
  .name-row { display: flex; align-items: center; gap: 10px; margin: 8px 0 10px; flex-wrap: wrap; }
  .avatar-btn { border: 0; padding: 0; background: none; border-radius: 50%; cursor: pointer; flex-shrink: 0; display: flex;
    transition: transform var(--spring-expressive-fast-spatial-duration) var(--spring-expressive-fast-spatial); }
  .avatar-btn:hover { transform: scale(1.08); }
  .avatar-btn:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  .avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; background: var(--surface-container); flex-shrink: 0; }
  .name-input {
    font-size: var(--text-title-1); font-weight: 500; color: var(--on-surface); background: none; border: 0; border-bottom: 2px solid var(--outline-variant);
    padding: 6px 2px; min-width: 0; width: min(320px, 60vw); outline: none;
  }
  .name-input::placeholder { color: var(--on-surface-variant); font-weight: 400; }
  .name-input:focus { border-bottom-color: var(--primary); }
  .done { border: 0; background: none; color: var(--primary); font-weight: 500; font-size: var(--text-body); cursor: pointer; padding: 6px 10px; border-radius: var(--corner-small); }
  .done:hover { background: var(--secondary-container); }
  .spacer { flex: 1; }
  .pills { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 8px 50px; }
  .pill {
    display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--outline-variant); background: none; color: var(--on-surface);
    border-radius: var(--corner-full); padding: 5px 14px; font-size: var(--text-body); cursor: pointer;
  }
  .pill.on { background: var(--secondary-container); color: var(--primary); border-color: transparent; font-weight: 500; }
  .pill.add { color: var(--on-surface-variant); }
  .cnt { margin-left: 4px; }
  .tip { margin-top: 18px; }
  @media (max-width: 760px) { .pills { margin-left: 0; } }
</style>
