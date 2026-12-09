/**
 * 畫面主程式：由 main.js 下載後執行（main.js 先同時開始下載語言檔與第一頁）。
 */
import { mount } from "svelte";
import App from "./App.svelte";
import { localeReady } from "./i18n/index.svelte.js";
import { staleBuild } from "./lib/stale.js";
import { isMacApp, isAndroidApp } from "./lib/state.svelte.js";
import { installRangeFill } from "./lib/range.js";

// 外觀一律跟隨系統（淺色、深色、增加對比），不提供 App 專屬的外觀開關
try {
  localStorage.removeItem("theme"); // 舊版留下的設定
} catch {
  /* 無法使用 localStorage 時略過 */
}

// 語言檔下載好才開始畫（不會先閃出鍵名）
localeReady
  .then(() => {
    mount(App, { target: document.getElementById("app") });
    installRangeFill();
  })
  .catch(staleBuild);

// Mac App 的視窗不能開新分頁：外部連結改用預設瀏覽器開啟
if (isMacApp) {
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    const url = new URL(a.href, location.href);
    if (url.origin === location.origin) return;
    e.preventDefault();
    fetch("/api/open-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url.href }),
    });
  });
}

// Service worker 只在瀏覽器的安全環境（本機 127.0.0.1 或 HTTPS）使用；App 外殼不需要
if ("serviceWorker" in navigator && window.isSecureContext && !isMacApp && !isAndroidApp) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
