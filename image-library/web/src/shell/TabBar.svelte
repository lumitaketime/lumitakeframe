<script>
  /**
   * 頁面上方的一排分段按鈕（照片、空間與重複共用）：整個 App 切換同一頁的不同內容，只用這一種樣式。
   * tabs：[{ value, label, href }]；按了就換網址（用 replace，不會一直堆上一頁）。
   */
  import { SegmentedControl } from "../ui/index.js";
  import { navigate } from "../lib/router.svelte.js";

  let { tabs = [], value = "", label = "" } = $props();
</script>

<nav class="tabbar" aria-label={label}>
  <SegmentedControl size="small" {value} ariaLabel={label} segments={tabs.map((x) => ({ value: x.value, label: x.label }))}
    onchange={(v) => { const x = tabs.find((y) => y.value === v); if (x) navigate(x.href, { replace: true }); }} />
</nav>

<style>
  .tabbar { flex: none; min-height: var(--control-large); display: flex; align-items: center; justify-content: center; padding: var(--space-1) var(--space-3);
    border-bottom: 1px solid var(--separator); overflow-x: auto; scrollbar-width: none; }
</style>
