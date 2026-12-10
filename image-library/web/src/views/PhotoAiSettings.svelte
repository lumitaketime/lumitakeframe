<script>
  /**
   * 設定 → AI → 照片描述：照片的 AI 描述（看照片的模型在這台電腦上執行，照片不上傳）。
   * - 進度：照片、已分析、待分析、失敗；正在做的工作；開始分析、用一張照片試試看
   * - 什麼時候分析：隨時、依排程（星期、時段、接電源、閒置、電量）、每次先問
   * - 描述的方式：詳細或快速、用哪種語言、照片縮到多大再看（用哪個模型在「AI → 模型」裡選）
   * - 清除某顆硬碟的 AI 描述（重新描述用）：本人自己加的關鍵字、備註、星等不受影響
   * AI 的描述只是建議，本人可以修正（核心原則八）。
   */
  import { Button, List, ListRow, PopUpButton, RadioGroup, SegmentedControl, Toggle } from "../ui/index.js";
  import JobRows from "./JobRows.svelte";
  import { api } from "../lib/api.js";
  import { loadSchedule, startJob, testPhotoAi } from "../data/photoSettings.js";
  import { t, formatNumber, formatWeekday, joinList } from "../i18n/index.svelte.js";
  import { app, refresh, toast } from "../lib/state.svelte.js";
  import { confirm } from "../lib/actions.js";

  let { settings, set } = $props();

  const s = $derived(app.server);
  let schedule = $state(null);
  let drives = $state([]); // 每顆硬碟有幾張照片已經有 AI 描述
  const loadDrives = () => api("/api/storage/analysis", { quiet: true }).then((d) => (drives = d)).catch(() => {});
  $effect(() => {
    app.refreshKey;
    loadSchedule().then((d) => (schedule = d)).catch(() => {});
    loadDrives();
  });

  async function run(kind, extra = {}, message = "") {
    try {
      await startJob(kind, extra);
      if (message) toast(message);
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  // ---- 進度與試試看 ----
  const stats = $derived(s?.stats || {});
  const aiRunning = $derived((s?.jobs?.active || []).some((j) => j.kind === "analyze"));
  let testing = $state(false);
  let result = $state(null);
  async function test() {
    testing = true;
    result = null;
    try {
      result = await testPhotoAi();
    } catch (e) {
      result = { ok: false, error: e.message };
    } finally {
      testing = false;
    }
  }

  // ---- 什麼時候分析 ----
  const sched = $derived({
    mode: schedule?.mode || "always", days: settings?.schedule_days || "1234567",
    start: settings?.schedule_start || "22:00", end: settings?.schedule_end || "07:00",
    ac: !!settings?.schedule_ac, idle: Number(settings?.schedule_idle || 0), battery: Number(settings?.schedule_battery || 0),
  });
  async function saveSched(values) {
    for (const [k, v] of Object.entries(values)) await set(k, v);
    loadSchedule().then((d) => (schedule = d)).catch(() => {});
  }
  async function setMode(mode) {
    const extra = {};
    // 從舊版的「只在夜間／接電源」切換過來時，把原本的時段帶進新排程
    if (mode === "schedule" && ["ac", "night", "ac_night"].includes(settings.analyze_schedule) && schedule) {
      Object.assign(extra, { schedule_start: schedule.start, schedule_end: schedule.end, schedule_ac: schedule.ac ? 1 : 0 });
    }
    await saveSched({ analyze_schedule: mode, ...extra });
    toast(t(`pai.when.set.${mode}`));
  }
  function toggleDay(d) {
    const days = new Set(sched.days.split(""));
    days.has(String(d)) ? days.delete(String(d)) : days.add(String(d));
    if (!days.size) {
      toast(t("pai.when.oneDay"));
      return;
    }
    saveSched({ schedule_days: [...days].sort().join("") });
  }
  const DAYS = [1, 2, 3, 4, 5, 6, 7];
  const daysText = (days) => days === "1234567" ? t("pai.when.everyDay") : days === "12345" ? t("pai.when.weekdays") : days === "67" ? t("pai.when.weekend")
    : joinList([...days].sort().map((d) => formatWeekday(d)));
  const summary = $derived.by(() => {
    if (sched.mode !== "schedule") return t(`pai.when.sum.${sched.mode}`);
    const time = sched.start === sched.end ? t("pai.when.allDay") : `${sched.start}–${sched.end}`;
    const conds = [sched.ac && t("pai.when.c.ac"), sched.battery && t("pai.when.c.battery", { pct: sched.battery }),
      sched.idle && t("pai.when.c.idle", { min: sched.idle })].filter(Boolean);
    return conds.length ? t("pai.when.sumCond", { days: daysText(sched.days), time, conds: joinList(conds) })
      : t("pai.when.sumPlain", { days: daysText(sched.days), time });
  });
  const nowText = $derived(!schedule || sched.mode !== "schedule" ? "" : schedule.ok ? t("pai.when.nowOk")
    : t(`pai.when.block.${schedule.code || "window"}`, schedule.params || {}));

  // ---- 清除某顆硬碟的 AI 描述（照片回到「待分析」；本人加的關鍵字與備註另外存，不受影響） ----
  async function clearDrive(d) {
    if (!(await confirm(t("stor.clearTitle", { name: d.name }), t("stor.clearMsg", { n: formatNumber(d.analyzed) }), { ok: t("stor.clearOk"), danger: true }))) return;
    try {
      const res = await api("/api/storage/clear-analysis", { body: { root_id: d.id } });
      toast(t("stor.cleared", { n: formatNumber(res.cleared) }));
      loadDrives();
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  }
</script>

{#if settings}
  <List header={t("pai.progress")} footer={t("pai.progressFooter")}>
    <ListRow title={t("pai.stat.photos")} detail={formatNumber(stats.photos)} />
    {#if stats.videos}<ListRow title={t("pai.stat.videos")} detail={formatNumber(stats.videos)} />{/if}
    <ListRow title={t("pai.stat.analyzed")} detail={formatNumber(stats.analyzed)} />
    <ListRow title={t("pai.stat.pending")} detail={formatNumber(stats.pending)} />
    {#if stats.failed}<ListRow title={t("pai.stat.failed")} detail={formatNumber(stats.failed)} icon="exclamation-triangle" iconTint="orange" />{/if}
    {#if stats.missing}<ListRow title={t("pai.stat.missing")} detail={formatNumber(stats.missing)} />{/if}
    <JobRows />
    {#if s?.jobs?.last && !s.jobs.active?.length}
      <ListRow title={t("pai.last", { name: s.jobs.last.label })} subtitle={s.jobs.last.message} icon={s.jobs.last.error ? "exclamation-triangle" : "checkmark"}
        iconTint={s.jobs.last.error ? "orange" : "green"} />
    {/if}
    {#if s?.ai}
      {#if s.ai.ready}
        <ListRow title={t("pai.ready", { model: s.ai.model })} subtitle={settings.auto_analyze ? t("pai.readyAuto") : ""} icon="checkmark" iconTint="green" />
      {:else}
        <ListRow title={t("pai.notReady")} subtitle={s.ai.message} icon="exclamation-triangle" iconTint="orange" />
      {/if}
    {/if}
    <div class="pad acts">
      <Button variant="borderedProminent" disabled={!s?.ai?.ready || aiRunning} onclick={() => run("analyze")}>
        {stats.pending ? t("pai.startN", { n: formatNumber(stats.pending) }) : t("pai.start")}</Button>
      <Button variant="bordered" loading={testing} loadingLabel={t("pai.testing")} disabled={!s?.ai?.ollama} onclick={test}>{t("pai.test")}</Button>
      {#if stats.failed}<Button variant="bordered" onclick={() => run("analyze", { retry_failed: true })}>{t("pai.retry", { n: formatNumber(stats.failed) })}</Button>{/if}
      <Button variant="borderless" onclick={() => run("index")}>{t("pai.scanAll")}</Button>
    </div>
    {#if result}
      <div class="pad result" class:bad={!result.ok}>
        {#if result.ok}
          <p class="mac-callout"><b>{t("pai.testOk", { name: result.name, model: result.model, sec: result.seconds })}</b></p>
          <p class="mac-callout">{result.result?.description}</p>
          {#if result.result?.tags?.length}<p class="mac-caption-1 sub">{joinList(result.result.tags)}</p>{/if}
        {:else}
          <p class="mac-callout"><b>{result.name ? t("pai.testFailNamed", { name: result.name, sec: result.seconds }) : t("pai.testFail")}</b></p>
          <p class="mac-caption-1 mono">{result.error}</p>
          <p class="mac-caption-1 sub">{t("pai.testFailHint")}</p>
        {/if}
      </div>
    {/if}
  </List>

  <List header={t("pai.when")} footer={t("pai.whenFooter")}>
    <ListRow title={t("pai.auto")} subtitle={t("pai.autoHint")}>
      {#snippet trailing()}<Toggle checked={!!settings.auto_analyze} onchange={(v) => set("auto_analyze", v ? 1 : 0)} aria-label={t("pai.auto")} />{/snippet}
    </ListRow>
    <div class="pad">
      <RadioGroup value={sched.mode} onchange={setMode}
        options={["always", "schedule", "ask"].map((v) => ({ value: v, label: t(`pai.when.mode.${v}`) }))} />
    </div>
    {#if sched.mode === "schedule"}
      <ListRow title={t("pai.when.days")}>
        {#snippet trailing()}
          <div class="days" role="group" aria-label={t("pai.when.days")}>
            {#each DAYS as d (d)}
              <button type="button" class="day" class:on={sched.days.includes(String(d))} aria-pressed={sched.days.includes(String(d))}
                onclick={() => toggleDay(d)}>{formatWeekday(d)}</button>
            {/each}
          </div>
        {/snippet}
      </ListRow>
      <div class="pad presets">
        <Button size="small" variant="borderless" onclick={() => saveSched({ schedule_days: "1234567" })}>{t("pai.when.everyDay")}</Button>
        <Button size="small" variant="borderless" onclick={() => saveSched({ schedule_days: "12345" })}>{t("pai.when.weekdays")}</Button>
        <Button size="small" variant="borderless" onclick={() => saveSched({ schedule_days: "67" })}>{t("pai.when.weekend")}</Button>
      </div>
      <ListRow title={t("pai.when.allDay")}>
        {#snippet trailing()}<Toggle checked={sched.start === sched.end} aria-label={t("pai.when.allDay")}
          onchange={(v) => saveSched(v ? { schedule_start: "00:00", schedule_end: "00:00" } : { schedule_start: "22:00", schedule_end: "07:00" })} />{/snippet}
      </ListRow>
      {#if sched.start !== sched.end}
        <ListRow title={t("pai.when.hours")} subtitle={sched.end < sched.start ? t("pai.when.overnight") : ""}>
          {#snippet trailing()}
            <span class="times">
              <input class="time mac-body" type="time" value={sched.start} aria-label={t("pai.when.from")} onchange={(e) => saveSched({ schedule_start: e.currentTarget.value })} />
              <span class="sub">{t("pai.when.to")}</span>
              <input class="time mac-body" type="time" value={sched.end} aria-label={t("pai.when.until")} onchange={(e) => saveSched({ schedule_end: e.currentTarget.value })} />
            </span>
          {/snippet}
        </ListRow>
      {/if}
      <ListRow title={t("pai.when.ac")}>
        {#snippet trailing()}<Toggle checked={sched.ac} onchange={(v) => saveSched({ schedule_ac: v ? 1 : 0 })} aria-label={t("pai.when.ac")} />{/snippet}
      </ListRow>
      <ListRow title={t("pai.when.idle")}>
        {#snippet trailing()}
          <span class="pair">
            {#if sched.idle > 0}
              <PopUpButton value={String(sched.idle)} onchange={(v) => saveSched({ schedule_idle: Number(v) })}
                options={[5, 10, 15, 30, 60].map((m) => ({ value: String(m), label: t("pai.when.idleMin", { min: m }) }))} />
            {/if}
            <Toggle checked={sched.idle > 0} onchange={(v) => saveSched({ schedule_idle: v ? 10 : 0 })} aria-label={t("pai.when.idle")} />
          </span>
        {/snippet}
      </ListRow>
      <ListRow title={t("pai.when.battery")}>
        {#snippet trailing()}
          <span class="pair">
            {#if sched.battery > 0}
              <PopUpButton value={String(sched.battery)} onchange={(v) => saveSched({ schedule_battery: Number(v) })}
                options={[20, 30, 50, 70, 90].map((p) => ({ value: String(p), label: t("pai.when.batteryPct", { pct: p }) }))} />
            {/if}
            <Toggle checked={sched.battery > 0} onchange={(v) => saveSched({ schedule_battery: v ? 50 : 0 })} aria-label={t("pai.when.battery")} />
          </span>
        {/snippet}
      </ListRow>
    {/if}
    <ListRow title={summary} subtitle={nowText} icon="clock" iconTint={schedule && !schedule.ok ? "orange" : "blue"} />
    <ListRow title={t("pai.scanOnStart")}>
      {#snippet trailing()}<Toggle checked={!!Number(settings.scan_on_start)} onchange={(v) => set("scan_on_start", v ? 1 : 0)} aria-label={t("pai.scanOnStart")} />{/snippet}
    </ListRow>
  </List>

  <List header={t("aip.how")} footer={t("aip.howFooter")}>
    <ListRow title={t("pai.detail")} subtitle={settings.analysis_detail === "fast" ? t("pai.detail.fastHint") : t("pai.detail.standardHint")}>
      {#snippet trailing()}<SegmentedControl value={settings.analysis_detail === "fast" ? "fast" : "standard"} onchange={(v) => set("analysis_detail", v)} ariaLabel={t("pai.detail")}
        segments={[{ value: "standard", label: t("pai.detail.standard") }, { value: "fast", label: t("pai.detail.fast") }]} />{/snippet}
    </ListRow>
    <ListRow title={t("pai.language")}>
      {#snippet trailing()}<PopUpButton value={settings.language} onchange={(v) => set("language", v)}
        options={[{ value: "zh-TW", label: t("pai.language.zh") }, { value: "en", label: t("pai.language.en") }]} />{/snippet}
    </ListRow>
    <ListRow title={t("pai.size")} subtitle={t("pai.sizeHint")}>
      {#snippet trailing()}<PopUpButton value={String(settings.analyze_max_side)} onchange={(v) => set("analyze_max_side", Number(v))}
        options={[["768", "fast"], ["1024", "best"], ["1344", "fine"]].map(([v, k]) => ({ value: v, label: t(`pai.size.${k}`, { px: v }) }))} />{/snippet}
    </ListRow>
  </List>

  {#if drives.some((d) => d.analyzed)}
    <List header={t("aip.clear")} footer={t("aip.clearFooter")}>
      {#each drives.filter((d) => d.analyzed) as d (d.id)}
        <ListRow title={d.name} subtitle={t("aip.clearCount", { n: formatNumber(d.analyzed) })}>
          {#snippet trailing()}<Button size="small" variant="bordered" onclick={() => clearDrive(d)}>{t("aip.clearButton")}</Button>{/snippet}
        </ListRow>
      {/each}
    </List>
  {/if}
{/if}

<style>
  .pad { padding: var(--space-2) var(--space-3); }
  .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
  .presets { display: flex; gap: var(--space-1); padding-top: 0; }
  .result { color: var(--label-primary); }
  .result p { margin: 0 0 var(--space-1); }
  .result.bad b { color: var(--system-red); }
  .sub { color: var(--label-secondary); }
  .mono { font-family: var(--font-mono); white-space: pre-wrap; word-break: break-word; }
  .days { display: flex; gap: var(--space-1); }
  .day { min-width: 32px; height: 28px; padding: 0 var(--space-1); border: 0; border-radius: var(--radius-capsule); cursor: pointer;
    background: var(--fill-tertiary); color: var(--label-primary); font: inherit; }
  .day.on { background: var(--accent); color: var(--on-accent); }
  .day:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .times, .pair { display: inline-flex; align-items: center; gap: var(--space-2); }
  .time { padding: 2px var(--space-1); border: 1px solid var(--separator); border-radius: var(--radius-sm); background: var(--fill-quaternary); color: var(--label-primary); }
</style>
