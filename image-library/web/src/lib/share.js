/**
 * 分享與拷貝（Mac App）：
 * - 分享…：打開和 Finder 一樣的系統分享選單（AirDrop、訊息、郵件、備忘錄，以及 Mac 上其他有提供分享功能的 App）
 * - 拷貝（⌘C）：把檔案本身放進剪貼簿，到 LINE、郵件或 Finder 按 ⌘V 就貼上
 * 由 App 外殼處理（desktop/src-tauri/src/share.rs），只讀檔案；硬碟要接著。
 */
import { app, isMacApp, toast } from "./state.svelte.js";
import { catalog } from "../data/catalog.svelte.js";
import { localPath } from "./quicklook.svelte.js";
import { t, formatNumber } from "../i18n/index.svelte.js";
import { canWifiShare, openWifiShare } from "./sharelink.svelte.js";

/** 這台 Mac 的 App 裡才有分享與拷貝檔案 */
export const canShare = () => isMacApp && !!app.server?.local;

const rootOnline = (rootId) => catalog.drives.some((d) => d.roots.some((r) => r.id === rootId && r.online));
const real = (it) => it && it.type !== "group" && typeof it.id !== "string" && it.root_id && it.path != null && !it.missing && it.status !== "missing";

/** 可以分享的項目：在接著的硬碟上、目錄裡找得到 */
export function shareable(items) {
  return (items || []).filter((it) => real(it) && rootOnline(it.root_id));
}

function send(kind, paths, at) {
  const q = new URLSearchParams();
  if (at) {
    q.set("x", String(Math.round(at.x)));
    q.set("y", String(Math.round(at.y)));
  }
  paths.forEach((p) => q.append("p", p));
  location.href = `lumitake://${kind}?${q}`; // 由 App 外殼攔下來，不會換頁
}

function paths(items) {
  const list = items || [];
  const ok = shareable(list);
  if (!ok.length) {
    toast(list.some(real) ? t("share.offline") : t("share.nothing"), "error");
    return [];
  }
  if (ok.length < list.length) toast(t("share.someOffline", { n: formatNumber(list.length - ok.length) }));
  return ok.map(localPath).filter(Boolean).slice(0, 200);
}

/** 分享選單：at＝選單要從哪裡跳出來（視窗裡的座標，通常是按鈕下緣或滑鼠位置） */
export function shareItems(items, at) {
  if (!canShare()) return false;
  const list = paths(items);
  if (!list.length) return false;
  send("share", list, at || { x: innerWidth / 2, y: 60 });
  return true;
}

/** 拷貝檔案本身（不是路徑）：到 LINE、郵件或 Finder 按 ⌘V 貼上 */
export function copyItems(items) {
  if (!canShare()) return false;
  const list = paths(items);
  if (!list.length) return false;
  send("copy", list);
  toast(t("share.copied", { n: formatNumber(list.length) }));
  return true;
}

/**
 * 右鍵選單的分享項目：拷貝、分享…（Mac App）、用 Wi-Fi 連結分享…（這台電腦上）。
 * list()＝要分享的項目；at＝選單從哪裡跳出來；online＝硬碟有沒有接著
 */
export function shareMenuItems(list, at, online = true) {
  const items = [];
  if (canShare()) {
    items.push({ label: t("share.copy"), shortcut: "⌘C", disabled: !online, onSelect: () => copyItems(list()) });
    items.push({ label: t("share.menu"), disabled: !online, onSelect: () => shareItems(list(), at) });
  }
  if (canWifiShare()) items.push({ label: t("share.wifi"), disabled: !online, onSelect: () => openWifiShare(shareable(list())) });
  return items.length ? [{ separator: true }, ...items] : [];
}

/** 按鈕下緣中間（分享選單從這裡跳出來） */
export function anchorOf(e) {
  const r = e?.currentTarget?.getBoundingClientRect?.();
  return r ? { x: r.left + r.width / 2, y: r.bottom } : e ? { x: e.clientX, y: e.clientY } : null;
}

const editable = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * ⌘C：選了檔案、畫面上沒有反白的文字、鍵盤不在輸入框時，拷貝檔案本身（和 Finder 一樣）。
 * 用法：<svelte:window onkeydown={copyKey(() => 選到的項目)} />
 */
export function copyKey(getItems) {
  return (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "c") return;
    if (e.defaultPrevented || !canShare() || editable(e.target) || String(window.getSelection?.() || "")) return;
    const items = getItems();
    if (!items.length) return;
    e.preventDefault();
    copyItems(items);
  };
}
