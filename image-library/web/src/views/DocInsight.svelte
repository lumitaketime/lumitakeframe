<script>
  /**
   * 資訊欄裡的文件資訊：AI 讀懂的內容（晚上自動讀：摘要、種類、主題、人／單位／地點、學年度；可以修改，本人的優先）、
   * 關鍵字、AI 摘要（還沒讀懂的文件可以按了才寫）、別顆硬碟上的副本（完整比對過的）。
   * 摘要預設用這台電腦上的模型；雲端服務要本人允許傳文件內容才送。
   */
  import { Button, Icon, PopUpButton, TextField } from "../ui/index.js";
  import { api } from "../lib/api.js";
  import { t, i18n } from "../i18n/index.svelte.js";
  import { toast } from "../lib/state.svelte.js";
  import { link } from "../lib/router.svelte.js";

  let { fileId } = $props();
  let info = $state(null);
  let busy = $state(false);
  $effect(() => {
    const id = fileId;
    info = null;
    api(`/api/files/${id}/insight`, { quiet: true }).then((d) => { if (id === fileId) info = d; }).catch(() => {});
  });
  // 本人修正 AI 讀到的摘要與種類（另外存，AI 重讀不會蓋掉）
  let editing = $state(false);
  let draft = $state({ summary: "", doc_type: "" });
  function edit() {
    const u = info.understanding;
    draft = { summary: u?.summary || "", doc_type: u?.doc_type || "" };
    editing = true;
  }
  async function saveEdit(reset = false) {
    try {
      const u = await api(`/api/files/${fileId}/understanding`, { body: reset ? { summary: "", doc_type: "" } : draft });
      info = { ...info, understanding: u && Object.keys(u).length ? u : null };
      editing = false;
      toast(reset ? t("und.resetDone") : t("und.saved"));
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const people = $derived(info?.understanding ? [...(info.understanding.people || []), ...(info.understanding.orgs || []), ...(info.understanding.places || [])] : []);
  async function summarize() {
    busy = true;
    try {
      const d = await api(`/api/files/${fileId}/summary`, { body: { lang: i18n.locale } });
      info = { ...info, summary: d.summary };
    } catch (e) {
      toast(e.message, "error");
    } finally {
      busy = false;
    }
  }
</script>

{#if info && (info.has_text || info.copies.length)}
  <section class="doc">
    {#if info.understanding}
      {@const u = info.understanding}
      <h3 class="mac-subheadline understood">{t("und.title")}
        {#if !editing}<button type="button" class="link mac-caption-1" onclick={edit}>{t("und.edit")}</button>{/if}</h3>
      {#if editing}
        <TextField label={t("und.summary")} bind:value={draft.summary} />
        <div class="row"><span class="mac-callout sub">{t("und.type")}</span>
          <PopUpButton value={draft.doc_type} onchange={(v) => (draft.doc_type = v)} menuWidth={160}
            options={(info.doc_types || []).map((d) => ({ value: d, label: d }))} /></div>
        <div class="row">
          <Button size="small" variant="borderedProminent" onclick={() => saveEdit(false)}>{t("und.save")}</Button>
          <Button size="small" variant="bordered" onclick={() => (editing = false)}>{t("common.cancel")}</Button>
          {#if u.edited}<Button size="small" variant="borderless" onclick={() => saveEdit(true)}>{t("und.reset")}</Button>{/if}
        </div>
      {:else}
        <p class="mac-callout summary">{#if u.doc_type}<a class="tag mac-caption-1" href={`/find?dtype=${encodeURIComponent(u.doc_type)}&kind=document`} use:link>{u.doc_type}</a>{/if}{u.summary}</p>
        {#if u.school_year}<p class="mac-caption-1 sub">{t("und.year", { y: u.school_year })}</p>{/if}
        {#if (u.topics || []).length || people.length}
          <ul class="chips mac-caption-1">
            {#each [...(u.topics || []), ...people] as k (k)}<li><a href={`/find?q=${encodeURIComponent(k)}`} use:link>{k}</a></li>{/each}
          </ul>
        {/if}
        <p class="mac-caption-1 sub">{u.edited ? t("und.edited") : t("und.by", { model: u.model || "" })}</p>
      {/if}
    {/if}
    {#if info.has_text}
      {#if !info.understanding}<h3 class="mac-subheadline">{t("ins.summary")}</h3>{/if}
      {#if info.understanding}
        <!-- 已經讀懂：不必再另外寫摘要 -->
      {:else if info.summary}
        <p class="mac-callout summary">{info.summary}</p>
      {:else}
        <Button size="small" variant="bordered" icon="sparkles" loading={busy} onclick={summarize}>{t("ins.summarize")}</Button>
        <p class="mac-caption-1 sub">{t("ins.summaryHint")}</p>
      {/if}
      {#if info.keywords.length}
        <h3 class="mac-subheadline">{t("ins.keywords")}</h3>
        <ul class="chips mac-caption-1">
          {#each info.keywords as k (k)}<li><a href={`/find?q=${encodeURIComponent(k)}`} use:link>{k}</a></li>{/each}
        </ul>
      {/if}
    {/if}
    <h3 class="mac-subheadline">{t("ins.copies")}</h3>
    {#if info.copies.length}
      <ul class="copies mac-callout">
        {#each info.copies as c, i (i)}<li><Icon name="external-drive" size={12} /><span class="path" title={c.path}>{t("common.ofTotal", { a: c.drive, b: c.path })}</span></li>{/each}
      </ul>
    {:else}
      <p class="mac-caption-1 sub">{info.hashed ? t("ins.noCopies") : t("ins.notCompared")}</p>
    {/if}
  </section>
{/if}

<style>
  .doc { margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--separator); display: flex; flex-direction: column; gap: var(--space-2); }
  h3 { margin: var(--space-2) 0 0; color: var(--label-secondary); font-weight: 600; }
  p { margin: 0; }
  .summary { color: var(--label-primary); line-height: 1.5; }
  .sub { color: var(--label-secondary); }
  .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-1); }
  .chips a { display: inline-block; padding: 1px var(--space-2); border-radius: var(--radius-capsule); background: var(--fill-tertiary); color: var(--label-primary); text-decoration: none; }
  .chips a:hover { background: var(--fill-secondary); }
  .understood { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
  .link { border: 0; padding: 0; background: none; color: var(--accent); cursor: pointer; font-weight: 400; }
  .link:hover { text-decoration: underline; }
  .row { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  .tag { display: inline-block; margin-right: var(--space-1); padding: 0 var(--space-2); border-radius: var(--radius-capsule);
    background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); text-decoration: none; font-weight: 600; }
  .copies { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
  .copies li { display: flex; align-items: center; gap: var(--space-1); min-width: 0; }
  .copies li > :global(svg) { flex: none; color: var(--label-secondary); }
  .path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
</style>
