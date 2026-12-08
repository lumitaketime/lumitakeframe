<script>
  /**
   * 匯出交件：先自動看選了什麼（RAW、JPEG、影片），只顯示用得到的設定。
   * RAW 直接交原檔（連同 .xmp）；JPEG 選一個用途就好，細節收在「更多選項」。
   * 設定會記在這台裝置，下次直接沿用。
   */
  import { slide } from "svelte/transition";
  import { DUR } from "../lib/motion.js";
  import Modal from "./Modal.svelte";
  import Icon from "./Icon.svelte";
  import { api } from "../lib/api.js";
  import { app, refresh, toast } from "../lib/state.svelte.js";
  import { t, formatNumber as count } from "../i18n/index.svelte.js";
  import { mdiFolderOutline, mdiChevronDown, mdiCameraOutline, mdiImageOutline, mdiVideoOutline } from "../lib/icons.js";

  let { ids = [], onclose } = $props();

  // 用途：決定長邊與品質
  // 名稱與說明在語言檔 exp.purpose.<key>
  const PURPOSES = [
    { key: "full", size: 0, quality: 95 },
    { key: "web", size: 2048, quality: 90 },
    { key: "ig", size: 1080, quality: 90 },
    { key: "custom", size: null, quality: null },
  ];
  const NAMES = [["{name}", "name"], ["{date}_{seq}", "dateSeq"], ["{folder}_{seq}", "folderSeq"], ["custom", "custom"]];
  const DEFAULTS = {
    purpose: "web", custom: 3000, quality: 90, rename: "{name}", customRename: "{date}_{seq}",
    wm: false, wmText: "© ", wmPos: "br", wmSize: 3, wmOpacity: 70, stripGps: true, keepExif: true, rawToJpeg: false,
  };
  let o = $state(read());
  let info = $state(null);
  let dest = $state("");
  let defaultDest = $state("");
  let sending = $state(false);
  let more = $state(false);

  function read() {
    try {
      const saved = JSON.parse(localStorage.getItem("exportOpts2") || "{}");
      return { ...DEFAULTS, ...saved };
    } catch {
      return { ...DEFAULTS };
    }
  }

  $effect(() => {
    api("/api/export/defaults").then((d) => (defaultDest = d.dest)).catch(() => {});
    api("/api/export/inspect", { body: { ids } }).then((d) => (info = d)).catch(() => (info = { total: ids.length, raw: 0, photo: ids.length, video: 0 }));
  });

  const raw = $derived(info?.raw || 0);
  const photo = $derived(info?.photo || 0);
  const video = $derived(info?.video || 0);
  // 會輸出成 JPEG 的張數（一般照片＋選擇轉檔的 RAW）
  const jpegCount = $derived(photo + (o.rawToJpeg ? raw : 0));
  const rawCopies = $derived(o.rawToJpeg ? 0 : raw);
  const exportable = $derived(photo + raw);
  const purpose = $derived(PURPOSES.find((p) => p.key === o.purpose) || PURPOSES[1]);
  const longSide = $derived(o.purpose === "custom" ? Number(o.custom) || 0 : purpose.size);
  const quality = $derived(o.purpose === "custom" ? Number(o.quality) : purpose.quality);
  const pattern = $derived(o.rename === "custom" ? o.customRename : o.rename);
  const sample = $derived(
    (pattern || "{name}")
      .replaceAll("{name}", "DSC01234").replaceAll("{date}", "20240625").replaceAll("{time}", "180600")
      .replaceAll("{seq}", String(1).padStart(Math.max(3, String(exportable).length), "0"))
      .replaceAll("{camera}", "ILCE-7M4").replaceAll("{folder}", t("exp.sampleFolder")),
  );

  async function pick() {
    try {
      const { path } = await api("/api/pick-folder", { body: {} });
      if (path) dest = path;
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function start() {
    sending = true;
    try {
      localStorage.setItem("exportOpts2", JSON.stringify(o));
    } catch {
      /* 不影響匯出 */
    }
    try {
      await api("/api/jobs", {
        body: {
          kind: "export", ids,
          options: {
            long_side: longSide, quality, rename: pattern || "{name}",
            strip_gps: o.stripGps, keep_exif: o.keepExif, raw_mode: o.rawToJpeg ? "jpeg" : "original",
            watermark: { enabled: o.wm && jpegCount > 0, text: o.wmText, position: o.wmPos, size: Number(o.wmSize), opacity: Number(o.wmOpacity) },
            dest: dest || undefined,
          },
        },
      });
      toast(t("exp.started", { n: count(exportable) }));
      refresh();
      onclose?.(true);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      sending = false;
    }
  }
</script>

<Modal title={t("exp.title", { n: count(ids.length) })} wide onclose={() => onclose?.(false)}>
  {#if !info}
    <div class="loading"><span class="spinner"></span>{t("exp.checking")}</div>
  {:else}
    <div class="form">
      <!-- 自動判斷的結果 -->
      <ul class="plan">
        {#if raw}
          <li>
            <span class="ic raw"><Icon path={mdiCameraOutline} size={20} /></span>
            <div class="grow">
              <b>{t("exp.raw", { n: count(raw) })}</b>
              <span>{o.rawToJpeg ? t("exp.rawJpeg") : t("exp.rawOriginal")}</span>
            </div>
            <button class="btn text small" onclick={() => (o.rawToJpeg = !o.rawToJpeg)}>{o.rawToJpeg ? t("exp.rawUseOriginal") : t("exp.rawUseJpeg")}</button>
          </li>
        {/if}
        {#if photo}
          <li>
            <span class="ic jpg"><Icon path={mdiImageOutline} size={20} /></span>
            <div class="grow">
              <b>{t("exp.photos", { n: count(photo) })}</b>
              <span>{t("exp.photosHint")}</span>
            </div>
          </li>
        {/if}
        {#if video}
          <li class="off">
            <span class="ic"><Icon path={mdiVideoOutline} size={20} /></span>
            <div class="grow"><b>{t("exp.videos", { n: count(video) })}</b><span>{t("exp.videosHint")}</span></div>
          </li>
        {/if}
      </ul>

      {#if jpegCount}
        <div class="field" transition:slide={{ duration: DUR.quick }}>
          <span class="label">{t("exp.purpose")}</span>
          <div class="purposes">
            {#each PURPOSES as p (p.key)}
              <button class="purpose m3-state" class:on={o.purpose === p.key} onclick={() => (o.purpose = p.key)} aria-pressed={o.purpose === p.key}>
                <b>{t(`exp.purpose.${p.key}`)}</b>
                <span>{t(`exp.purpose.${p.key}.hint`)}</span>
              </button>
            {/each}
          </div>
          {#if o.purpose === "custom"}
            <div class="row" transition:slide={{ duration: DUR.quick }}>
              <label class="mini">{t("exp.longSide")}
                <input class="input short" type="number" min="0" max="12000" step="10" bind:value={o.custom} />
              </label>
              <label class="mini">{t("exp.quality", { n: o.quality })}
                <input type="range" min="60" max="100" step="1" bind:value={o.quality} />
              </label>
            </div>
          {/if}
        </div>
      {/if}

      <div class="field">
        <span class="label">{t("exp.name")}</span>
        <div class="row">
          <select class="input name-pick" bind:value={o.rename} aria-label={t("exp.nameRule")}>
            {#each NAMES as [v, k] (v)}<option value={v}>{t(`exp.name.${k}`)}</option>{/each}
          </select>
          {#if o.rename === "custom"}
            <input class="input grow-in" bind:value={o.customRename} placeholder={t("exp.customPlaceholder", { date: "{date}", seq: "{seq}" })} aria-label={t("exp.customRule")} />
          {/if}
          <span class="hint">{t("exp.example")} <b>{sample}</b></span>
        </div>
        {#if o.rename === "custom"}
          <span class="hint">{t("exp.tokens", { name: "{name}", date: "{date}", time: "{time}", seq: "{seq}", camera: "{camera}", folder: "{folder}" })}</span>
        {/if}
      </div>

      <div class="field">
        <span class="label">{t("exp.dest")}</span>
        <div class="row">
          <span class="dest"><Icon path={mdiFolderOutline} size={18} /><span>{dest || t("exp.destDefault", { dir: defaultDest || t("exp.destFallback") })}</span></span>
          {#if app.server?.local && app.server?.platform === "darwin"}<button class="btn ghost small" onclick={pick}>{t("exp.change")}</button>{/if}
          {#if dest}<button class="btn text small" onclick={() => (dest = "")}>{t("exp.useDefault")}</button>{/if}
        </div>
      </div>

      <button class="more m3-state" onclick={() => (more = !more)} aria-expanded={more}>
        <span>{t("exp.more")}</span>
        <span class="summary">{[o.stripGps ? t("exp.sum.noGps") : t("exp.sum.gps"), o.keepExif ? t("exp.sum.exif") : t("exp.sum.noExif"), o.wm && jpegCount ? t("exp.sum.wm") : ""].filter(Boolean).join(" · ")}</span>
        <span class="chev" class:up={more}><Icon path={mdiChevronDown} size={20} /></span>
      </button>
      {#if more}
        <div class="more-body" transition:slide={{ duration: DUR.quick }}>
          <label class="toggle"><input type="checkbox" bind:checked={o.stripGps} />{t("exp.stripGps")}</label>
          <label class="toggle"><input type="checkbox" bind:checked={o.keepExif} />{t("exp.keepExif")}</label>
          {#if jpegCount}
            <label class="toggle"><input type="checkbox" bind:checked={o.wm} />{raw && !o.rawToJpeg ? t("exp.wmNoRaw") : t("exp.wm")}</label>
            {#if o.wm}
              <div class="wm" transition:slide={{ duration: DUR.quick }}>
                <input class="input" bind:value={o.wmText} placeholder={t("exp.wmPlaceholder")} aria-label={t("exp.wmText")} />
                <div class="row">
                  <label class="mini">{t("exp.wmPos")}
                    <select class="input" bind:value={o.wmPos}>
                      {#each ["br", "bl", "tr", "tl", "center"] as v (v)}<option value={v}>{t(`exp.wmPos.${v}`)}</option>{/each}
                    </select>
                  </label>
                  <label class="mini">{t("exp.wmSize", { n: o.wmSize })}<input type="range" min="1.5" max="8" step="0.5" bind:value={o.wmSize} /></label>
                  <label class="mini">{t("exp.wmOpacity", { n: o.wmOpacity })}<input type="range" min="20" max="100" step="5" bind:value={o.wmOpacity} /></label>
                </div>
              </div>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  {#snippet actions()}
    <span class="foot muted small">{info ? [rawCopies ? t("exp.footRaw", { n: count(rawCopies) }) : "", jpegCount ? t("exp.footJpeg", { n: count(jpegCount) }) : ""].filter(Boolean).join(" + ") : ""}</span>
    <button class="btn ghost" onclick={() => onclose?.(false)}>{t("common.cancel")}</button>
    <button class="btn" onclick={start} disabled={sending || !info || !exportable || (o.wm && jpegCount && !o.wmText.trim())}>
      {#if sending}<span class="spinner"></span>{/if}{t("exp.export")}
    </button>
  {/snippet}
</Modal>

<style>
  .loading { display: flex; align-items: center; gap: 10px; color: var(--on-surface-variant); padding: 24px 0; }
  .form { display: flex; flex-direction: column; gap: 20px; color: var(--on-surface); }
  .plan { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; background: var(--surface-container-high); border-radius: var(--corner-large); overflow: hidden; }
  .plan li { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
  .plan li + li { border-top: 1px solid var(--outline-variant); }
  .plan li.off { color: var(--on-surface-variant); }
  .plan .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .plan b { font-weight: 500; font-size: var(--text-title-3); }
  .plan .grow span { font-size: var(--text-body); color: var(--on-surface-variant); }
  .ic { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--surface-container-highest); flex-shrink: 0; }
  .ic.raw { background: var(--tertiary-container); color: var(--on-tertiary-container); }
  .ic.jpg { background: var(--secondary-container); color: var(--on-secondary-container); }
  .field { display: flex; flex-direction: column; gap: 8px; }
  .label { font-size: var(--text-body); font-weight: 500; }
  .hint { font-size: var(--text-callout); line-height: 16px; color: var(--on-surface-variant); }
  .hint b { color: var(--on-surface); font-weight: 500; }
  .purposes { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
  .purpose {
    display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 12px 14px; cursor: pointer; color: var(--on-surface);
    border: 1px solid var(--outline-variant); background: none; border-radius: var(--corner-medium);
    transition: border-color var(--spring-effects-fast-duration) var(--spring-effects-fast), background-color var(--spring-effects-fast-duration) var(--spring-effects-fast);
  }
  .purpose b { font-size: var(--text-body); font-weight: 500; }
  .purpose span { font-size: var(--text-callout); line-height: 16px; color: var(--on-surface-variant); }
  .purpose.on { border: 2px solid var(--primary); padding: 11px 13px; background: color-mix(in srgb, var(--primary) 8%, transparent); }
  .row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .name-pick { width: auto; min-width: 160px; }
  .grow-in { flex: 1; min-width: 200px; }
  .short { max-width: 160px; }
  .mini { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-callout); color: var(--on-surface-variant); flex: 1; min-width: 140px; }
  .dest { display: inline-flex; align-items: center; gap: 6px; background: var(--surface-container-highest); border-radius: var(--corner-small); padding: 6px 10px; font-size: var(--text-body); min-width: 0; flex: 1; }
  .dest span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .more {
    display: flex; align-items: center; gap: 12px; border: 0; background: none; color: var(--on-surface); cursor: pointer;
    padding: 10px 4px; border-top: 1px solid var(--outline-variant); text-align: left; border-radius: 0;
  }
  .more > span:first-child { font-size: var(--text-body); font-weight: 500; }
  .summary { flex: 1; font-size: var(--text-callout); color: var(--on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chev { display: flex; transition: transform var(--spring-standard-fast-spatial-duration) var(--spring-standard-fast-spatial); }
  .chev.up { transform: rotate(180deg); }
  .more-body { display: flex; flex-direction: column; gap: 14px; margin-top: -8px; }
  .wm { display: flex; flex-direction: column; gap: 10px; padding-left: 4px; }
  .toggle { display: flex; flex-direction: row-reverse; justify-content: space-between; align-items: center; gap: 16px; font-size: var(--text-body); cursor: pointer; }
  .foot { margin-right: auto; }
  .spinner { width: 14px; height: 14px; }
</style>
