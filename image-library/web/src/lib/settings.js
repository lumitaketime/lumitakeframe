/**
 * 設定的分類、舊網址的對應，以及「搜尋設定」用的索引。
 * 設定頁（pages/Settings.svelte）、設定的側邊欄（shell/SettingsSidebar.svelte）、工具列的標題都用這一份。
 * 索引只記語言檔的鍵，顯示時再翻譯，所以中英文都搜得到。
 */

export const CATS = [
  { id: "general", icon: "gear", tint: "gray-1" },
  { id: "catalog", icon: "external-drive-fill", tint: "blue" },
  { id: "scan", icon: "clock", tint: "orange" },
  { id: "search", icon: "magnifyingglass", tint: "indigo" },
  { id: "ai", icon: "sparkles", tint: "purple" },
  { id: "classify", icon: "tag", tint: "green" },
  { id: "photos", icon: "photo", tint: "pink" },
  { id: "share", icon: "share", tint: "teal" },
  { id: "about", icon: "info", tint: "gray-1" },
];

/** AI 底下的分頁（網址的第三段）：第一個是預設 */
export const AI_TABS = ["models", "assistant", "photos", "docs", "advanced"];

/** 舊網址（改版前的設定分類，以及照片圖庫的設定）對到新的分類與分頁 */
export const OLD = {
  text: ["search", ""], assistant: ["ai", "assistant"], system: ["share", ""], phone: ["share", ""], storage: ["catalog", ""],
  advanced: ["ai", "advanced"], recog: ["photos", ""], faces: ["photos", ""], organize: ["photos", ""], rating: ["photos", ""],
  tools: ["photos", ""], library: ["photos", ""], look: ["photos", ""], features: ["photos", ""],
};
// 以前「照片」底下的分頁
const OLD_PHOTO = { ai: ["ai", "photos"], search: ["search", ""] };

/** 網址的第二、三段 → [分類, 分頁]；認不得就是 ["", ""] */
export function resolve(section = "", sub = "") {
  if (!section) return ["", ""];
  if (section === "photos" && OLD_PHOTO[sub]) return OLD_PHOTO[sub];
  if (CATS.some((c) => c.id === section)) return [section, section === "ai" && AI_TABS.includes(sub) ? sub : ""];
  return OLD[section] || ["", ""];
}
/** 網址的第二段 → 分類 id（側邊欄、工具列的標題用） */
export const resolveCat = (section, sub = "") => resolve(section, sub)[0];

/** 分類（與分頁）的網址 */
export const settingsPath = (cat, sub = "") => `/settings/${cat}${sub && sub !== AI_TABS[0] ? `/${sub}` : ""}`;

// 每個分類裡的段落與項目（語言檔的鍵）。AI 的項目依分頁分開。
const RAW = {
  general: ["set.general.ui", "set.general.language", "set.general.appearance", "set.general.onboarding", "set.general.version", "set.general.start",
    "set.general.startPage", "set.spotlight.title", "set.spotlight.toggle", "set.spotlight.internal", "set.spotlight.rebuild"],
  catalog: ["set.catalog.size", "set.catalog.db", "set.catalog.textIndex", "set.catalog.thumbs", "set.catalog.skip", "set.catalog.skipHidden",
    "set.catalog.skipSystem", "set.catalog.skipLibrary", "set.catalog.skipNoindex", "set.catalog.drives", "set.catalog.folder", "set.catalog.change",
    "set.backup.title", "set.backup.dir", "set.backup.auto", "set.backup.keep", "set.backup.now", "set.backup.clean", "set.backup.reset",
    "sync.title", "sync.password", "sync.folder", "sync.auto", "sync.now", "sync.export", "sync.import"],
  scan: ["set.scan.promise", "set.scan.readOnly", "set.scan.resume", "set.scan.when", "set.scan.onStart", "set.scan.autoContinue", "set.scan.parallel",
    "set.scan.autoText", "set.scan.awake", "set.scan.manual", "set.scan.compare", "set.scan.log"],
  search: ["set.lang.title", "set.lang.builtin", "set.text.status", "set.text.cloud", "set.text.indexSize", "set.text.formats", "set.ocr.title",
    "set.ocr.languages", "set.text.reset", "set.sem.title", "set.sem.toggle", "psearch.rewrite", "psearch.rewriteOn", "psearch.clip", "psearch.clipOn"],
  classify: ["cat.set.list", "cat.set.add", "cat.set.restore", "cat.look.title", "cat.set.title", "cat.choice.rules_auto", "cat.choice.ai_auto",
    "cat.choice.read_text", "cat.set.cloud", "rule.title", "prof.title"],
  photos: ["set.photos.show", "set.photos.pro", "plook.grid", "porg.rating", "porg.ratingBar", "porg.stack", "porg.stackOn", "porg.tools", "porg.dup",
    "porg.large", "pface.title", "pface.enabled", "pface.strict", "pface.models"],
  share: ["phone.title", "phone.allow", "share.links.title"],
  about: ["about.contact", "about.terms", "about.third", "about.tech"],
};
const AI = {
  models: ["aim.engine", "aim.using", "aim.role.assistant", "aim.role.vision", "aim.role.doc_fast", "aim.role.doc_embed", "aim.role.clip", "aim.role.face",
    "mf.title", "cmp.title", "aim.disk"],
  assistant: ["set.ai.where", "set.ai.apiSettings", "set.ai.think", "set.ai.perm", "set.ai.history"],
  photos: ["pai.progress", "pai.when", "pai.auto", "aip.how", "pai.detail", "pai.language", "pai.size", "aip.clear"],
  docs: ["und.settings", "und.auto"],
  advanced: ["padv.ollama", "padv.text", "padv.prompt", "aim.otherModel", "pai.embed", "padv.custom"],
};

export const INDEX = [
  ...Object.entries(RAW).flatMap(([cat, keys]) => keys.map((key) => ({ cat, sub: "", key }))),
  ...Object.entries(AI).flatMap(([sub, keys]) => keys.map((key) => ({ cat: "ai", sub, key }))),
];

/** 搜尋設定：分類名稱或項目名稱含有查詢字（不分大小寫）。t＝翻譯函式 */
export function searchSettings(query, t, limit = 30) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out = [];
  const seen = new Set();
  for (const c of CATS) {
    const label = t(`set.cat.${c.id}`);
    if (label.toLowerCase().includes(q)) {
      out.push({ cat: c.id, sub: "", label, pane: label, whole: true });
      seen.add(label);
    }
  }
  for (const e of INDEX) {
    const label = t(e.key);
    if (!label || label === e.key || label.includes("{") || seen.has(label) || !label.toLowerCase().includes(q)) continue;
    seen.add(label);
    out.push({ ...e, label, pane: t(`set.cat.${e.cat}`) + (e.sub ? ` › ${t(`set.ai.tab.${e.sub}`)}` : "") });
    if (out.length >= limit) break;
  }
  return out;
}
