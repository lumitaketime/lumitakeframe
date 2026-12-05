/** 與其他 Mac 同步：同步密碼、雲端資料夾、匯出／匯入同步檔、兩台都改過的項目。同步檔一律先在這台加密。 */
import { api } from "../lib/api.js";

export const loadSync = () => api("/api/sync", { quiet: true });
export const setSyncPassword = (password) => api("/api/sync/password", { body: { password } });
export const pickSyncFolder = () => api("/api/sync/pick-folder", { body: {} }).then((d) => d.path || null);
export const setSyncFolder = (path) => api("/api/sync/folder", { body: { path } });
export const enableSync = (enabled) => api("/api/sync/enable", { body: { enabled } });
export const syncNow = () => api("/api/sync/now", { body: {} });
/** 匯出成一個檔案：跳出「選擇資料夾」視窗，選好後在背景做 */
export const exportSync = (dir) => api("/api/sync/export", { body: dir ? { dir } : {} });
/** 選一個同步檔、解開、先看會改到什麼（還不合併）；要密碼時回 {need_password} */
export const openSync = (path, password) => api("/api/sync/open", { body: { path: path || undefined, password: password || undefined } });
export const importSync = (token, name) => api("/api/sync/import", { body: { token, name } });
export const cancelSync = (token) => api("/api/sync/cancel", { body: { token } }).catch(() => {});
export const loadConflicts = () => api("/api/sync/conflicts", { quiet: true });
/** choices：{key: "local" | "remote"} */
export const resolveConflicts = (choices) => api("/api/sync/resolve", { body: { choices } });
export const revealPath = (path) => api("/api/reveal-path", { body: { path, select: true } });
