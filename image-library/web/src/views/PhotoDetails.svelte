<script>
  /**
   * 照片和影片的資訊：資訊欄（選到一張照片時）和看照片的畫面共用這一份。
   * 由上到下：預覽、檔名與拍攝時間、我的最愛與顏色標籤（和檔案共用同一個標籤）、AI 看到的內容、關鍵字、說明、
   * 人物（開了人臉辨識才有）、拍攝資料、檔案在哪裡。星等與挑片是攝影師工具，設定裡打開才出現。
   * 所有標記都只存在目錄資料庫，不會改動硬碟上的檔案；AI 的描述是建議，本人的關鍵字和說明永遠優先。
   */
  import { Button, Icon, ProgressIndicator } from "../ui/index.js";
  import { api, thumbUrl } from "../lib/api.js";
  import { app, viewer, toast, showDialog, refresh } from "../lib/state.svelte.js";
  import { analyzeAssets, copyText, reveal, setFavorite } from "../lib/actions.js";
  import { navigate } from "../lib/router.svelte.js";
  import { findHref } from "../data/find.svelte.js";
  import { composing } from "../lib/ime.js";
  import { dateTime, duration, shutter } from "../lib/format.js";
  import { t, formatBytes, formatNumber } from "../i18n/index.svelte.js";

  // id：只給照片編號時自己讀資料（資訊欄）；detail：看照片的畫面已經讀好了就直接用
  let { id = null, detail = $bindable(null), preview = false, onchange, onclose, onopen, extra } = $props();

  const LABELS = ["red", "yellow", "green", "blue", "purple"];
  const pro = $derived(!!app.server?.ui?.pro_tools);
  const faceOn = $derived(!!app.server?.ui?.face_enabled);

  let error = $state("");
  $effect(() => {
    if (id == null || detail?.id === id) return;
    const want = id;
    error = "";
    api(`/api/assets/${want}`, { quiet: true })
      .then((d) => { if (id === want) detail = d; })
      .catch((e) => { if (id === want) error = e.message; });
  });
  function changed(d) {
    detail = d;
    onchange?.(d);
  }

  // ---- 每換一張照片就重設輸入中的東西 ----
  let note = $state("");
  let noteState = $state(""); // "" | "saving" | "saved"
  let newTag = $state("");
  let translated = $state(null);
  let translating = $state(false);
  let lastId = null;
  $effect(() => {
    if (detail?.id === lastId) return;
    lastId = detail?.id;
    note = detail?.note || "";
    noteState = "";
    newTag = "";
    translated = null;
  });

  // ---- 我的最愛、顏色標籤、星等 ----
  async function toggleFav() {
    const on = !detail.favorite;
    try {
      await setFavorite([detail.id], on);
      changed({ ...detail, favorite: on ? 1 : 0 });
      const cur = viewer.list[viewer.index];
      if (viewer.open && cur?.id === detail.id) cur.fav = on;
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function marks(fields) {
    try {
      changed(await api(`/api/assets/${detail.id}/marks`, { body: fields }));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const setLabel = (key) => marks({ label: detail.label === key ? "" : key });
  const setRating = (n) => marks({ rating: detail.rating === n ? 0 : n });

  // ---- 關鍵字：AI 看到的（建議）和本人加的分開；本人加的可以刪 ----
  const mine = $derived([...new Set([...(detail?.keywords || []), ...(detail?.user_tags || [])])]);
  const aiTags = $derived((translated?.tags || detail?.tags || []).filter((k) => !mine.includes(k)));
  async function setKeywords(list) {
    try {
      await api(`/api/assets/${detail.id}/marks`, { body: { keywords: list } });
      changed(await api(`/api/assets/${detail.id}`));
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  function addTag() {
    const k = newTag.trim().replace(/^#+/, "").trim();
    newTag = "";
    if (!k || mine.some((x) => x.toLowerCase() === k.toLowerCase())) return;
    setKeywords([...mine, k]);
  }
  function tagKey(e) {
    if (e.key === "Enter" && !composing(e)) {
      e.preventDefault();
      addTag();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      newTag = "";
      e.currentTarget.blur();
    }
  }
  function searchFor(word) {
    viewer.open = false;
    navigate(findHref({ q: /\s/.test(word) ? `"${word}"` : word, kind: "photo" }));
  }

  // ---- 說明：直接輸入，離開欄位時自動儲存 ----
  async function saveNote() {
    if (!detail || note === (detail.note || "")) return;
    noteState = "saving";
    try {
      changed(await api(`/api/assets/${detail.id}`, { body: { note: note.trim() } }));
      noteState = "saved";
      setTimeout(() => (noteState = noteState === "saved" ? "" : noteState), 1800);
    } catch (e) {
      noteState = "";
      toast(e.message, "error");
    }
  }
  function noteKey(e) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.blur();
    if (e.key === "Escape") {
      note = detail?.note || "";
      e.stopPropagation();
      e.currentTarget.blur();
    }
  }
  function grow(node) {
    const fit = () => {
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight}px`;
    };
    fit();
    node.addEventListener("input", fit);
    return { update: fit, destroy: () => node.removeEventListener("input", fit) };
  }

  // ---- AI 描述：不是介面語言時可以翻譯（在這台電腦上翻） ----
  const zh = $derived(/^zh/.test(app.server?.models?.language || ""));
  const needsTranslate = $derived(zh && detail?.description && !/[一-鿿]/.test(detail.description)); // i18n-ok：判斷描述是不是中文
  async function translate() {
    translating = true;
    try {
      translated = await api(`/api/assets/${detail.id}/translate`, { body: {} });
    } catch (e) {
      toast(e.message, "error");
    } finally {
      translating = false;
    }
  }

  // ---- 人物（人臉辨識打開才有） ----
  async function fixFace(face) {
    const choice = await showDialog("person", { title: face.name ? t("pd.notThisPerson", { name: face.name }) : t("pd.whoIsThis"), allowNew: true });
    if (!choice) return;
    await api(`/api/faces/${face.id}`, { body: choice.id ? { person_id: choice.id } : { name: choice.name } });
    changed(await api(`/api/assets/${detail.id}`));
    refresh();
  }
  function openFace(f) {
    if (!f.person_id) return fixFace(f);
    viewer.open = false;
    navigate(`/people/${f.person_id}`);
  }

  // ---- 拍攝資料 ----
  const exposure = $derived([
    detail?.aperture ? `ƒ/${Number(detail.aperture.toFixed(1))}` : "",
    detail?.exposure_time ? shutter(detail.exposure_time) : "",
    detail?.focal_length ? `${Math.round(detail.focal_length)} mm` : "",
    detail?.iso ? `ISO ${detail.iso}` : "",
  ].filter(Boolean).join("  "));
  const rows = $derived(detail ? [
    [t("pd.taken"), detail.taken_at ? dateTime(detail.taken_at, detail.tz_offset) : ""],
    [t("pd.fileDate"), !detail.taken_at && detail.sort_at ? dateTime(detail.sort_at) : ""],
    [t("pd.camera"), detail.camera || ""],
    [t("pd.lens"), detail.lens || ""],
    [t("pd.exposure"), exposure],
    [t("pd.dimensions"), detail.width ? `${formatNumber(detail.width)} × ${formatNumber(detail.height)}${detail.width * detail.height >= 1e6 ? ` · ${(detail.width * detail.height / 1e6).toFixed(1)} MP` : ""}` : ""],
    [t("pd.length"), detail.duration ? duration(detail.duration) : ""],
    [t("pd.size"), formatBytes(detail.size)],
    [t("pd.place"), [detail.place, detail.country_name].filter(Boolean).join(", ")],
  ].filter((r) => r[1]) : []);
  const subtitle = $derived(detail ? [t(detail.media_type === "video" ? "pd.video" : detail.is_raw ? "pd.raw" : "pd.photo"),
    (detail.taken_at || detail.sort_at) ? dateTime(detail.taken_at || detail.sort_at) : ""].filter(Boolean).join(" · ") : "");
  function goFolder() {
    viewer.open = false;
    navigate(`/folders/${detail.root_id}${detail.folder ? `?path=${encodeURIComponent(detail.folder)}` : ""}`);
  }
</script>

<aside class="pd" aria-label={t("pd.title")}>
  {#if onclose}
    <header class="bar">
      <h2 class="mac-headline">{t("pd.title")}</h2>
      <Button variant="borderless" size="small" icon="xmark" iconOnly aria-label={t("pd.close")} onclick={onclose} />
    </header>
  {/if}
  {#if error}
    <p class="mac-body sub pad">{error}</p>
  {:else if !detail}
    <div class="loading"><ProgressIndicator kind="spinner" size="small" label={t("view.loading")} /></div>
  {:else}
    <div class="pad">
      {#if preview}
        <button class="preview" onclick={() => onopen?.()} aria-label={t("pd.openViewer")} disabled={!onopen}>
          <img src={thumbUrl(detail)} alt={detail.description || detail.filename} draggable="false" />
          {#if detail.media_type === "video"}<span class="play"><Icon name="play" size={14} /></span>{/if}
        </button>
      {/if}
      <h2 class="mac-headline name">{detail.filename}</h2>
      <p class="mac-callout sub">{subtitle}</p>

      <!-- 我的最愛與顏色標籤：一般人最常用的兩個標記 -->
      <div class="marks">
        <Button size="small" variant="bordered" icon={detail.favorite ? "heart-fill" : "heart"} class={detail.favorite ? "fav on" : "fav"}
          aria-pressed={!!detail.favorite} onclick={toggleFav}>{t(detail.favorite ? "pd.favorited" : "pd.favorite")}</Button>
        <div class="labels" role="radiogroup" aria-label={t("pd.label")}>
          {#each LABELS as key (key)}
            <button class="dot" class:on={detail.label === key} style:--c="var(--label-{key})" role="radio" aria-checked={detail.label === key}
              aria-label={t(`label.${key}`)} title={t(`label.${key}`)} onclick={() => setLabel(key)}></button>
          {/each}
        </div>
      </div>
      {#if pro}
        <div class="stars" role="radiogroup" aria-label={t("pd.rating")}>
          <button class="reject" class:on={detail.rating === -1} aria-label={t("pd.reject")} title={t("pd.reject")}
            onclick={() => marks({ rating: detail.rating === -1 ? 0 : -1 })}><Icon name="reject" size={15} /></button>
          {#each [1, 2, 3, 4, 5] as n (n)}
            <button class="star" class:on={(detail.rating || 0) >= n} aria-label={t("pd.stars", { n })} title={t("pd.stars", { n })}
              onclick={() => setRating(n)}><Icon name={(detail.rating || 0) >= n ? "star-fill" : "star"} size={15} /></button>
          {/each}
        </div>
      {/if}

      <!-- AI 看到的內容（建議，不一定對） -->
      <section>
        <h3 class="mac-subheadline">{t("pd.ai")}</h3>
        {#if translated}
          <p class="mac-body">{translated.description}</p>
          <p class="mac-caption-1 sub">{t("pd.translatedFrom", { text: detail.description })}</p>
        {:else if detail.description}
          <p class="mac-body">{detail.description}</p>
          {#if needsTranslate}
            <Button size="small" variant="borderless" icon="translate" disabled={translating} onclick={translate}>
              {translating ? t("pd.translating") : t("pd.translate")}
            </Button>
          {/if}
        {:else if detail.error && !detail.analyzed_at}
          <p class="mac-callout warn"><Icon name="exclamation-triangle" size={13} />{detail.error}</p>
        {:else}
          <p class="mac-callout sub">{t("pd.notAnalyzed")}</p>
        {/if}
        {#if detail.ocr_text}<p class="mac-callout sub ocr">{t("pd.textInPhoto", { text: detail.ocr_text })}</p>{/if}
        {#if aiTags.length}
          <div class="chips">
            {#each aiTags as k (k)}<button class="kw mac-callout" onclick={() => searchFor(k)} title={t("pd.searchFor", { word: k })}>{k}</button>{/each}
          </div>
        {/if}
      </section>

      <!-- 本人加的關鍵字：和 AI 的關鍵字一起被搜尋，重新分析也不會被蓋掉 -->
      <section>
        <h3 class="mac-subheadline">{t("pd.keywords")}</h3>
        <div class="chips">
          {#each mine as k (k)}
            <span class="kw mine mac-callout">
              <button class="t" onclick={() => searchFor(k)} title={t("pd.searchFor", { word: k })}>{k}</button>
              <button class="x" onclick={() => setKeywords(mine.filter((x) => x !== k))} aria-label={t("pd.removeKeyword", { word: k })}><Icon name="xmark" size={10} weight="semibold" /></button>
            </span>
          {/each}
          <input class="add mac-callout" bind:value={newTag} onkeydown={tagKey} onblur={addTag} placeholder={t("pd.addKeyword")} aria-label={t("pd.addKeyword")} />
        </div>
      </section>

      <section>
        <h3 class="mac-subheadline">{t("pd.note")}</h3>
        <textarea class="note mac-body" use:grow bind:value={note} onblur={saveNote} onkeydown={noteKey} rows="1"
          placeholder={t("pd.notePlaceholder")} aria-label={t("pd.note")} maxlength="2000"></textarea>
        <span class="mac-caption-1 sub" aria-live="polite">{noteState === "saving" ? t("pd.saving") : noteState === "saved" ? t("pd.saved") : ""}</span>
      </section>

      {#if faceOn && detail.faces?.length}
        <section>
          <h3 class="mac-subheadline">{t("pd.people")}</h3>
          <div class="faces">
            {#each detail.faces as f (f.id)}
              <div class="face">
                <button class="face-img" onclick={() => openFace(f)} title={f.name || t("pd.whoIsThis")}>
                  <img src={`/api/faces/${f.id}/thumb`} alt={f.name || ""} />
                </button>
                <button class="face-name mac-caption-1" class:unnamed={!f.name} onclick={() => fixFace(f)} title={t("pd.fixFace")}>
                  {f.name || t("pd.whoIsThis")}
                </button>
              </div>
            {/each}
          </div>
        </section>
      {/if}

      <section>
        <h3 class="mac-subheadline">{t("pd.details")}</h3>
        <dl class="mac-callout">
          {#each rows as [label, value] (label)}<div><dt>{label}</dt><dd>{value}</dd></div>{/each}
        </dl>
        {#if detail.albums?.length}
          <div class="chips albums">
            {#each detail.albums as a (a.id)}
              <button class="kw mac-callout" onclick={() => { viewer.open = false; navigate(`/albums/${a.id}`); }}><Icon name="album" size={12} />{a.name}</button>
            {/each}
          </div>
        {/if}
      </section>

      <section>
        <h3 class="mac-subheadline">{t("pd.where")}</h3>
        <p class="mac-callout path" title={detail.path}>{detail.path}</p>
        {#if !detail.exists}<p class="mac-caption-1 warn"><Icon name="external-drive" size={12} />{t("pd.offline")}</p>{/if}
        <div class="actions">
          <Button size="small" variant="bordered" disabled={!detail.exists} onclick={() => reveal(detail.id)}>
            {app.server?.local ? t("menu.reveal") : t("pd.revealOnMac")}
          </Button>
          <Button size="small" variant="bordered" onclick={goFolder}>{t("pd.goFolder")}</Button>
          <Button size="small" variant="borderless" icon="files" iconOnly aria-label={t("menu.copyPath")} onclick={() => copyText(detail.path)} />
        </div>
      </section>

      {#if extra}<section class="extra">{@render extra()}</section>{/if}

      <footer class="mac-caption-1 sub">
        {#if detail.analyzed_at}<span>{t("pd.analyzedBy", { model: detail.model || "AI", date: detail.analyzed_at.slice(0, 10) })}</span>{/if}
        <Button size="small" variant="borderless" icon="sparkles" onclick={() => analyzeAssets([detail.id])}>
          {detail.analyzed_at ? t("pd.reanalyze") : t("pd.analyze")}
        </Button>
      </footer>
    </div>
  {/if}
</aside>

<style>
  .pd { box-sizing: border-box; width: 100%; height: 100%; overflow-y: auto; background: var(--control-bg); color: var(--label-primary); }
  .bar { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4); background: var(--control-bg); border-bottom: 1px solid var(--separator); }
  .bar h2 { margin: 0; }
  .pad { padding: var(--space-4); display: flex; flex-direction: column; }
  .loading { display: flex; justify-content: center; padding: var(--space-8); }
  .sub { color: var(--label-secondary); }
  h2, h3, p { margin: 0; }
  .preview { position: relative; display: block; width: 100%; padding: 0; margin-bottom: var(--space-3); border: 0; border-radius: var(--radius-md);
    background: var(--fill-quaternary); overflow: hidden; cursor: zoom-in; box-shadow: 0 0 0 1px var(--separator); }
  .preview:disabled { cursor: default; }
  .preview img { display: block; width: 100%; max-height: 240px; object-fit: contain; }
  .preview:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .play { position: absolute; left: var(--space-2); bottom: var(--space-2); display: flex; padding: var(--space-1); border-radius: var(--radius-capsule);
    background: var(--media-scrim); color: var(--media-fg); }
  .name { overflow-wrap: anywhere; }
  .marks { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-top: var(--space-3); flex-wrap: wrap; }
  .marks :global(.lg-btn.fav.on) { color: var(--system-pink); }
  .labels { display: flex; gap: var(--space-2); }
  .dot { width: 18px; height: 18px; padding: 0; border: 0; border-radius: var(--radius-capsule); background: var(--c); cursor: pointer; opacity: .55;
    transition: opacity var(--dur-fast), box-shadow var(--dur-fast); }
  .dot:hover { opacity: .85; }
  .dot.on { opacity: 1; box-shadow: 0 0 0 2px var(--control-bg), 0 0 0 4px var(--c); }
  .dot:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .stars { display: flex; align-items: center; gap: 2px; margin-top: var(--space-2); }
  .stars button { display: flex; padding: var(--space-1); border: 0; border-radius: var(--radius-xs); background: none; color: var(--label-tertiary); cursor: pointer; }
  .stars button:hover { background: var(--fill-tertiary); }
  .stars .star.on { color: var(--system-yellow); }
  .stars .reject { margin-right: var(--space-2); }
  .stars .reject.on { color: var(--system-red); }
  section { margin-top: var(--space-5); display: flex; flex-direction: column; gap: var(--space-2); }
  h3 { color: var(--label-secondary); font-weight: 600; }
  .warn { display: flex; align-items: center; gap: var(--space-1); color: var(--system-orange); }
  .ocr { overflow-wrap: anywhere; }
  .chips { display: flex; flex-wrap: wrap; gap: var(--space-1); align-items: center; }
  .kw { display: inline-flex; align-items: center; gap: var(--space-1); padding: 1px var(--space-2); border: 0; border-radius: var(--radius-capsule);
    background: var(--fill-tertiary); color: var(--label-primary); cursor: pointer; }
  .kw:hover { background: var(--fill-secondary); }
  .kw.mine { padding: 0 2px 0 0; background: var(--fill-quaternary); box-shadow: inset 0 0 0 1px var(--separator); cursor: default; }
  .kw.mine .t { padding: 1px var(--space-1) 1px var(--space-2); border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .kw.mine .x { display: flex; padding: 3px; border: 0; border-radius: var(--radius-capsule); background: none; color: var(--label-secondary); cursor: pointer; }
  .kw.mine .x:hover { background: var(--fill-secondary); color: var(--label-primary); }
  .add { flex: 1; min-width: 96px; padding: 2px var(--space-2); border: 0; border-radius: var(--radius-capsule); background: none; color: var(--label-primary); font: inherit; }
  .add:focus { outline: none; background: var(--fill-quaternary); box-shadow: inset 0 0 0 1px var(--separator); }
  .note { width: 100%; box-sizing: border-box; resize: none; overflow: hidden; padding: var(--space-2); border: 0; border-radius: var(--radius-sm);
    background: var(--fill-quaternary); color: var(--label-primary); font: inherit; }
  .note:focus { outline: none; box-shadow: var(--focus-ring); }
  .faces { display: flex; flex-wrap: wrap; gap: var(--space-3); }
  .face { display: flex; flex-direction: column; align-items: center; gap: 2px; width: 56px; }
  .face-img { width: 48px; height: 48px; padding: 0; border: 0; border-radius: var(--radius-capsule); overflow: hidden; cursor: pointer; background: var(--fill-tertiary); }
  .face-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .face-name { max-width: 100%; padding: 0; border: 0; background: none; color: var(--label-primary); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .face-name.unnamed { color: var(--accent); }
  dl { margin: 0; display: flex; flex-direction: column; gap: var(--space-1); }
  dl div { display: flex; gap: var(--space-3); justify-content: space-between; }
  dt { color: var(--label-secondary); flex: none; }
  dd { margin: 0; text-align: right; overflow-wrap: anywhere; min-width: 0; font-feature-settings: "tnum"; }
  .albums { margin-top: var(--space-1); }
  .path { overflow-wrap: anywhere; color: var(--label-primary); user-select: text; -webkit-user-select: text; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
  .extra { padding-top: var(--space-3); border-top: 1px solid var(--separator); }
  footer { margin-top: var(--space-5); padding-top: var(--space-3); border-top: 1px solid var(--separator); display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); }
</style>
