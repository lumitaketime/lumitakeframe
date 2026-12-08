import { formatBytes, formatDateTime, formatNumber, formatMonth, formatDay } from "../i18n/index.svelte.js";

export function parseLocal(iso) {
  if (!iso) return null;
  const [d, t = "00:00:00"] = iso.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [hh, mm, ss] = t.split(":").map(Number);
  return new Date(y, (m || 1) - 1, day || 1, hh || 0, mm || 0, ss || 0);
}

/** 月份標題：2024年3月／March 2024（日期不明時顯示「日期不明」） */
export function monthLabel(month) {
  return formatMonth(month === "0000-00" ? "" : month);
}

/** 某一天：月份標題已有年份，這裡只顯示月日與星期 */
export function dayLabel(iso) {
  return formatDay(parseLocal(iso) || NaN);
}

export function dateTime(iso, tz) {
  const d = parseLocal(iso);
  if (!d) return "";
  return `${formatDateTime(d)}${tz ? ` (UTC${tz})` : ""}`;
}

export function duration(sec) {
  if (!sec && sec !== 0) return "";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** 大小：KB、MB、GB、TB，最多一位小數（依語系格式化） */
export function bytes(n) {
  return formatBytes(n);
}

export function shutter(t) {
  if (!t) return "";
  if (t >= 1) return `${Math.round(t * 10) / 10}″`;
  return `1/${Math.round(1 / t)}`;
}

export function count(n) {
  return formatNumber(n);
}

/** 顏色標籤用設計系統的系統色（跟著四個主題變化） */
export const LABEL_COLORS = {
  red: "var(--system-red)",
  yellow: "var(--system-yellow)",
  green: "var(--system-green)",
  blue: "var(--system-blue)",
  purple: "var(--system-purple)",
};
export const LABEL_KEYS = ["red", "yellow", "green", "blue", "purple"];

/** 完整日期（浮出的日期提示用）：2024年6月25日 週二／Tue, June 25, 2024 */
export function fullDayLabel(iso) {
  return formatDay(parseLocal(iso) || NaN, true);
}
