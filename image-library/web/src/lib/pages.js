/**
 * 每一頁的程式分開下載：打開哪一頁才下載哪一頁（見 lib/lazy.svelte.js、lib/pageLoaders.js）。
 */
import { lazy } from "./lazy.svelte.js";
import { PAGE_LOADERS } from "./pageLoaders.js";

export const PAGES = Object.fromEntries(Object.entries(PAGE_LOADERS).map(([k, load]) => [k, lazy(load)]));

/** 不是每次都會出現的大型畫面：看照片、首次使用說明、自動分類的詢問 */
export const PANELS = {
  viewer: lazy(() => import("../components/Viewer.svelte")),
  onboarding: lazy(() => import("../components/Onboarding.svelte")),
  classifyConsent: lazy(() => import("../components/ClassifyConsent.svelte")),
};
