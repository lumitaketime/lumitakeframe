<script>
  /** 設定 → 照片 → 外觀：照片格子要依照片比例，還是裁成正方形。手機螢幕較窄，一律用正方形。 */
  import { List, ListRow } from "../ui/index.js";
  import { t } from "../i18n/index.svelte.js";
  import { refresh } from "../lib/state.svelte.js";

  let { settings, set } = $props();

  async function pick(v) {
    await set("grid_style", v);
    refresh();
  }
</script>

{#if settings}
  <List header={t("plook.grid")} footer={t("plook.gridFooter")}>
    {#each ["aspect", "square"] as v (v)}
      <ListRow title={t(`plook.${v}`)} subtitle={t(`plook.${v}Hint`)} accessory={(settings.grid_style || "aspect") === v ? "checkmark" : "none"}
        onclick={() => pick(v)} />
    {/each}
  </List>
{/if}
