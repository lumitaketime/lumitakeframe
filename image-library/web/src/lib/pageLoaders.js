/**
 * 每一頁的程式在哪裡（不依賴其他程式）：main.js 一開始就先下載「網址對應的那一頁」，
 * App.svelte 透過 lib/pages.js 用同一張表，同一頁不會下載兩次。
 */
export const PAGE_LOADERS = {
  timeline: () => import("../pages/Timeline.svelte"),
  find: () => import("../pages/Find.svelte"),
  assistant: () => import("../pages/Assistant.svelte"),
  browse: () => import("../pages/Browse.svelte"),
  insights: () => import("../pages/Insights.svelte"),
  categoryReview: () => import("../pages/CategoryReview.svelte"),
  overview: () => import("../pages/Overview.svelte"),
  inbox: () => import("../pages/Inbox.svelte"),
  drives: () => import("../pages/Drives.svelte"),
  retire: () => import("../pages/Retire.svelte"),
  smartAlbum: () => import("../pages/SmartAlbum.svelte"),
  similar: () => import("../pages/Duplicates.svelte"),
  dupes: () => import("../pages/Dupes.svelte"),
  activity: () => import("../pages/Activity.svelte"),
  pending: () => import("../pages/Pending.svelte"),
  album: () => import("../pages/Album.svelte"),
  albums: () => import("../pages/Albums.svelte"),
  person: () => import("../pages/Person.svelte"),
  people: () => import("../pages/People.svelte"),
  settings: () => import("../pages/Settings.svelte"),
  viewer: () => import("../components/Viewer.svelte"),
  onboarding: () => import("../components/Onboarding.svelte"),
  classifyConsent: () => import("../components/ClassifyConsent.svelte"),
};

/** 網址對應哪一頁（只用來提早下載；真正顯示哪一頁由 App.svelte 決定） */
export function pageKeyForPath(pathname) {
  const [first = "", second] = pathname.split("/").filter(Boolean);
  if (["", "welcome", "favorites", "videos", "screenshots"].includes(first)) return "timeline";
  if (["folders", "label", "kind"].includes(first)) return "browse";
  if (first === "category") return !second ? "insights" : second === "review" ? "categoryReview" : "browse";
  if (first === "duplicates") return "dupes";
  if (first === "albums") return second === "smart" ? "smartAlbum" : second ? "album" : "albums";
  if (first === "people") return second ? "person" : "people";
  return first in PAGE_LOADERS ? first : null;
}
