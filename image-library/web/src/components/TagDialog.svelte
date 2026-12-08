<script>
  import { composing, submitEnter } from "../lib/ime.js";
  import { slider } from "../lib/slider.js";
  /**
   * 批次加上（或移除）我的標籤，例如 #嘉義車站。
   * 標籤和 AI 關鍵字一起被搜尋，也會出現在關鍵字雲；只存在圖庫裡，不會改動檔案。
   */
  import Modal from "./Modal.svelte";
  import Icon from "./Icon.svelte";
  import { api } from "../lib/api.js";
  import { refresh, toast } from "../lib/state.svelte.js";
  import { mdiClose, mdiPound } from "../lib/icons.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";

  let { ids = [], onclose } = $props();

  let mode = $state("add");
  let tags = $state([]);
  let text = $state("");
  let known = $state([]);
  let sending = $state(false);
  let input = $state();

  $effect(() => {
    api("/api/keywords", { params: { source: "mine", limit: 400 } }).then((r) => (known = r.keywords)).catch(() => {});
    setTimeout(() => input?.focus(), 250);
  });

  const query = $derived(text.trim().replace(/^#/, "").toLowerCase());
  const suggestions = $derived(
    known.filter((k) => !tags.some((t) => t.toLowerCase() === k.tag.toLowerCase()) && (!query || k.tag.toLowerCase().includes(query))).slice(0, 12),
  );

  function add(raw) {
    for (const part of String(raw).split(/[,，、\n]/)) { // i18n-ok：本人輸入時用的中文逗號
      const t = part.trim().replace(/^#+/, "").trim();
      if (t && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags = [...tags, t];
    }
    text = "";
  }

  function onkey(e) {
    if ((e.key === "Enter" || e.key === "," || e.key === "，") && !composing(e)) { // i18n-ok：中文逗號也能分隔
      e.preventDefault();
      if (text.trim()) add(text);
      else if (e.key === "Enter" && tags.length) submit();
    } else if (e.key === "Backspace" && !text && tags.length) {
      tags = tags.slice(0, -1);
    }
  }

  async function submit() {
    if (text.trim()) add(text);
    if (!tags.length) return;
    sending = true;
    try {
      const r = await api("/api/assets/bulk", { body: { ids, action: mode === "add" ? "add_tags" : "remove_tags", tags } });
      const label = tags.map((x) => `#${x}`).join(" ");
      if (r.errors?.length) toast(t("tagd.partial", { n: formatNumber(r.done), bad: formatNumber(r.errors.length), error: r.errors[0] }), "error");
      else toast(mode === "add" ? t("tagd.added", { n: formatNumber(r.done), tags: label }) : t("tagd.removed", { n: formatNumber(r.done), tags: label }), "info", 6000,
        mode === "add" ? { label: t("tagd.undo"), run: () => undo(label) } : null);
      refresh();
      onclose?.(true);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      sending = false;
    }
  }

  async function undo(label) {
    await api("/api/assets/bulk", { body: { ids, action: "remove_tags", tags } });
    toast(t("tagd.undone", { tags: label }));
    refresh();
  }
</script>

<Modal title={t(mode === "add" ? "tagd.addTitle" : "tagd.removeTitle", { n: formatNumber(ids.length) })} onclose={() => onclose?.(false)}>
  <div class="form">
    <div class="seg" role="tablist" use:slider>
      <button class:on={mode === "add"} onclick={() => (mode = "add")}>{t("tagd.add")}</button>
      <button class:on={mode === "remove"} onclick={() => (mode = "remove")}>{t("tagd.remove")}</button>
    </div>
    <label class="field">
      <Icon path={mdiPound} size={20} />
      {#each tags as tag (tag)}
        <span class="tag">{tag}<button onclick={() => (tags = tags.filter((x) => x !== tag))} aria-label={t("tagd.removeOne", { tag })}><Icon path={mdiClose} size={14} /></button></span>
      {/each}
      <input bind:this={input} bind:value={text} onkeydown={onkey} placeholder={tags.length ? "" : t("tagd.placeholder")} aria-label={t("tagd.tags")} />
    </label>
    {#if suggestions.length}
      <div class="sugg">
        <span class="hint">{query ? t("tagd.matching") : t("tagd.common")}</span>
        <div class="chips">
          {#each suggestions as k (k.tag)}<button class="chip" onclick={() => add(k.tag)}>#{k.tag}<span class="n">{k.count}</span></button>{/each}
        </div>
      </div>
    {/if}
    <p class="hint">{t("tagd.hint")}</p>
  </div>
  {#snippet actions()}
    <button class="btn ghost" onclick={() => onclose?.(false)}>{t("common.cancel")}</button>
    <button class="btn" class:danger={mode === "remove"} onclick={submit} disabled={sending || (!tags.length && !text.trim())}>
      {#if sending}<span class="spinner"></span>{/if}{mode === "add" ? t("tagd.addButton") : t("tagd.removeButton")}
    </button>
  {/snippet}
</Modal>

<style>
  .form { display: flex; flex-direction: column; gap: 14px; color: var(--on-surface); }
  .seg { display: inline-flex; align-self: flex-start; border: 1px solid var(--outline); border-radius: var(--corner-full); overflow: hidden; }
  .seg button { border: 0; background: none; color: var(--on-surface); padding: 0 18px; height: 36px; font-weight: 500; cursor: pointer; }
  .seg button + button { border-left: 1px solid var(--outline); }
  .seg button.on { background: var(--secondary-container); color: var(--on-secondary-container); }
  .field {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: 56px; padding: 8px 12px; cursor: text;
    border: 1px solid var(--outline); border-radius: var(--corner-extra-small); color: var(--on-surface-variant);
  }
  .field:focus-within { border-color: var(--primary); box-shadow: inset 0 0 0 1px var(--primary); }
  .field input { flex: 1; min-width: 160px; border: 0; outline: none; background: none; font-size: var(--text-title-3); color: var(--on-surface); }
  .tag {
    display: inline-flex; align-items: center; gap: 2px; height: 32px; padding: 0 4px 0 12px; border-radius: var(--corner-small);
    background: var(--secondary-container); color: var(--on-secondary-container); font-weight: 500;
    animation: m3-pop var(--spring-expressive-fast-spatial-duration) var(--spring-expressive-fast-spatial);
  }
  .tag button { border: 0; background: none; color: inherit; display: flex; padding: 4px; border-radius: 50%; cursor: pointer; }
  .tag button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
  .sugg { display: flex; flex-direction: column; gap: 6px; }
  .n { font-size: var(--text-sub); color: var(--on-surface-variant); }
  .hint { font-size: var(--text-callout); line-height: 16px; color: var(--on-surface-variant); margin: 0; }
  .spinner { width: 14px; height: 14px; }
</style>
