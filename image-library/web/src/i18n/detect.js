/**
 * 決定這次要用哪一種語言，以及各語言檔在哪裡（不依賴其他程式，main.js 一開始就能用）。
 */
export const LOCALE_LOADERS = { "zh-Hant": () => import("./zh-Hant.js"), en: () => import("./en.js") };

export function detectLocale() {
  try {
    const saved = localStorage.getItem("locale");
    if (saved && LOCALE_LOADERS[saved]) return saved;
  } catch {
    /* 無法使用 localStorage 時依瀏覽器語言 */
  }
  const langs = typeof navigator !== "undefined" ? navigator.languages || [navigator.language] : [];
  for (const l of langs) {
    if (/^zh/i.test(l)) return "zh-Hant";
    if (/^en/i.test(l)) return "en";
  }
  return "zh-Hant";
}
