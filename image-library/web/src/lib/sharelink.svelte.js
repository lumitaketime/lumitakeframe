/**
 * 用 Wi-Fi 連結分享：在檔案上按右鍵 →「用 Wi-Fi 連結分享…」打開視窗（views/WifiShare.svelte）。
 * 只送「哪顆硬碟、哪個檔案」給這台電腦上的 Re'memor；連結由引擎建立（lumilib/sharelink.py），只在同一個 Wi-Fi 裡能打開。
 */
import { app, toast } from "./state.svelte.js";
import { t } from "../i18n/index.svelte.js";

export const wifiShare = $state({ items: null });

/** 這台電腦上才能建立連結（瀏覽器裡用也可以；手機遠端連進來時不行） */
export const canWifiShare = () => !!app.server?.local;

export function openWifiShare(items) {
  const files = (items || []).filter((it) => it && it.type !== "folder" && it.type !== "group" && it.root_id && it.path != null);
  if (!files.length) {
    toast(t((items || []).some((it) => it?.type === "folder") ? "share.wifi.folders" : "share.nothing"), "error");
    return;
  }
  wifiShare.items = files.slice(0, 200);
}

export function closeWifiShare() {
  wifiShare.items = null;
}
