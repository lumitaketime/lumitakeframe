/**
 * 打開哪一頁才下載那一頁的程式（不是一開 App 就全部載入）。
 * 下載過的會記住，之後切換是立即的；App 第一次畫好後，趁空閒把其他頁面也先下載好，切換時不用等。
 */

class LazyComponent {
  comp = $state(null);
  #load;
  #promise = null;

  constructor(load) {
    this.#load = load;
  }

  /** 開始下載（重複呼叫只會下載一次）；回傳下載好的元件 */
  load() {
    this.#promise ??= this.#load().then(
      (m) => (this.comp = m.default),
      (e) => {
        this.#promise = null; // 下次再試
        throw e;
      },
    );
    return this.#promise;
  }
}

export const lazy = (load) => new LazyComponent(load);
export { staleBuild } from "./stale.js";

/** 趁空閒先下載其他頁面（一次一個，不搶目前畫面的網路與處理器） */
export function prefetch(entries) {
  const list = [...entries];
  const idle = typeof requestIdleCallback === "function" ? requestIdleCallback : (fn) => setTimeout(fn, 200);
  const next = () => {
    const entry = list.shift();
    if (!entry) return;
    idle(() => entry.load().catch(() => {}).finally(next));
  };
  setTimeout(next, 1500);
}
