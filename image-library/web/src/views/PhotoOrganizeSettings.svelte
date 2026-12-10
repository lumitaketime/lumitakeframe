<script>
  /**
   * 設定 → 照片 → 整理與疊放：星等列（打開「攝影師工具」才出現）、自動疊放（RAW＋JPEG、連拍），以及「空間與重複」裡照片工具的判定標準。
   * 星等、顏色標籤只存在目錄裡，不會改動硬碟上的檔案（核心原則七）；這些判斷全部在這台電腦上計算，不用 AI。
   */
  import { List, ListRow, PopUpButton, Toggle } from "../ui/index.js";
  import JobRows from "./JobRows.svelte";
  import { startJob } from "../data/photoSettings.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";
  import { refresh, toast } from "../lib/state.svelte.js";

  let { settings, set } = $props();

  async function stacks() {
    try {
      await startJob("stacks");
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const opts = (pairs) => pairs.map(([value, key]) => ({ value: String(value), label: t(key) }));
</script>

{#if settings}
  {#if settings.pro_tools}
    <List header={t("porg.rating")} footer={t("porg.ratingFooter")}>
      <ListRow title={t("porg.ratingBar")} subtitle={t("porg.ratingBarHint")}>
        {#snippet trailing()}<Toggle checked={!!settings.viewer_rating_bar} onchange={(v) => set("viewer_rating_bar", v ? 1 : 0)} aria-label={t("porg.ratingBar")} />{/snippet}
      </ListRow>
    </List>
  {/if}

  <List header={t("porg.stack")} footer={t("porg.stackFooter")}>
    <ListRow title={t("porg.stackOn")} subtitle={t("porg.stackHint")}>
      {#snippet trailing()}<Toggle checked={!!settings.stack_enabled} onchange={async (v) => { await set("stack_enabled", v ? 1 : 0); stacks(); }} aria-label={t("porg.stackOn")} />{/snippet}
    </ListRow>
    <ListRow title={t("porg.burst")}>
      {#snippet trailing()}<PopUpButton value={String(settings.burst_seconds)} onchange={async (v) => { await set("burst_seconds", Number(v)); stacks(); }}
        options={opts([[1, "porg.burst.1"], [2, "porg.burst.2"], [3, "porg.burst.3"]])} />{/snippet}
    </ListRow>
    <JobRows kinds={["stacks"]} />
  </List>

  <List header={t("porg.tools")} footer={t("porg.toolsFooter")}>
    <ListRow title={t("porg.dup")} subtitle={t("porg.dupHint")}>
      {#snippet trailing()}<PopUpButton value={String(settings.dup_threshold)} onchange={(v) => set("dup_threshold", Number(v))}
        options={opts([[3, "porg.dup.strict"], [6, "porg.dup.normal"], [10, "porg.dup.loose"]])} />{/snippet}
    </ListRow>
    <ListRow title={t("porg.png")} subtitle={t("porg.pngHint")}>
      {#snippet trailing()}<Toggle checked={!!settings.screen_png_rule} onchange={(v) => set("screen_png_rule", v ? 1 : 0)} aria-label={t("porg.png")} />{/snippet}
    </ListRow>
    <ListRow title={t("porg.large")}>
      {#snippet trailing()}<PopUpButton value={String(settings.large_files_limit)} onchange={(v) => set("large_files_limit", Number(v))}
        options={[100, 200, 500, 1000].map((n) => ({ value: String(n), label: t("porg.largeN", { n: formatNumber(n) }) }))} />{/snippet}
    </ListRow>
  </List>
{/if}
