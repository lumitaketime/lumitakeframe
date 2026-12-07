import { api } from "./api.js";
import { app, refresh, selection, showDialog, toast } from "./state.svelte.js";
import { t, formatNumber } from "../i18n/index.svelte.js";

export function confirm(title, message, { ok = "", danger = false, cancel = undefined } = {}) {
  return showDialog("confirm", { title, message, ok: ok || t("common.ok"), danger, cancel });
}

export async function setFavorite(ids, on) {
  await api("/api/assets/bulk", { body: { ids, action: on ? "favorite" : "unfavorite" } });
  const n = formatNumber(ids.length);
  toast(on ? (ids.length > 1 ? t("act.favAddedN", { n }) : t("act.favAdded")) : (ids.length > 1 ? t("act.favRemovedN", { n }) : t("act.favRemoved")));
  refresh();
}

export async function addToAlbum(ids) {
  const choice = await showDialog("album", { count: ids.length });
  if (!choice) return null;
  const res = await api("/api/assets/bulk", {
    body: { ids, action: "add_to_album", album_id: choice.id || undefined, name: choice.name },
  });
  toast(t("act.addedToAlbum", { name: choice.name }));
  refresh();
  return res.album_id;
}

export async function removeFromAlbum(albumId, ids) {
  await api("/api/assets/bulk", { body: { ids, action: "remove_from_album", album_id: albumId } });
  toast(t("act.removedFromAlbum", { n: formatNumber(ids.length) }));
  refresh();
}

/** 移到垃圾桶：一定先問本人（核心原則一），清空垃圾桶前都可以還原 */
export async function trashAssets(ids) {
  const ok = await confirm(t("act.trashTitle"), t("act.trashMessage", { n: formatNumber(ids.length) }), { ok: t("act.trashOk"), danger: true });
  if (!ok) return [];
  const res = await api("/api/assets/bulk", { body: { ids, action: "trash" } });
  if (res.errors?.length) toast(t("act.trashErrors", { n: formatNumber(res.errors.length), error: res.errors[0] }), "error", 6000);
  else toast(t("act.trashed", { n: formatNumber(res.done) }));
  for (const id of res.ids || []) selection.delete(id);
  refresh();
  return res.ids || [];
}

export async function analyzeAssets(ids, redo = true) {
  await api("/api/assets/bulk", { body: { ids, action: "analyze", redo } });
  toast(t("act.analyzeQueued", { n: formatNumber(ids.length) }));
}

export async function reveal(id, mode = "reveal") {
  try {
    await api(`/api/assets/${id}/reveal`, { body: { mode } });
    if (!app.server?.local) toast(t("act.openedOnMac"));
  } catch (e) {
    toast(e.message, "error");
  }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t("act.copied"));
  } catch {
    showDialog("confirm", { title: t("act.copyTitle"), message: text, ok: t("common.close"), noCancel: true });
  }
}
