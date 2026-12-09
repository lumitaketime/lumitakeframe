/**
 * 載入某一塊程式失敗，通常是 App 剛更新：舊畫面要的那一塊檔案已經換掉了。這時重新整理一次就好
 * （同一個分頁 30 秒內只重新整理一次，避免網路斷線時一直重來）。
 */
export function staleBuild() {
  try {
    const last = Number(sessionStorage.getItem("reloadedAt") || 0);
    if (Date.now() - last < 30000) return;
    sessionStorage.setItem("reloadedAt", String(Date.now()));
  } catch {
    return; // 無法記錄時不自動重新整理
  }
  location.reload();
}
