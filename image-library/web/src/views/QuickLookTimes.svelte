<script>
  /**
   * 設定 → 關於 → 空白鍵預覽反應時間（只在 Mac App）：最近幾次按下空白鍵到快速查看出現、換到下一個檔案花了多久。
   * 用來實測「和 Finder 一樣快」；數字只在這次開著的 App 裡，不會存下來或傳出去。
   */
  import { List, ListRow } from "../ui/index.js";
  import { qlTimes } from "../lib/quicklook.svelte.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";

  const avg = (kind) => {
    const list = qlTimes.filter((x) => x.kind === kind);
    return list.length ? Math.round(list.reduce((s, x) => s + x.ms, 0) / list.length) : null;
  };
  const rows = $derived(["open", "follow"].map((kind) => ({ kind, avg: avg(kind), last: qlTimes.filter((x) => x.kind === kind).slice(0, 8) })));
</script>

<List header={t("ql.times.title")} footer={t("ql.times.footer")}>
  {#if !qlTimes.length}
    <ListRow title={t("ql.times.empty")} />
  {:else}
    {#each rows as r (r.kind)}
      {#if r.avg !== null}
        <ListRow title={t(`ql.times.${r.kind}`)} subtitle={r.last.map((x) => t("ql.times.ms", { ms: formatNumber(x.ms) })).join(" · ")}>
          {#snippet trailing()}<span class="avg mac-callout">{t("ql.times.avg", { ms: formatNumber(r.avg) })}</span>{/snippet}
        </ListRow>
      {/if}
    {/each}
  {/if}
</List>

<style>
  .avg { color: var(--label-secondary); white-space: nowrap; }
</style>
