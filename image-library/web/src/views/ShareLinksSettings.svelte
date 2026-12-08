<script>
  /**
   * 設定 → 連線與系統 → 用 Wi-Fi 分享中的連結：看有哪些連結還能打開、被打開過幾次，可以一個一個或全部停止。
   * 連結只記在這台電腦的記憶體裡：到期、停止或結束 Re'memor 後就打不開。
   */
  import { Button, List, ListRow } from "../ui/index.js";
  import { api } from "../lib/api.js";
  import { toast } from "../lib/state.svelte.js";
  import { wifiShare } from "../lib/sharelink.svelte.js";
  import { t, formatNumber, formatDateTime, joinList } from "../i18n/index.svelte.js";

  let links = $state([]);
  const load = () => api("/api/share/links", { quiet: true }).then((d) => (links = d.links || [])).catch(() => {});
  $effect(() => {
    wifiShare.items; // 分享視窗關掉時重新整理
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  });
  async function stop(token) {
    try {
      await api("/api/share/revoke", { body: token ? { token } : { all: true } });
      toast(t("share.wifi.stopped"));
    } catch (e) {
      toast(e.message, "error");
    }
    load();
  }
  const title = (l) => joinList(l.names) + (l.count > l.names.length ? ` ${t("share.wifi.more", { n: formatNumber(l.count - l.names.length) })}` : "");
</script>

<List header={t("share.links.title")} footer={t("share.links.footer")}>
  {#each links as l (l.token)}
    <ListRow title={title(l)} subtitle={t("share.links.row", { n: formatNumber(l.count), time: formatDateTime(l.expires), visits: formatNumber(l.visits) })} icon="share">
      {#snippet trailing()}<Button size="small" variant="bordered" role="destructive" onclick={() => stop(l.token)}>{t("share.wifi.stop")}</Button>{/snippet}
    </ListRow>
  {:else}
    <ListRow title={t("share.links.empty")} />
  {/each}
  {#if links.length > 1}
    <div class="all"><Button size="small" variant="bordered" role="destructive" onclick={() => stop(null)}>{t("share.links.stopAll")}</Button></div>
  {/if}
</List>

<style>
  .all { display: flex; justify-content: flex-end; padding: var(--space-2) var(--space-3); }
</style>
