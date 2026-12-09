<script>
  /**
   * 顯示一個「用到才下載」的元件：<Lazy page={PAGES.overview} 其他屬性… />。
   * 下載過的立即顯示；第一次要等下載（本機通常只要幾毫秒），期間不畫任何東西，避免閃一下。
   * 下載失敗多半是 App 剛更新，自動重新整理一次。
   */
  import { staleBuild } from "../lib/lazy.svelte.js";

  let { page, ...rest } = $props();

  $effect.pre(() => {
    if (!page.comp) page.load().catch(staleBuild);
  });
</script>

{#if page.comp}
  {@const Comp = page.comp}
  <Comp {...rest} />
{/if}
