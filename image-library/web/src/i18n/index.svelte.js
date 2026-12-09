/**
 * 介面語言：文字放在語言檔（每種語言一個檔案），程式裡用 t("鍵名") 取用，不直接寫中文。
 * 數量、大小、日期用語系格式化，不用字串拼接。預設提供繁體中文與英文；其他語言之後以語言包加入。
 */
// 只下載用到的那一種語言（切換語言時才下載另一種）；main.js 等語言檔到了才開始畫畫面
import { LOCALE_LOADERS as LOADERS, detectLocale as detect } from "./detect.js";

const PACKS = {};
export const LOCALES = [
  { id: "zh-Hant", label: "繁體中文", intl: "zh-TW" },
  { id: "en", label: "English", intl: "en-US" },
];

export const i18n = $state({ locale: detect() });

/** 下載某種語言的文字（已經下載過就直接回傳） */
export async function loadLocale(id) {
  if (!PACKS[id]) PACKS[id] = (await LOADERS[id]()).default;
  return PACKS[id];
}

/** 一開 App 要用的語言：main.js 等它下載好才開始畫畫面 */
export const localeReady = loadLocale(i18n.locale);

export async function setLocale(id) {
  if (!LOADERS[id]) return;
  await loadLocale(id);
  i18n.locale = id;
  try {
    localStorage.setItem("locale", id);
  } catch {
    /* 只影響這次 */
  }
  if (typeof document !== "undefined") document.documentElement.lang = id;
}

const intlTag = () => LOCALES.find((l) => l.id === i18n.locale)?.intl || "zh-TW";

/** 取介面文字；找不到時顯示鍵名（方便發現漏掉的字；建置檢查會確認兩種語言的鍵一致）。 */
export function t(key, params) {
  const text = PACKS[i18n.locale]?.[key] ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : text;
}

/** 數量：1,284 */
export function formatNumber(n, options) {
  return new Intl.NumberFormat(intlTag(), options).format(n || 0);
}

/** 大小：KB、MB、GB、TB，最多一位小數 */
export function formatBytes(n) {
  if (!n) return "";
  const units = [["TB", 1e12], ["GB", 1e9], ["MB", 1e6]];
  for (const [unit, size] of units) {
    if (n >= size) return `${formatNumber(n / size, { maximumFractionDigits: 1 })} ${unit}`;
  }
  return `${formatNumber(Math.max(1, Math.round(n / 1e3)))} KB`;
}

/** 日期：2026/11/10（依語系）；date 可以是 Date 或秒數 */
export function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date * 1000);
  if (isNaN(d)) return "";
  return new Intl.DateTimeFormat(intlTag(), { year: "numeric", month: "numeric", day: "numeric" }).format(d);
}

/** 日期與時間：2026/11/10 週二 14:20 */
export function formatDateTime(date) {
  const d = date instanceof Date ? date : new Date(date * 1000);
  if (isNaN(d)) return "";
  const tag = intlTag();
  const day = new Intl.DateTimeFormat(tag, { weekday: "short" }).format(d);
  const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return `${formatDate(d)} ${day} ${time}`;
}

/** 一段時間的粗略說法：「不到 1 分鐘」「約 25 分鐘」「約 3 小時」「約 2.5 天」 */
export function formatDuration(sec) {
  if (sec === null || sec === undefined || !isFinite(sec) || sec < 0) return "";
  if (sec < 50) return t("time.underMinute");
  const min = Math.round(sec / 60);
  if (min < 60) return t("time.minutes", { n: formatNumber(min) });
  const hours = min / 60;
  if (hours < 24) return t("time.hours", { n: formatNumber(hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours)) });
  return t("time.days", { n: formatNumber(Math.round((hours / 24) * 10) / 10) });
}

/** 一串名稱：「甲、乙、丙」／"A, B, C"（分隔符號依語言） */
export function joinList(items) {
  return (items || []).filter((x) => x !== null && x !== undefined && x !== "").join(t("common.listSep"));
}

/** 加上引號：「名稱」／“name” */
export function quote(s) {
  return t("common.quoted", { s });
}

/** 括號附註：名稱（說明）／name (note) */
export function paren(s) {
  return t("common.paren", { s });
}

/** 標題接說明：甲：乙／A: B */
export function colon(a, b) {
  return t("common.colon", { a, b });
}

/** 月份：2024年3月／March 2024；month 是「YYYY-MM」 */
export function formatMonth(month) {
  const [y, m] = String(month || "").split("-").map(Number);
  if (!y || !m) return t("format.dateUnknown");
  return new Intl.DateTimeFormat(intlTag(), { year: "numeric", month: "long" }).format(new Date(y, m - 1, 1));
}

/** 某一天（含星期）：3月5日 週二／Tue, Mar 5；withYear 時加上年份 */
export function formatDay(date, withYear = false) {
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d)) return t("format.dateUnknown");
  const opts = { month: "long", day: "numeric", weekday: "short" };
  if (withYear) opts.year = "numeric";
  return new Intl.DateTimeFormat(intlTag(), opts).format(d);
}

/** 星期幾的簡稱：1＝星期一 … 7＝星期日（「一」／Mon） */
export function formatWeekday(isoDay) {
  // 2024 年 1 月 1 日是星期一
  return new Intl.DateTimeFormat(intlTag(), { weekday: i18n.locale === "zh-Hant" ? "narrow" : "short" }).format(new Date(2024, 0, Number(isoDay)));
}

/** 語言檔裡有這個鍵就用，沒有就用 fallback（例如引擎提供的模型說明） */
export function tOr(key, fallback, params) {
  const has = key in (PACKS[i18n.locale] || {});
  return has ? t(key, params) : fallback;
}
