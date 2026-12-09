/**
 * 起點：這裡只做一件事——同時開始下載「畫面主程式」「這次要用的語言」「網址對應的那一頁」。
 * 三樣同時下載，比一個接一個快；這個檔案刻意不引用其他大的程式，讓下載越早開始越好。
 */
import "./app.css";
import { LOCALE_LOADERS, detectLocale } from "./i18n/detect.js";
import { PAGE_LOADERS, pageKeyForPath } from "./lib/pageLoaders.js";
import { staleBuild } from "./lib/stale.js";

LOCALE_LOADERS[detectLocale()]().catch(() => {});
// 網址是首頁時多半會跳到「總覽」（設定 → 一般 → 開啟 App 時），所以先下載總覽
PAGE_LOADERS[location.pathname === "/" ? "overview" : pageKeyForPath(location.pathname)]?.().catch(() => {});
import("./boot.js").catch(staleBuild);
