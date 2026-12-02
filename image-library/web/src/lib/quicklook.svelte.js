/**
 * 空白鍵：在 Mac App 裡打開系統的「快速查看」（和 Finder 同一個視窗，由 App 外殼直接開，見 desktop/src-tauri/src/quicklook.rs）。
 * - 選了好幾個就一起看（在快速查看裡左右鍵切換）；只選一個時，快速查看開著、換選別的項目，預覽就跟著換（和 Finder 一樣）
 * - 快速查看在前面時按上下（左右）鍵：App 外殼把按鍵交回這一頁移動選取
 * - 瀏覽器裡、硬碟沒接上時回傳 false，由頁面改用 App 裡的預覽（看得到目錄裡的縮圖與資訊）
 */
import { api } from "./api.js";
import { app, isMacApp } from "./state.svelte.js";

export const ql = $state({ open: false });

if (typeof window !== "undefined") {
  window.addEventListener("rememor-quicklook", (e) => {
    const key = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" }[e.detail];
    if (e.detail === "closed") ql.open = false;
    else if (key) document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

async function send(mode, items) {
  const { paths } = await api("/api/items/paths", { body: { items }, quiet: true });
  const ok = (paths || []).filter(Boolean);
  if (!ok.length && mode !== "close") return false;
  const q = new URLSearchParams({ mode });
  ok.forEach((p) => q.append("p", p));
  location.href = `lumitake://quicklook?${q}`; // 由 App 外殼攔下來，不會換頁
  return true;
}

function pickItems(get, sel, i, online) {
  const order = sel.size > 1 && sel.has(i) ? [i, ...sel.indexes().filter((k) => k !== i)] : [i];
  return order.map(get).filter((it) => it && it.root_id && it.path != null && !String(it.id).startsWith("root:") && online(it.root_id))
    .map((it) => ({ root_id: it.root_id, path: it.path }));
}

/** 空白鍵：打開（或關掉）快速查看。get(i) 取第 i 個項目；online(rootId) 硬碟有沒有接著 */
export async function nativeQuickLook(get, sel, i, online) {
  if (!isMacApp || !app.server?.local) return false;
  if (ql.open) {
    ql.open = false;
    await send("close", []).catch(() => {});
    return true;
  }
  const items = pickItems(get, sel, i, online);
  if (!items.length) return false;
  try {
    if (!(await send("toggle", items))) return false;
    ql.open = true;
    return true;
  } catch {
    return false;
  }
}

/** 選取改變：快速查看開著就換成新選到的項目 */
export function followQuickLook(get, sel, i, online) {
  if (!ql.open || i < 0) return;
  const items = pickItems(get, sel, i, online);
  if (items.length) send("follow", items).catch(() => {});
}

/** 換頁、換位置時把快速查看關掉 */
export function closeNativeQuickLook() {
  if (!ql.open) return;
  ql.open = false;
  send("close", []).catch(() => {});
}
