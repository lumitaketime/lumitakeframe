<script>
  import { onMount, tick } from "svelte";
  import { findThumb, fly, heroDuration } from "../lib/hero.js";
  /**
   * 看照片的畫面（像 Mac 的「照片」）：照片滿版，上面一排浮動的按鈕——返回、檔名與拍攝時間、放大、我的最愛、資訊、全螢幕、更多。
   * 左右方向鍵換上一張、下一張（清單是打開時那個資料夾或搜尋結果裡的照片）。移到垃圾桶收在「更多」裡，一定先問過本人。
   * 星等、挑片列與 0–5、X 快捷鍵是攝影師工具，設定裡打開才有。右邊的資訊和資訊欄是同一份（PhotoDetails）。
   */
  import { Icon, Menu } from "../ui/index.js";
  import { dismiss } from "../ui/platform.js";
  import PhotoDetails from "../views/PhotoDetails.svelte";
  import { api, originalUrl, previewUrl, thumbUrl } from "../lib/api.js";
  import { app, viewer, refresh, toast, isMacApp, macOverlayTitleBar } from "../lib/state.svelte.js";
  import { addToAlbum, analyzeAssets, reveal, setFavorite, trashAssets, copyText } from "../lib/actions.js";
  import { navigate } from "../lib/router.svelte.js";
  import { dateTime } from "../lib/format.js";
  import { t } from "../i18n/index.svelte.js";

  let detail = $state(null);
  let showInfo = $state(readPref());
  let menu = $state(false);
  let zoom = $state(1);
  let tx = $state(0);
  let ty = $state(0);
  let loaded = $state(false);
  let chrome = $state(true);
  // ---- 工具列自動隱藏：滑鼠 5 秒沒動、進入全螢幕、只用鍵盤左右切換時收起；滑鼠一動就出現 ----
  let idleHidden = $state(false);
  let overChrome = false; // 滑鼠停在工具列上時不收
  let idleTimer = 0;
  const show = $derived(chrome && !idleHidden);
  function wake() {
    idleHidden = false;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      // 滑鼠停在工具列、評分列、選單上時不收（直接看指標底下是什麼，工具列剛出現時也準）
      const under = lastMove.x >= 0 && document.elementFromPoint(lastMove.x, lastMove.y);
      const onChrome = overChrome || under?.closest?.(".top, .rate-bar, .stack-strip, .menu, .zoom-panel, .nav");
      if (onChrome || menu || zoomOpen) wake();
      else idleHidden = true;
    }, 5000);
  }
  function hideNow() {
    clearTimeout(idleTimer);
    if (!menu && !zoomOpen) idleHidden = true;
  }
  let lastMove = { x: -1, y: -1 };
  function onMouseMove(e) {
    if (e.pointerType === "touch") return;
    // 有些瀏覽器在畫面變動時會送出位置沒變的 mousemove，不算
    if (e.clientX === lastMove.x && e.clientY === lastMove.y) return;
    lastMove = { x: e.clientX, y: e.clientY };
    wake();
  }

  // ---- 全螢幕：Mac App 用系統的全螢幕（整個視窗獨立一個空間），瀏覽器用網頁全螢幕 ----
  let fullscreen = $state(false);
  let enteredFs = false;
  let rootEl = $state();
  const winFull = () => Math.abs(innerWidth - screen.width) < 2 && Math.abs(innerHeight - screen.height) < 2;
  function syncFs() {
    const now = !!(document.fullscreenElement || document.webkitFullscreenElement) || (isMacApp && winFull());
    if (now && !fullscreen) hideNow(); // 一進入全螢幕就收起工具列
    fullscreen = now;
  }
  function toggleFullscreen() {
    if (isMacApp) {
      enteredFs = !fullscreen;
      location.href = "lumitake://fullscreen"; // 由 App 攔截，切換視窗全螢幕
      return;
    }
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    } else {
      const req = rootEl?.requestFullscreen || rootEl?.webkitRequestFullscreen;
      req?.call(rootEl);
      enteredFs = true;
    }
  }
  const canFullscreen = typeof document !== "undefined" && (isMacApp || document.fullscreenEnabled || document.webkitFullscreenEnabled);
  $effect(() => {
    document.addEventListener("fullscreenchange", syncFs);
    document.addEventListener("webkitfullscreenchange", syncFs);
    window.addEventListener("resize", syncFs);
    wake();
    return () => {
      clearTimeout(idleTimer);
      document.removeEventListener("fullscreenchange", syncFs);
      document.removeEventListener("webkitfullscreenchange", syncFs);
      window.removeEventListener("resize", syncFs);
    };
  });
  let pushed = false;
  // 開關動畫：opening＝照片從縮圖長出來；closing＝縮回縮圖
  let phase = $state("opening");
  let stageEl = $state();

  const item = $derived(viewer.list[viewer.index]);
  const pro = $derived(!!app.server?.ui?.pro_tools);
  const LABEL_KEYS = ["red", "yellow", "green", "blue", "purple"];
  const title = $derived(detail?.filename || item?.name || "");
  const when = $derived(detail && (detail.taken_at || detail.sort_at) ? dateTime(detail.taken_at || detail.sort_at) : "");
  const isVideo = $derived((item?.type || detail?.media_type) === "video");
  const hiRes = $derived(zoom > 1.6);

  function readPref() {
    try {
      const v = localStorage.getItem("viewer-info");
      return v === null ? window.innerWidth > 1100 : v === "1";
    } catch {
      return false;
    }
  }

  onMount(() => {
    history.pushState({ viewer: true, idx: history.state?.idx ?? 0 }, "");
    pushed = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    heroIn();
    return () => (document.body.style.overflow = prevOverflow);
  });

  /** 照片在畫面上 100% 時的位置 */
  function targetRect() {
    const r = stageEl?.getBoundingClientRect();
    if (!r || !item) return null;
    // 和畫面上的圖片一樣：縮小到放得下，但不會放大超過原尺寸（預覽最大 2048px）
    const w = item.w || 1;
    const h = item.h || 1;
    const natural = Math.min(1, 2048 / Math.max(w, h));
    const f = Math.min(r.width / w, r.height / h, natural);
    const W = w * f;
    const H = h * f;
    return { left: r.left + (r.width - W) / 2, top: r.top + (r.height - H) / 2, width: W, height: H };
  }

  async function heroIn() {
    const it = item;
    const thumb = it && it.type !== "video" ? findThumb(it.id) : null;
    await tick();
    const to = targetRect();
    if (!thumb || !to) {
      phase = "open";
      return;
    }
    const overlay = await fly({ src: thumb.src, from: thumb.rect, to, fromRadius: thumb.radius, duration: heroDuration });
    phase = "open";
    // 等真正的圖片畫出來再拿掉覆蓋的那張，避免閃一下
    requestAnimationFrame(() => requestAnimationFrame(() => overlay?.remove?.()));
  }

  /** 關閉：縮回網格裡的位置（找不到縮圖或放大中就直接淡出） */
  async function heroOut() {
    if (phase === "closing") return;
    const it = item;
    const media = stageEl?.querySelector(".media.show") || stageEl?.querySelector(".placeholder");
    const from = media?.getBoundingClientRect();
    phase = "closing";
    const thumb = it && it.type !== "video" && zoom <= 1 && from?.width ? findThumb(it.id, { scroll: true }) : null;
    if (thumb) {
      thumb.el.style.visibility = "hidden";
      const overlay = await fly({ src: media.currentSrc || media.src, from, to: thumb.rect, toRadius: thumb.radius, duration: heroDuration - 40 });
      thumb.el.style.visibility = "";
      overlay?.remove?.();
    } else {
      await new Promise((r) => setTimeout(r, 140));
    }
  }

  $effect(() => {
    const it = item;
    if (!it) return;
    const id = it.id;
    detail = null;
    loaded = false;
    zoom = 1;
    tx = ty = 0;
    zoomOpen = false;
    menu = false;
    api(`/api/assets/${id}`)
      .then((d) => {
        if (viewer.list[viewer.index]?.id !== id) return;
        detail = d;
        // 從資料夾或搜尋結果打開的沒有長寬：補上，放大時的導覽縮圖才會是正確的比例
        if (!it.w && d.width) {
          it.w = d.width;
          it.h = d.height;
        }
      })
      .catch((e) => toast(e.message, "error"));
    // 預先載入前後兩張
    for (const j of [viewer.index + 1, viewer.index - 1]) {
      const n = viewer.list[j];
      if (n && n.type !== "video") new Image().src = previewUrl(n);
    }
  });

  async function close() {
    if (phase === "closing") return;
    if (enteredFs && fullscreen) {
      enteredFs = false;
      if (isMacApp) location.href = "lumitake://fullscreen";
      else (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    }
    await heroOut();
    if (pushed) {
      pushed = false;
      history.back();
    }
    viewer.open = false;
  }

  function go(step) {
    const next = viewer.index + step;
    if (next >= 0 && next < viewer.list.length) viewer.index = next;
  }

  function toggleInfo() {
    showInfo = !showInfo;
    try {
      localStorage.setItem("viewer-info", showInfo ? "1" : "0");
    } catch {
      /* 忽略 */
    }
  }

  async function toggleFav() {
    if (!detail) return;
    const on = !detail.favorite;
    await setFavorite([detail.id], on);
    detail.favorite = on ? 1 : 0;
    if (viewer.list[viewer.index]) viewer.list[viewer.index].fav = on;
  }

  async function remove() {
    if (!detail) return;
    const done = await trashAssets([detail.id]);
    if (done.length) {
      viewer.list.splice(viewer.index, 1);
      if (!viewer.list.length) close();
      else if (viewer.index >= viewer.list.length) viewer.index = viewer.list.length - 1;
    }
  }

  // ---- 星等、顏色標籤（快捷鍵和 Lightroom 一樣；只存在圖庫裡，不寫入檔案）----
  async function setMarks(fields) {
    if (!detail) return;
    try {
      const d = await api(`/api/assets/${detail.id}/marks`, { body: fields });
      detail = d;
      const cur = viewer.list[viewer.index];
      if (cur) {
        cur.rating = d.rating || 0;
        cur.label = d.label;
      }
    } catch (e) {
      toast(e.message, "error");
    }
  }

  function rate(n) {
    setMarks({ rating: detail?.rating === n ? 0 : n });
  }

  function labelOf(key) {
    setMarks({ label: detail?.label === key ? "" : key });
  }

  // ---- 疊放 ----
  function showMember(m) {
    viewer.list[viewer.index] = m;
  }

  async function stackAction(action) {
    if (!detail) return;
    detail = await api(`/api/assets/${detail.id}/stack`, { body: { action } });
    toast(action === "unstack" ? t("viewer.unstacked") : t("viewer.covered"));
    refresh();
  }

  function onkey(e) {
    if (e.target.closest?.("input:not([type=range]), textarea, select, [role=menu], [role=alertdialog]")) return;
    if (menu) {
      if (e.key === "Escape") menu = false;
      return;
    }
    if (pro && !e.metaKey && !e.ctrlKey && !e.altKey) { // 攝影師工具：和 Lightroom 一樣的星等、標籤快捷鍵
      if ("012345".includes(e.key) && e.key.length === 1) return setMarks({ rating: Number(e.key) });
      const labelKey = { 6: "red", 7: "yellow", 8: "green", 9: "blue" }[e.key];
      if (labelKey) return labelOf(labelKey);
      if (e.key === "x") return setMarks({ rating: -1 });
      if (e.key === "u" && detail?.rating === -1) return setMarks({ rating: 0 });
    }
    if ((e.key === "+" || e.key === "=") && !isVideo) return setZoom(zoom * 1.25);
    if ((e.key === "-" || e.key === "_") && !isVideo) return setZoom(zoom / 1.25);
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight") { go(1); hideNow(); }
    else if (e.key === "ArrowLeft") { go(-1); hideNow(); }
    else if (e.key === "i") toggleInfo();
    else if (e.key === "f") toggleFav();
    else if (e.key === "Delete" || e.key === "Backspace") remove();
  }

  // 「更多」選單：不常用的動作都在這裡；移到垃圾桶放最後，一定先問
  function goFolder() {
    if (!detail) return;
    close();
    navigate(`/folders/${detail.root_id}${detail.folder ? `?path=${encodeURIComponent(detail.folder)}` : ""}`);
  }
  function download() {
    const a = document.createElement("a");
    a.href = originalUrl(item, true);
    a.click();
  }
  const moreItems = $derived([
    { label: app.server?.local ? t("menu.reveal") : t("pd.revealOnMac"), disabled: !detail?.exists, onSelect: () => reveal(item.id) },
    { label: t("pd.goFolder"), disabled: !detail, onSelect: goFolder },
    { label: t("menu.copyPath"), disabled: !detail, onSelect: () => copyText(detail.path) },
    ...(isMacApp ? [] : [{ label: app.server?.local ? t("viewer.download") : t("viewer.saveHere"), onSelect: download }]),
    { separator: true },
    { label: t("viewer.addToAlbum"), onSelect: () => addToAlbum([item.id]).then(() => api(`/api/assets/${item.id}`).then((d) => (detail = d))) },
    { label: detail?.analyzed_at ? t("pd.reanalyze") : t("pd.analyze"), onSelect: () => analyzeAssets([item.id]) },
    { separator: true },
    { label: t("viewer.trash"), shortcut: "⌫", destructive: true, disabled: !detail, onSelect: remove },
  ]);

  async function onpop() {
    if (pushed) {
      pushed = false;
      await heroOut();
      viewer.open = false;
    }
  }

  // ---- 縮放面板（照片導覽縮圖＋縮放條，像 Google 相簿） ----
  let stageW = $state(0);
  let stageH = $state(0);
  let zoomOpen = $state(false);
  let navDrag = false;
  // 照片在 100% 時實際顯示的大小
  const fit = $derived(item ? Math.min(stageW / (item.w || 1), stageH / (item.h || 1)) : 1);
  const dispW = $derived((item?.w || 1) * fit);
  const dispH = $derived((item?.h || 1) * fit);
  // 目前看到的範圍（以整張照片 0–1 表示）
  const view = $derived.by(() => {
    const w = Math.min(1, stageW / (dispW * zoom || 1));
    const h = Math.min(1, stageH / (dispH * zoom || 1));
    const cx = 0.5 - tx / (dispW * zoom || 1);
    const cy = 0.5 - ty / (dispH * zoom || 1);
    return {
      x: Math.min(Math.max(cx - w / 2, 0), 1 - w), y: Math.min(Math.max(cy - h / 2, 0), 1 - h), w, h,
    };
  });

  // 導覽縮圖的大小：寬最多 160、高最多 120，維持照片比例
  const navSize = $derived.by(() => {
    const ar = (item?.w || 1) / (item?.h || 1);
    return ar >= 160 / 120 ? { w: 160, h: Math.round(160 / ar) } : { w: Math.round(120 * ar), h: 120 };
  });

  function toggleZoom() {
    if (zoom > 1 || zoomOpen) {
      setZoom(1);
      zoomOpen = false;
    } else {
      zoomOpen = true;
      setZoom(2);
    }
  }
  function panTo(nx, ny) {
    tx = (0.5 - Math.min(Math.max(nx, 0), 1)) * dispW * zoom;
    ty = (0.5 - Math.min(Math.max(ny, 0), 1)) * dispH * zoom;
  }
  function navPoint(e) {
    const r = e.currentTarget.getBoundingClientRect();
    panTo((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  }
  function navDown(e) {
    if (zoom <= 1) return;
    navDrag = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    navPoint(e);
  }
  function navMove(e) {
    if (navDrag) navPoint(e);
  }

  // ---- 縮放與手勢 ----
  const pointers = new Map();
  let start = null;
  let pinch = null;

  function setZoom(z, cx = 0, cy = 0) {
    const nz = Math.min(Math.max(z, 1), 8);
    if (nz === 1) {
      tx = ty = 0;
    } else {
      // 以游標位置為中心縮放
      tx = cx - ((cx - tx) * nz) / zoom;
      ty = cy - ((cy - ty) * nz) / zoom;
    }
    zoom = nz;
  }

  function center(e, el) {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  }

  function wheel(e) {
    if (isVideo) return;
    e.preventDefault();
    const [cx, cy] = center(e, e.currentTarget);
    setZoom(zoom * (e.deltaY < 0 ? 1.18 : 1 / 1.18), cx, cy);
  }

  function down(e) {
    if (isVideo || e.target.closest("button, input, .zoom-panel, .rate-bar")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) start = { x: e.clientX, y: e.clientY, tx, ty, t: Date.now() };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
    }
  }

  function moveP(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      setZoom((pinch.z * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d);
    } else if (start && zoom > 1) {
      tx = start.tx + (e.clientX - start.x);
      ty = start.ty + (e.clientY - start.y);
    }
  }

  function up(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (start && pointers.size === 0) {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const quick = Date.now() - start.t < 600;
      if (zoom === 1 && quick && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
      else if (zoom === 1 && quick && dy > 110 && Math.abs(dy) > Math.abs(dx)) close();
      else if (Math.abs(dx) < 6 && Math.abs(dy) < 6 && e.pointerType === "touch") chrome = !chrome;
      start = null;
    }
  }

  function dbl(e) {
    if (isVideo) return;
    const [cx, cy] = center(e, e.currentTarget);
    setZoom(zoom > 1 ? 1 : 2.5, cx, cy);
  }
</script>

<svelte:window onkeydown={onkey} onpopstate={onpop} />

<div class="viewer" class:opening={phase === "opening"} class:closing={phase === "closing"} class:idle={!show}
  class:mac-titlebar={macOverlayTitleBar && !fullscreen} role="dialog" aria-modal="true" aria-label={t("viewer.title")} tabindex="-1"
  bind:this={rootEl} onpointermove={onMouseMove} onpointerdown={(e) => e.pointerType !== "touch" && wake()}>
  <div class="stage-wrap">
    <div class="top" class:hidden={!show} role="toolbar" aria-label={t("viewer.toolbar")} tabindex="-1" onpointerenter={() => (overChrome = true)} onpointerleave={() => (overChrome = false)}>
      <div class="cluster">
        <button class="tb" onclick={close} aria-label={t("viewer.back")} title={t("viewer.back")}><Icon name="chevron-left" size={18} weight="medium" /></button>
      </div>
      <div class="titles">
        <span class="name mac-headline" title={title}>{title}</span>
        <span class="sub mac-caption-1">
          {[when, viewer.list.length > 1 ? t("viewer.position", { n: viewer.index + 1, total: viewer.list.length }) : ""].filter(Boolean).join(" · ")}
          {#if item?.raw || detail?.is_raw}<span class="raw-tag">RAW</span>{/if}
        </span>
      </div>
      <div class="cluster">
        {#if !isVideo}
          <button class="tb desktop" class:active={zoomOpen || zoom > 1} onclick={toggleZoom} aria-label={t("viewer.zoom")} title={t("viewer.zoom")}>
            <Icon name={zoom > 1 ? "zoom-out" : "zoom-in"} size={17} />
          </button>
        {/if}
        <button class="tb" class:fav={detail?.favorite} onclick={toggleFav} disabled={!detail} aria-pressed={!!detail?.favorite}
          aria-label={t(detail?.favorite ? "pd.favorited" : "pd.favorite")} title={t(detail?.favorite ? "pd.favorited" : "pd.favorite")}>
          <Icon name={detail?.favorite ? "heart-fill" : "heart"} size={17} />
        </button>
        <button class="tb" class:active={showInfo} onclick={toggleInfo} aria-pressed={showInfo} aria-label={t("viewer.info")} title={t("viewer.info")}>
          <Icon name="info" size={17} />
        </button>
        {#if canFullscreen}
          <button class="tb desktop" onclick={toggleFullscreen} aria-label={fullscreen ? t("viewer.exitFullscreen") : t("viewer.fullscreen")}
            title={fullscreen ? t("viewer.exitFullscreen") : t("viewer.fullscreen")}>
            <Icon name={fullscreen ? "fullscreen-exit" : "fullscreen"} size={17} />
          </button>
        {/if}
        <span class="lg-dropdown more" use:dismiss={() => menu && (menu = false)}>
          <button class="tb" class:active={menu} onclick={() => (menu = !menu)} aria-haspopup="menu" aria-expanded={menu} aria-label={t("viewer.more")} title={t("viewer.more")}>
            <Icon name="ellipsis" size={17} />
          </button>
          {#if menu}
            <Menu items={moreItems} width={240} autofocus onclose={() => (menu = false)} onselect={() => (menu = false)} class="lg-dropdown-menu lg-align-end" />
          {/if}
        </span>
      </div>
    </div>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="stage"
      bind:this={stageEl}
      bind:clientWidth={stageW}
      bind:clientHeight={stageH}
      onwheel={wheel}
      onpointerdown={down}
      onpointermove={moveP}
      onpointerup={up}
      onpointercancel={up}
      ondblclick={dbl}
    >
      {#if item}
        {#if isVideo && detail}
          {#if detail.playable && detail.exists}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video src={originalUrl(item)} poster={previewUrl(item, 1280)} controls autoplay playsinline></video>
          {:else}
            <img class="media" src={previewUrl(item, 1600)} alt="" />
            <div class="notice">
              {detail.exists ? t("viewer.cantPlay") : t("viewer.videoOffline")}
              {#if detail.exists}<button class="btn small" onclick={() => reveal(item.id, "open")}>{t("viewer.playOnMac")}</button>{/if}
            </div>
          {/if}
        {:else if !isVideo}
          <img class="placeholder" src={thumbUrl(item)} alt="" class:gone={loaded} />
          {#key item.id}
            <img
              class="media"
              class:show={loaded}
              src={previewUrl(item, hiRes ? 4096 : 2048)}
              alt={detail?.description || item.name || ""}
              draggable="false"
              onload={() => (loaded = true)}
              style:transform="translate({tx}px, {ty}px) scale({zoom})"
            />
          {/key}
        {/if}
      {/if}
      {#if !isVideo && item && (zoomOpen || zoom > 1)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="zoom-panel" onpointerdown={(e) => e.stopPropagation()} onwheel={(e) => e.stopPropagation()}>
          <div
            class="znav"
            style:width="{navSize.w}px"
            style:height="{navSize.h}px"
            role="slider"
            tabindex="-1"
            aria-label={t("viewer.visibleArea")}
            aria-valuenow={Math.round(zoom * 100)}
            onpointerdown={navDown}
            onpointermove={navMove}
            onpointerup={() => (navDrag = false)}
            onpointercancel={() => (navDrag = false)}
          >
            <img src={thumbUrl(item)} alt="" draggable="false" />
            {#if zoom > 1}
              <span class="view" style:left="{view.x * 100}%" style:top="{view.y * 100}%" style:width="{view.w * 100}%" style:height="{view.h * 100}%"></span>
            {/if}
          </div>
          <div class="zrow">
            <button onclick={() => setZoom(zoom / 1.25)} disabled={zoom <= 1} aria-label={t("viewer.zoomOut")} title={t("viewer.zoomOut")}>−</button>
            <input type="range" min="0" max="1000" step="1" value={Math.round((Math.log(zoom) / Math.log(8)) * 1000)} aria-label={t("viewer.zoomLevel")}
              oninput={(e) => setZoom(Math.pow(8, Number(e.currentTarget.value) / 1000))} />
            <button onclick={() => setZoom(zoom * 1.25)} disabled={zoom >= 8} aria-label={t("viewer.zoomIn")} title={t("viewer.zoomIn")}>+</button>
          </div>
          <button class="pct" onclick={() => setZoom(1)} title={t("viewer.fit")}>{Math.round(zoom * 100)}%</button>
        </div>
      {/if}
      {#if pro && detail && !isVideo && app.server?.ui?.viewer_rating_bar !== 0}
        <!-- 攝影師工具：挑片用的星等與顏色標籤列 -->
        <div class="rate-bar" class:hidden={!show}>
          <button class="reject" class:on={detail.rating === -1} title={t("pd.reject")} aria-label={t("pd.reject")} onclick={() => setMarks({ rating: detail.rating === -1 ? 0 : -1 })}>
            <Icon name="reject" size={18} />
          </button>
          {#each [1, 2, 3, 4, 5] as n (n)}
            <button class="star" class:on={(detail.rating || 0) >= n} title={t("pd.stars", { n })} aria-label={t("pd.stars", { n })} onclick={() => rate(n)}>
              <Icon name={(detail.rating || 0) >= n ? "star-fill" : "star"} size={20} />
            </button>
          {/each}
          <span class="sep"></span>
          {#each LABEL_KEYS as key (key)}
            <button class="label" class:on={detail.label === key} title={t(`label.${key}`)} aria-label={t(`label.${key}`)} style:--c="var(--label-{key})" onclick={() => labelOf(key)}></button>
          {/each}
        </div>
      {/if}
      {#if detail?.stack?.length > 1}
        <div class="stack-strip" class:hidden={!show}>
          <span class="stack-title"><Icon name="stack" size={15} />{t("viewer.stack", { n: detail.stack.length })}</span>
          {#each detail.stack as m (m.id)}
            <button class="member" class:current={m.id === detail.id} onclick={() => showMember(m)} title={m.name}>
              <img src={thumbUrl(m)} alt="" />
              {#if m.raw}<span>RAW</span>{/if}
            </button>
          {/each}
          <button class="btn small ghost dark" onclick={() => stackAction("cover")}>{t("viewer.setCover")}</button>
          <button class="btn small ghost dark" onclick={() => stackAction("unstack")}>{t("viewer.unstack")}</button>
        </div>
      {/if}
      {#if viewer.index > 0}
        <button class="nav left" class:hidden={!show} onclick={() => go(-1)} aria-label={t("viewer.previous")}><Icon name="chevron-left" size={24} weight="medium" /></button>
      {/if}
      {#if viewer.index < viewer.list.length - 1}
        <button class="nav right" class:hidden={!show} onclick={() => go(1)} aria-label={t("viewer.next")}><Icon name="chevron-right" size={24} weight="medium" /></button>
      {/if}
    </div>
  </div>
  {#if showInfo}
    <div class="side">
      <PhotoDetails bind:detail onclose={toggleInfo} onchange={() => refresh()} />
    </div>
  {/if}
</div>


<style>
  .viewer {
    position: fixed; inset: 0; z-index: 100; background: var(--media-bg); color: var(--media-fg); display: flex;
    animation: bg-in var(--dur-move) var(--ease-out);
    transition: background-color var(--dur) ease-in;
  }
  @keyframes bg-in { from { background-color: transparent; } }
  /* 動畫進行中：真正的照片先藏起來，由覆蓋的那張負責移動 */
  .viewer.opening .stage :global(img), .viewer.closing .stage :global(img), .viewer.closing video { opacity: 0 !important; transition: none !important; }
  .viewer.closing { background-color: transparent; pointer-events: none; }
  .viewer.opening .top, .viewer.closing .top, .viewer.closing .nav, .viewer.closing .side { opacity: 0; transition: opacity var(--dur-fast); }
  .viewer .top { transition: opacity var(--dur-quick); }
  .stage-wrap { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; }
  /* 照片滿版，工具列浮在上面；只在左上、右上按鈕後面有一點點淡淡的暗角，讓白色圖示在亮的天空上也看得到。
     工具列收起時暗角一起消失，照片上不留任何東西 */
  .top {
    position: absolute; top: 0; left: 0; right: 0; z-index: 3; display: flex; align-items: center; gap: var(--space-3);
    padding: max(var(--space-2), env(safe-area-inset-top)) var(--space-3) var(--space-2); background: none;
    transition: opacity var(--dur);
  }
  /* Mac App：視窗左上角的紅黃綠按鈕疊在畫面上，返回鍵和張數要排在它們右邊（全螢幕時按鈕會藏起來，就不用讓） */
  .viewer.mac-titlebar .top { padding-left: 84px; }
  .top::before, .top::after {
    content: ""; position: absolute; top: 0; height: 96px; pointer-events: none; z-index: -1;
  }
  .top::before { left: 0; width: 260px; background: radial-gradient(farthest-side at 0 0, var(--media-scrim-light), transparent); }
  .top::after { right: 0; width: 380px; background: radial-gradient(farthest-side at 100% 0, var(--media-scrim-light), transparent); }
  .viewer.idle { cursor: none; }
  /* 按鈕收成兩組膠囊（像 Mac 的「照片」）：半透明深色底，亮的天空上也看得到白色圖示 */
  .cluster { flex: none; display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: var(--radius-capsule);
    background: var(--media-scrim); backdrop-filter: blur(20px) saturate(1.4); -webkit-backdrop-filter: blur(20px) saturate(1.4); }
  .tb { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--radius-capsule);
    background: none; color: var(--media-fg); cursor: pointer; transition: background var(--dur-fast); }
  .tb:hover:not(:disabled), .tb.active { background: var(--media-fill); }
  .tb:disabled { opacity: .4; cursor: default; }
  .tb:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .tb.fav { color: var(--system-pink); }
  .titles { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; text-align: center; color: var(--media-fg);
    text-shadow: 0 1px 2px var(--media-scrim-strong); }
  .titles .name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .titles .sub { display: flex; align-items: center; gap: var(--space-2); color: var(--media-fg-dim); font-feature-settings: "tnum"; }
  .raw-tag { font-size: var(--text-caption-2, var(--text-caption)); line-height: 14px; font-weight: 600; letter-spacing: .06em; border: 1px solid var(--media-line);
    border-radius: var(--radius-xs); padding: 0 4px; }
  .more { position: relative; }
  .more :global(.lg-menu) { color: var(--label-primary); text-shadow: none; }
  .hidden { opacity: 0; pointer-events: none; }
  .stage {
    flex: 1; position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center;
    touch-action: none; user-select: none;
  }
  .media, .placeholder, video {
    position: absolute; max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain;
  }
  .placeholder { width: 100%; height: 100%; filter: blur(8px); opacity: .7; transition: opacity var(--dur-move); }
  .placeholder.gone { opacity: 0; }
  .media { opacity: 0; transition: opacity var(--dur-quick); will-change: transform; }
  .media.show { opacity: 1; }
  video { width: 100%; height: 100%; background: var(--media-bg); }
  .notice {
    position: absolute; bottom: 40px; left: 50%; transform: translateX(-50%); background: var(--media-scrim-strong);
    padding: 10px 16px; border-radius: var(--corner-medium); display: flex; gap: 12px; align-items: center; font-size: var(--text-body);
  }
  .nav {
    position: absolute; top: 50%; transform: translateY(-50%); z-index: 2; border: 0; cursor: pointer;
    width: 40px; height: 40px; border-radius: var(--radius-capsule); background: var(--media-scrim); color: var(--media-fg);
    backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
    display: flex; align-items: center; justify-content: center; transition: opacity var(--dur-quick), background var(--dur-quick);
  }
  .nav:hover { background: var(--media-fill); }
  .nav.left { left: 16px; }
  .nav.right { right: 16px; }
  .zoom-panel {
    position: absolute; top: 72px; right: 16px; z-index: 4; width: 176px; padding: 8px; border-radius: var(--corner-medium);
    background: var(--media-scrim-strong); color: var(--media-fg); display: flex; flex-direction: column; gap: 6px;
    border: 1px solid var(--media-fill); cursor: default;
  }
  .znav { position: relative; flex-shrink: 0; align-self: center; overflow: hidden; border-radius: var(--corner-extra-small); cursor: crosshair; touch-action: none; }
  .znav img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: .55; pointer-events: none; }
  .znav .view { position: absolute; border: 2px solid var(--media-fg); box-shadow: 0 0 0 999px var(--media-scrim-light); pointer-events: none; }
  .zrow { display: flex; align-items: center; gap: 4px; }
  .zrow button { border: 0; background: none; color: var(--media-fg); width: 24px; height: 24px; border-radius: 50%; font-size: var(--text-title-2); line-height: 1; cursor: pointer; }
  .zrow button:hover:not(:disabled) { background: var(--media-fill); }
  .zrow button:disabled { opacity: .35; cursor: default; }
  .zrow input { flex: 1; min-width: 0; accent-color: var(--media-fg); }
  .zoom-panel .pct { align-self: center; border: 0; background: none; color: var(--media-fg-dim); font-size: var(--text-callout); cursor: pointer; font-variant-numeric: tabular-nums; }
  @media (max-width: 760px) { .zoom-panel { display: none; } }
  .rate-bar {
    position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 3; display: flex; align-items: center;
    gap: 2px; background: var(--media-scrim); border-radius: var(--corner-full); padding: 4px 10px; transition: opacity var(--dur-quick);
  }
  .rate-bar button { border: 0; background: none; color: var(--media-fg-dim); cursor: pointer; padding: 4px; display: flex; }
  .rate-bar .star.on { color: var(--system-yellow); }
  .rate-bar .reject.on { color: var(--system-red); }
  .rate-bar .sep { width: 1px; height: 18px; background: var(--media-line); margin: 0 6px; }
  .rate-bar .label { width: 18px; height: 18px; border-radius: 50%; padding: 0; margin: 0 3px; background: var(--c); opacity: .45; }
  .rate-bar .label.on { opacity: 1; box-shadow: 0 0 0 2px var(--media-fg); }
  .stack-strip {
    position: absolute; left: 50%; bottom: 70px; transform: translateX(-50%); z-index: 3; display: flex; align-items: center;
    gap: 6px; background: var(--media-scrim); border-radius: var(--corner-medium); padding: 6px 10px; max-width: 92%; overflow-x: auto;
  }
  .stack-title { display: flex; align-items: center; gap: 4px; font-size: var(--text-callout); white-space: nowrap; margin-right: 4px; }
  .member { position: relative; border: 2px solid transparent; border-radius: var(--corner-small); padding: 0; background: none; cursor: pointer; flex-shrink: 0; }
  .member.current { border-color: var(--media-fg); }
  .member img { width: 52px; height: 52px; object-fit: cover; border-radius: var(--corner-small); display: block; }
  .member span { position: absolute; left: 2px; bottom: 2px; font-size: var(--text-caption); background: var(--media-scrim); color: var(--media-fg); padding: 0 3px; border-radius: var(--radius-xs); }
  .btn.dark { color: var(--media-fg); border-color: var(--media-line); }
  .side { width: 340px; flex: none; height: 100%; border-left: 1px solid var(--separator); animation: side-in var(--dur-move) var(--ease-out); }
  @keyframes side-in { from { transform: translateX(24px); opacity: 0; } }
  @media (max-width: 900px) {
    .rate-bar { bottom: calc(10px + env(safe-area-inset-bottom)); }
    .stack-strip { bottom: calc(62px + env(safe-area-inset-bottom)); }
    .viewer { flex-direction: column; }
    .side { position: absolute; left: 0; right: 0; bottom: 0; width: auto; height: auto; max-height: 60vh; z-index: 4; border-left: 0; border-top: 1px solid var(--separator); }
    .desktop { display: none !important; }
    .nav { display: none; }
  }
</style>
