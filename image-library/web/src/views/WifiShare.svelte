<script>
  /**
   * 用 Wi-Fi 連結分享：先選連結有效多久，建立後顯示 QR code 與連結。
   * 同一個 Wi-Fi 的手機、平板、電腦用瀏覽器打開就能看、下載；到期、按「停止分享」或結束 Re'memor 後就打不開。
   */
  import { Button, SegmentedControl } from "../ui/index.js";
  import { api } from "../lib/api.js";
  import { toast } from "../lib/state.svelte.js";
  import { wifiShare, closeWifiShare } from "../lib/sharelink.svelte.js";
  import { t, formatNumber, formatBytes, formatDateTime } from "../i18n/index.svelte.js";

  const items = $derived(wifiShare.items || []);
  const bytes = $derived(items.reduce((s, it) => s + (it.size || 0), 0));
  let hours = $state(1);
  let busy = $state(false);
  let link = $state(null);
  let card = $state();

  // 換了要分享的檔案：回到第一步
  $effect(() => {
    wifiShare.items;
    link = null;
    busy = false;
    hours = 1;
  });
  $effect(() => {
    if (card) card.querySelector("[data-default]")?.focus();
  });

  const names = $derived(items.slice(0, 3).map((it) => it.name).join(t("common.listSep")) + (items.length > 3 ? ` ${t("share.wifi.more", { n: formatNumber(items.length - 3) })}` : ""));

  async function create() {
    busy = true;
    try {
      link = await api("/api/share/links", { body: { items: items.map((it) => ({ root_id: it.root_id, path: it.path })), hours } });
      if (!link.url) toast(t("share.wifi.noLan"), "error");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      busy = false;
    }
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link.url);
      toast(t("share.wifi.linkCopied"));
    } catch {
      toast(link.url);
    }
  }
  async function stop() {
    try {
      await api("/api/share/revoke", { body: { token: link.token } });
      toast(t("share.wifi.stopped"));
    } catch (e) {
      toast(e.message, "error");
    }
    closeWifiShare();
  }
  function onkeydown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeWifiShare(); // 關掉視窗；已經建立的連結繼續有效（到「設定」可以停止）
    }
  }
</script>

{#if wifiShare.items}
  <div class="backdrop">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div bind:this={card} role="dialog" tabindex="-1" aria-modal="true" aria-label={t("share.wifi.title")} class="lg-sheet lg-sheet-mac card" {onkeydown}>
      <div class="lg-sheet-mac-title mac-title-3">{t("share.wifi.title")}</div>
      <div class="body">
        <p class="what mac-body"><b>{t("share.wifi.summary", { n: formatNumber(items.length), size: formatBytes(bytes) })}</b><span class="names">{names}</span></p>
        {#if !link}
          <div class="field">
            <span class="mac-callout">{t("share.wifi.hours")}</span>
            <SegmentedControl value={hours} onchange={(v) => (hours = v)} ariaLabel={t("share.wifi.hours")}
              segments={[{ value: 1, label: t("share.wifi.h1") }, { value: 24, label: t("share.wifi.h24") }]} />
          </div>
          <p class="hint mac-callout">{t("share.wifi.how")}</p>
        {:else}
          <div class="ready">
            <!-- QR code 是引擎產生的 SVG（只有方塊，沒有外部內容） -->
            {#if link.qr}<div class="qr">{@html link.qr}</div>{/if}
            <div class="info">
              <p class="mac-callout">{t("share.wifi.scan")}</p>
              {#if link.url}<p class="url"><code>{link.url}</code></p>{/if}
              <div class="row">
                <Button size="small" variant="bordered" disabled={!link.url} onclick={copyLink}>{t("share.wifi.copyLink")}</Button>
                <Button size="small" variant="bordered" role="destructive" onclick={stop}>{t("share.wifi.stop")}</Button>
              </div>
              <p class="sub mac-caption-1">{t("share.wifi.until", { time: formatDateTime(link.expires) })}</p>
            </div>
          </div>
          {#if link.skipped || link.folders}<p class="warn mac-callout">{t("share.wifi.skipped", { n: formatNumber(link.skipped + link.folders) })}</p>{/if}
          <p class="hint mac-callout">{t("share.wifi.keep")}</p>
        {/if}
      </div>
      <div class="lg-sheet-mac-actions">
        {#if !link}
          <Button platform="mac" variant="bordered" role="cancel" onclick={closeWifiShare}>{t("common.cancel")}</Button>
          <Button platform="mac" variant="borderedProminent" loading={busy} data-default onclick={create}>{t("share.wifi.create")}</Button>
        {:else}
          <Button platform="mac" variant="borderedProminent" data-default onclick={closeWifiShare}>{t("common.done")}</Button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 320; display: flex; align-items: center; justify-content: center; background: var(--media-scrim-light); padding: var(--space-4); }
  .card { width: min(520px, 100%); max-height: calc(100vh - 2 * var(--space-4)); }
  .body { display: flex; flex-direction: column; gap: var(--space-3); overflow: auto; min-height: 0; }
  p { margin: 0; }
  .what { display: flex; flex-direction: column; gap: var(--space-1); }
  .names { color: var(--label-secondary); overflow-wrap: anywhere; }
  .field { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
  .hint, .sub { color: var(--label-secondary); }
  .warn { color: var(--system-orange); }
  .ready { display: flex; gap: var(--space-4); align-items: center; flex-wrap: wrap; }
  .qr { width: 160px; flex: none; background: white; padding: var(--space-2); border-radius: var(--radius-sm); }
  .qr :global(svg) { display: block; width: 100%; height: auto; }
  .info { flex: 1; min-width: 200px; display: flex; flex-direction: column; gap: var(--space-2); }
  .url code { user-select: all; overflow-wrap: anywhere; }
  .row { display: flex; gap: var(--space-2); flex-wrap: wrap; }
</style>
