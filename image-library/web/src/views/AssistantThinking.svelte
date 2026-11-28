<script>
  /**
   * 助理的思考過程（每則回答上面）：
   * - 回答中：一直看得到現在在做什麼（想要查什麼 → 查資料 → 思考 → 寫回答）、已經過了幾秒、每一步查到幾個，
   *   以及 AI 的思考內容（模型支援時，逐字出現）
   * - 開始寫回答後自動收起；答完變成一行「思考了 12 秒 · 查了 3 項資料」，點一下可以再打開
   * 對話紀錄裡的舊回答也看得到當時的步驟與思考內容。
   */
  import { Icon, ProgressIndicator } from "../ui/index.js";
  import { t, formatNumber } from "../i18n/index.svelte.js";

  let { m, label } = $props(); // label(step)：這一步的文字（由助理頁提供，和原本的步驟說明一致）

  let now = $state(Date.now());
  $effect(() => {
    if (!m.busy) return;
    const timer = setInterval(() => (now = Date.now()), 500);
    return () => clearInterval(timer);
  });
  const seconds = $derived(m.busy ? Math.max(0, Math.round((now - (m.started || now)) / 1000)) : Math.round(m.seconds || 0));
  const writing = $derived(!!m.content);
  // 打開或收起：本人按過就照本人的；否則回答中、還沒開始寫回答時打開
  let manual = $state(null);
  const open = $derived(manual ?? (m.busy && !writing));
  const searches = $derived(m.steps.length);
  const PHASE = { plan: "ai.think.plan", search: "ai.think.search", think: "ai.think.think", write: "ai.think.write" };
  const has = $derived(m.busy || searches || m.thinking);
  let box = $state();
  $effect(() => {
    m.thinking;
    if (open && m.busy && box) box.scrollTop = box.scrollHeight;
  });
</script>

{#if has}
  <div class="think" class:busy={m.busy}>
    <button type="button" class="head mac-callout" aria-expanded={open} onclick={() => (manual = !open)}>
      {#if m.busy}<ProgressIndicator kind="spinner" size="small" label={t(PHASE[m.phase] || "ai.thinking")} />
      {:else}<Icon name="sparkles" size={12} />{/if}
      <span class="what">
        {#if m.busy}{t(PHASE[m.phase] || "ai.thinking")}
        {:else if m.stopped}{t("ai.think.stopped", { s: formatNumber(seconds) })}
        {:else if seconds}{t("ai.think.done", { s: formatNumber(seconds) })}{:else}{t("ai.think.past")}{/if}
        {#if m.busy}<span class="secs">{t("ai.think.secs", { s: formatNumber(seconds) })}</span>{/if}
        {#if searches}<span class="secs">· {t("ai.think.steps", { n: formatNumber(searches) })}</span>{/if}
      </span>
      <Icon name="chevron-right" size={10} weight="semibold" class={open ? "chev open" : "chev"} />
    </button>
    {#if open}
      <div class="body">
        {#if searches}
          <ol class="steps mac-callout">
            {#each m.steps as s, j (j)}
              <li>
                {#if s.found == null && m.busy}<ProgressIndicator kind="spinner" size="small" label={label(s)} />
                {:else}<Icon name="checkmark" size={11} weight="semibold" class="ok" />{/if}
                <span>{label(s)}{#if s.found != null && s.found > 0}<span class="found"> · {t("ai.think.found", { n: formatNumber(s.found) })}</span>{/if}</span>
              </li>
            {/each}
          </ol>
        {/if}
        {#if m.thinking}
          <div class="thought mac-callout" bind:this={box}>{m.thinking}</div>
        {:else if m.busy && m.phase === "plan" && !searches}
          <p class="hint mac-caption-1">{t("ai.think.planHint")}</p>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .think { margin-bottom: var(--space-2); }
  .head { display: inline-flex; align-items: center; gap: var(--space-2); max-width: 100%; padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1); border: 0;
    border-radius: var(--radius-sm); background: none; color: var(--label-secondary); cursor: pointer; text-align: left; }
  .head:hover { background: var(--fill-quaternary); color: var(--label-primary); }
  .head > :global(svg:first-child) { color: var(--accent); }
  .what { min-width: 0; }
  .busy .what { color: var(--label-primary); }
  .secs { margin-left: var(--space-1); color: var(--label-tertiary); font-feature-settings: "tnum"; }
  .head :global(.chev) { flex: none; transition: transform var(--dur-quick) var(--ease-out); color: var(--label-tertiary); }
  .head :global(.chev.open) { transform: rotate(90deg); }
  .body { margin: var(--space-1) 0 0 var(--space-2); padding-left: var(--space-3); border-left: 2px solid var(--separator); display: flex; flex-direction: column; gap: var(--space-2); }
  .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); color: var(--label-secondary); }
  .steps li { display: flex; align-items: center; gap: var(--space-2); }
  .steps li > :global(.ok) { flex: none; color: var(--system-green); }
  .found { color: var(--label-tertiary); }
  .thought { max-height: calc(8 * 1.5em); overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--label-secondary); font-style: italic; }
  .hint { margin: 0; color: var(--label-tertiary); }
</style>
