/**
 * 空白鍵：在 Mac 上用系統內建的「快速查看」（和 Finder 一樣的視窗）。
 * 選了好幾個就一起看；只選一個時，連同接下來的幾個一起交出去，在快速查看裡可以用方向鍵切換。
 * 不是 Mac、不是在這台電腦上打開、或硬碟沒接上時回傳 false，由頁面改用 App 裡的預覽（看得到目錄裡的縮圖與資訊）。
 */
import { api } from "./api.js";
import { app } from "./state.svelte.js";

const AHEAD = 40;

/** get(i) 取第 i 個項目；sel 是目前的選取；online(rootId) 硬碟有沒有接著 */
export async function nativeQuickLook(get, sel, i, online) {
  if (!app.server?.local || app.server?.platform !== "darwin") return false;
  const first = get(i);
  if (!first || !online(first.root_id)) return false;
  const picked = sel.size > 1 && sel.has(i) ? sel.indexes() : null;
  const order = picked ? [i, ...picked.filter((k) => k !== i)] : Array.from({ length: AHEAD + 1 }, (_, k) => i + k);
  const items = order.map(get).filter((it) => it && it.root_id && it.path != null && online(it.root_id))
    .map((it) => ({ root_id: it.root_id, path: it.path }));
  try {
    await api("/api/items/quicklook", { body: { items }, quiet: true });
    return true;
  } catch {
    return false;
  }
}

/** 換頁、換位置時把快速查看關掉 */
export function closeNativeQuickLook() {
  if (!app.server?.local || app.server?.platform !== "darwin") return;
  api("/api/items/quicklook", { body: { close: true }, quiet: true }).catch(() => {});
}
