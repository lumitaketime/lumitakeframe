<script>
  import Loading from "../components/Loading.svelte";
  import Icon from "../components/Icon.svelte";
  import { api } from "../lib/api.js";
  import { app, refresh, showDialog, toast } from "../lib/state.svelte.js";
  import { link, navigate } from "../lib/router.svelte.js";
  import { mdiCheckCircle, mdiCheckboxBlankCircleOutline, mdiClose } from "../lib/icons.js";
  import { t, quote, joinList, formatNumber } from "../i18n/index.svelte.js";

  let people = $state(null);
  let groups = $state([]);
  let showHidden = $state(false);
  let filter = $state("");
  let selecting = $state(false);
  let picked = $state(new Set());

  $effect(() => {
    app.refreshKey;
    api("/api/people", { params: { all: showHidden ? 1 : 0 } }).then((p) => (people = p));
    api("/api/people/groups").then((g) => (groups = g));
  });

  const shown = $derived((people || []).filter((p) => !filter || p.groups.includes(filter)));
  const named = $derived(shown.filter((p) => p.name));
  const unnamed = $derived(shown.filter((p) => !p.name));

  function click(p, e) {
    if (e.metaKey || e.ctrlKey) return; // 新分頁開啟
    e.preventDefault();
    if (!selecting) return navigate(`/people/${p.id}`);
    const next = new Set(picked);
    next.has(p.id) ? next.delete(p.id) : next.add(p.id);
    picked = next;
  }

  async function assign(group, remove = false) {
    if (!group) {
      group = await showDialog("prompt", { title: t("ppl.newGroup"), placeholder: t("ppl.groupPlaceholder"), ok: t("ppl.add"), value: "" });
      if (!group?.trim()) return;
      group = group.trim();
    }
    await api("/api/people/groups", { body: { ids: [...picked], [remove ? "remove" : "add"]: [group] } });
    toast(remove ? t("ppl.removed", { n: picked.size, group: quote(group) }) : t("ppl.added", { n: picked.size, group: quote(group) }));
    picked = new Set();
    selecting = false;
    refresh();
  }
</script>

<div class="page">
  <div class="page-head">
    <h1>{t("photos.people")}</h1>
    {#if selecting}
      <span class="muted small">{t("ppl.picked", { n: picked.size })}</span>
      <button class="icon-btn" onclick={() => { selecting = false; picked = new Set(); }} aria-label={t("common.cancel")}><Icon path={mdiClose} /></button>
    {:else}
      <button class="btn small ghost" onclick={() => (selecting = true)}>{t("ppl.select")}</button>
    {/if}
    <label class="small muted"><input type="checkbox" bind:checked={showHidden} /> {t("ppl.showHidden")}</label>
  </div>

  {#if selecting && picked.size}
    <div class="assign">
      <span class="small">{t("ppl.addTo")}</span>
      {#each groups as g (g.name)}<button class="chip" onclick={() => assign(g.name)}>+ {g.name}</button>{/each}
      <button class="chip" onclick={() => assign(null)}>{t("ppl.newGroupMenu")}</button>
      {#if filter}<button class="chip" onclick={() => assign(filter, true)}>{t("ppl.removeFrom", { group: quote(filter) })}</button>{/if}
    </div>
  {/if}

  {#if groups.some((g) => g.count)}
    <div class="chips groups">
      <button class="chip" class:on={!filter} onclick={() => (filter = "")}>{t("ppl.all")}</button>
      {#each groups.filter((g) => g.count) as g (g.name)}
        <button class="chip" class:on={filter === g.name} onclick={() => (filter = filter === g.name ? "" : g.name)}>{g.name}<span class="muted">{g.count}</span></button>
      {/each}
      {#if filter}<button class="chip" onclick={() => navigate(`/search?q=${encodeURIComponent(`group:${filter}`)}`)}>{t("ppl.seeAll", { group: quote(filter) })}</button>{/if}
    </div>
  {/if}

  {#if !people}<Loading kind="cards" round count={12} />{/if}
  {#if people && !people.length}
    <div class="empty">
      <h2>{t("ppl.empty")}</h2>
      <p>{t("ppl.emptyHint")} <a href="/settings/photos/recog" use:link>{t("ppl.emptyLink")}</a></p>
    </div>
  {/if}
  {#each [[t("ppl.named"), named], [t("ppl.unnamed", { n: formatNumber(unnamed.length) }), unnamed]] as [title, list] (title)}
    {#if list.length}
      <h2 class="section-title">{title}</h2>
      <div class="people">
        {#each list as p (p.id)}
          <a class="person" class:hidden-person={p.hidden} class:picked={picked.has(p.id)} href={`/people/${p.id}`} onclick={(e) => click(p, e)}>
            <span class="face">
              <img src={`/api/faces/${p.cover_face_id}/thumb`} alt="" loading="lazy" />
              {#if selecting}<span class="check"><Icon path={picked.has(p.id) ? mdiCheckCircle : mdiCheckboxBlankCircleOutline} size={24} /></span>{/if}
            </span>
            <b class:muted={!p.name}>{p.name || t("ppl.addName")}</b>
            <span>{t("ppl.count", { n: formatNumber(p.count) })}</span>
            {#if p.groups.length}<span class="tags">{joinList(p.groups)}</span>{/if}
          </a>
        {/each}
      </div>
    {/if}
  {/each}
</div>

<style>
  .groups { margin-bottom: 8px; }
  .groups .chip span { margin-left: 4px; font-size: var(--text-callout); }
  .assign { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; background: var(--secondary-container); border-radius: var(--corner-medium); padding: 10px 12px; margin-bottom: 12px; position: sticky; top: 0; z-index: 3; }
  .people { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 22px 14px; }
  .person { display: flex; flex-direction: column; align-items: center; text-decoration: none; color: var(--on-surface); gap: 2px; min-width: 0; }
  .face { position: relative; width: 100%; max-width: 132px; }
  .face img { width: 100%; aspect-ratio: 1; border-radius: 50%; object-fit: cover; background: var(--surface-container); transition: transform var(--dur-quick); display: block; }
  .person:hover img { transform: scale(1.04); }
  .person.picked img { outline: 4px solid var(--primary); outline-offset: 2px; }
  .check { position: absolute; top: 0; left: 0; color: var(--primary); background: var(--surface); border-radius: 50%; }
  .person b { margin-top: 8px; font-weight: 500; font-size: var(--text-body); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .person span { font-size: var(--text-callout); color: var(--on-surface-variant); }
  .tags { color: var(--primary) !important; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hidden-person { opacity: .45; }
  label { display: flex; align-items: center; gap: 6px; }
  @media (max-width: 760px) { .people { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); } }
</style>
