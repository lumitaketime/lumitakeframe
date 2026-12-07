/**
 * 檢視的偏好：每個位置記住上次用的檢視模式；縮圖大小、排序、列表的欄位與欄寬是全域的。
 * 只存在這台裝置的瀏覽器裡。
 */
function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 只影響這次 */
  }
}

/** 五種檢視；直欄、樹狀、佔比只有在「資料夾」裡才有意義（類型與標籤是跨硬碟的平面清單） */
export const VIEWS = ["icons", "list", "columns", "tree", "treemap"];
export const FLAT_VIEWS = ["icons", "list"];
export const ALL_VIEWS = VIEWS;
export const ICON_MIN = 64;
export const ICON_MAX = 256;
export const COLUMNS = ["name", "size", "kind", "mtime", "drive"];
const WIDTHS = { size: 90, kind: 110, mtime: 120, drive: 220 };

export const prefs = $state({
  views: read("view.byPlace", {}), // 位置 → 檢視模式
  last: read("view.last", "list"),
  iconSize: Math.min(ICON_MAX, Math.max(ICON_MIN, read("view.iconSize", 112))),
  sort: read("view.sort", "name"),
  group: read("view.group", "none"),
  treeStyle: read("view.treeStyle", "graph") === "list" ? "list" : "graph", // 樹狀檢視：節點連線圖或縮排清單 // 分組方式（只用在圖像與列表）
  desc: read("view.desc", false),
  hidden: read("view.hiddenColumns", []), // 不顯示的欄位
  widths: { ...WIDTHS, ...read("view.widths", {}) },
  columnWidth: Math.min(480, Math.max(160, read("view.columnWidth", 220))), // 直欄檢視每一欄的寬度
  chart: read("view.chart", "treemap") === "sunburst" ? "sunburst" : "treemap", // 佔比檢視：方塊圖或環狀圖
});

const allowed = (place) => (place.startsWith("folder:") ? VIEWS : FLAT_VIEWS);
export const viewsFor = allowed;
/** 還沒自己選過檢視的位置：照片多的資料夾建議用圖像（Browse 讀到第一段後填進來；只放在記憶體） */
export const suggested = $state({});
/** 幾個固定位置的預設：照片、影片直接看縮圖；「大檔案」看列表（看得到大小） */
const DEFAULT_VIEW = { "kind:photo": "icons", "kind:video": "icons", "kind:all": "list" };
export function viewFor(place) {
  const ok = allowed(place);
  if (ok.includes(prefs.views[place])) return prefs.views[place];
  if (ok.includes(suggested[place])) return suggested[place];
  if (ok.includes(DEFAULT_VIEW[place])) return DEFAULT_VIEW[place];
  return ok.includes(prefs.last) ? prefs.last : "list";
}
export function setView(place, view) {
  if (!allowed(place).includes(view)) return;
  prefs.views[place] = view;
  prefs.last = view;
  const keys = Object.keys(prefs.views);
  if (keys.length > 500) delete prefs.views[keys[0]]; // 只記最近的五百個位置
  save("view.byPlace", prefs.views);
  save("view.last", view);
}
export function setIconSize(px) {
  prefs.iconSize = Math.round(Math.min(ICON_MAX, Math.max(ICON_MIN, px)));
  save("view.iconSize", prefs.iconSize);
}
/** 工具列「排序方式」選單裡的選項（列表的欄位標題只有其中四種） */
export const SORTS = ["name", "kind", "mtime", "created", "added", "size", "label"];
/** 分組方式（像 Finder）：none 是不分組 */
export const GROUPS = ["none", "kind", "mtime", "created", "added", "size", "name", "label"];
export function setGroup(key) {
  if (!GROUPS.includes(key)) return;
  prefs.group = key;
  save("view.group", key);
}
/** 從選單選排序方式：選同一個不變，換一個時大小與日期預設由大到小、由新到舊 */
export function chooseSort(key) {
  if (!SORTS.includes(key) || prefs.sort === key) return;
  prefs.sort = key;
  prefs.desc = ["size", "mtime", "created", "added"].includes(key);
  save("view.sort", prefs.sort);
  save("view.desc", prefs.desc);
}
export function setDesc(desc) {
  prefs.desc = !!desc;
  save("view.desc", prefs.desc);
}
export function setSort(column) {
  if (prefs.sort === column) prefs.desc = !prefs.desc;
  else {
    prefs.sort = column;
    prefs.desc = column === "size" || column === "mtime"; // 大小與日期預設由大到小、由新到舊
  }
  save("view.sort", prefs.sort);
  save("view.desc", prefs.desc);
}
export function toggleColumn(column) {
  if (column === "name") return;
  prefs.hidden = prefs.hidden.includes(column) ? prefs.hidden.filter((c) => c !== column) : [...prefs.hidden, column];
  save("view.hiddenColumns", prefs.hidden);
}
export function setWidth(column, px) {
  prefs.widths[column] = Math.round(Math.min(400, Math.max(60, px)));
  save("view.widths", prefs.widths);
}
export function setColumnWidth(px) {
  prefs.columnWidth = Math.round(Math.min(480, Math.max(160, px)));
  save("view.columnWidth", prefs.columnWidth);
}
export function setChart(kind) {
  prefs.chart = kind === "sunburst" ? "sunburst" : "treemap";
  save("view.chart", prefs.chart);
}
export function setTreeStyle(style) {
  prefs.treeStyle = style === "list" ? "list" : "graph";
  save("view.treeStyle", prefs.treeStyle);
}
