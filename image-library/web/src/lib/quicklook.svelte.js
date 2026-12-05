/**
 * 空白鍵：在 Mac App 裡打開系統的「快速查看」（和 Finder 同一個視窗，由 App 外殼直接開，見 desktop/src-tauri/src/quicklook.rs）。
 * - 和 Finder 一樣快：檔案的完整位置由這一頁直接算出來（硬碟位置＋檔案路徑），不先問背景程式；背景在掃描、讀文字時也不用等
 * - 鍵盤留在 Re'memor：快速查看開著時，方向鍵直接移動選取、預覽跟著換；空白鍵或 Esc 關掉
 * - 選了好幾個就一起看（在快速查看裡左右鍵切換）
 * - 本人點進快速查看視窗時，App 外殼把方向鍵交回這一頁
 * - 瀏覽器裡、硬碟沒接上時回傳 false，由頁面改用 App 裡的預覽（看得到目錄裡的縮圖與資訊）
 * - 記下最近幾次「按下到出現」花多久（設定 → 關於），方便實測
 */
import { app, isMacApp } from "./state.svelte.js";

export const ql = $state({ open: false });
/** 最近幾次的反應時間（毫秒）：kind＝open（按空白鍵打開）或 follow（換選別的項目） */
export const qlTimes = $state([]);

let started = 0;
let lastSent = "";

const editable = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

if (typeof window !== "undefined") {
  window.addEventListener("rememor-quicklook", (e) => {
    const key = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" }[e.detail];
    if (e.detail === "closed") {
      ql.open = false;
      lastSent = "";
    } else if (e.detail === "shown" || e.detail === "followed") {
      if (started) {
        qlTimes.unshift({ kind: e.detail === "shown" ? "open" : "follow", ms: Math.round(performance.now() - started) });
        qlTimes.splice(20);
        started = 0;
      }
    } else if (key) document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  // Esc：先關快速查看（不要同時清掉選取）
  window.addEventListener("keydown", (e) => {
    if (ql.open && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeNativeQuickLook();
    }
  }, true);
  // 鍵盤不在檔案清單上（例如剛點了側邊欄）時按空白鍵，也能關掉快速查看
  window.addEventListener("keydown", (e) => {
    if (ql.open && e.key === " " && !e.defaultPrevented && !editable(e.target)) {
      e.preventDefault();
      closeNativeQuickLook();
    }
  });
}

/** 項目在這台電腦上的完整路徑（硬碟位置＋檔案路徑）；不知道硬碟在哪就回傳 null */
export function localPath(it) {
  const base = app.server?.roots?.find((r) => r.id === it?.root_id)?.path;
  if (!base || it.path == null) return null;
  const rel = String(it.path).replace(/^\/+/, "");
  if (rel.split("/").includes("..")) return null;
  return rel ? `${base.replace(/\/+$/, "")}/${rel}` : base;
}

const usable = (it, online) => it && it.root_id && it.path != null && !String(it.id).startsWith("root:")
  && !it.missing && it.status !== "missing" && online(it.root_id);

function pickPaths(get, sel, i, online) {
  const order = sel && sel.size > 1 && sel.has(i) ? [i, ...sel.indexes().filter((k) => k !== i)] : [i];
  return order.map(get).filter((it) => usable(it, online)).map(localPath).filter(Boolean).slice(0, 200);
}

function send(mode, paths) {
  const q = new URLSearchParams({ mode });
  paths.forEach((p) => q.append("p", p));
  lastSent = mode === "close" ? "" : paths.join("\n");
  location.href = `lumitake://quicklook?${q}`; // 由 App 外殼攔下來，不會換頁
}

const available = () => isMacApp && !!app.server?.local;

/** 空白鍵：打開（或關掉）快速查看。get(i) 取第 i 個項目；online(rootId) 硬碟有沒有接著；sel 可以省略（只看一個） */
export function nativeQuickLook(get, sel, i, online) {
  if (!available()) return false;
  if (ql.open) {
    closeNativeQuickLook();
    return true;
  }
  const paths = pickPaths(get, sel, i, online);
  if (!paths.length) return false;
  started = performance.now();
  send("toggle", paths);
  ql.open = true;
  return true;
}

/** 選取改變：快速查看開著就換成新選到的項目（和上次一樣就不送） */
export function followQuickLook(get, sel, i, online) {
  if (!ql.open || i < 0) return;
  const paths = pickPaths(get, sel, i, online);
  if (!paths.length || paths.join("\n") === lastSent) return;
  started = performance.now();
  send("follow", paths);
}

/** 換頁、換位置、按 Esc 時把快速查看關掉 */
export function closeNativeQuickLook() {
  if (!ql.open) return;
  ql.open = false;
  started = 0;
  send("close", []);
}

/**
 * 清單裡的一列（例如「重複項目」「待刪除」）：點一下選到這一列，按空白鍵用快速查看看檔案，上下鍵換到上一列、下一列，預覽跟著換。
 * 用法：<li use:quickLookRow={{ item, online: (rootId) => …, fallback: () => … }}>
 */
export function quickLookRow(node, params) {
  let p = params;
  node.tabIndex = 0;
  node.dataset.qlRow = "";
  const get = () => p.item;
  function onkeydown(e) {
    if (e.target !== node || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " ") {
      if (!available()) return;
      e.preventDefault();
      if (!nativeQuickLook(get, null, 0, p.online)) p.fallback?.();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = [...document.querySelectorAll("[data-ql-row]")];
      const next = rows[rows.indexOf(node) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        next.focus();
        next.scrollIntoView({ block: "nearest" });
      }
    }
  }
  const onfocus = () => followQuickLook(get, null, 0, p.online);
  node.addEventListener("keydown", onkeydown);
  node.addEventListener("focus", onfocus);
  return {
    update(next) {
      p = next;
    },
    destroy() {
      node.removeEventListener("keydown", onkeydown);
      node.removeEventListener("focus", onfocus);
    },
  };
}
