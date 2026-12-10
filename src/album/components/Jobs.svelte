<script lang="ts">
 // Exports running in the background. On the home screen: a panel with each one's progress, time
 // left and Cancel. In the workspace's header: a small ring with the percentage that opens the same list.
 import {t} from '../i18n.svelte.ts';
 import {store} from '../store.svelte.ts';
 import {cancelJob, fraction, jobLabel, jobs, leftLabel, overall, type Job} from '../jobs.svelte.ts';
 import Icon from './Icon.svelte';

 let {compact = false, onopen}: {compact?: boolean; onopen?: (project: string) => void} = $props();
 let open = $state(false);
 const pct = $derived(Math.round(Math.max(0, overall()) * 100));
 const icon = (j: Job) => j.kind === 'video' ? 'film' : j.kind === 'photos' ? 'images' : 'export';
 const kind = (j: Job) => j.kind === 'video' ? t('影片', 'Video') : j.kind === 'photos' ? t('照片檔', 'Photo files') : t('匯出', 'Export');
 // The ring: a circle's outline filled to the share done.
 const R = 7, C = 2 * Math.PI * R;
</script>

<svelte:window onkeydown={e => {if (open && e.key === 'Escape') open = false;}}/>

{#snippet rows()}
 <ul class="jobs-list" aria-live="polite">
  {#each jobs.list as j (j.id)}
   <li class="job" data-testid="job">
    <Icon name={icon(j)} size={18}/>
    <div class="job-main">
     <div class="job-title"><b>{j.title}</b><small>{kind(j)}</small></div>
     <progress max="1" value={fraction(j)} aria-label={j.title}></progress>
     <div class="job-meta"><span>{jobLabel(j)}</span><span>{leftLabel(j)}</span></div>
    </div>
    <div class="job-actions">
     {#if onopen && store.project?.id !== j.project}<button class="chip" onclick={() => onopen(j.project)}>{t('開啟', 'Open')}</button>{/if}
     <button class="chip" onclick={() => cancelJob(j.id)}>{t('取消', 'Cancel')}</button>
    </div>
   </li>
  {/each}
 </ul>
{/snippet}

{#if jobs.list.length}
 {#if compact}
  <div class="jobs-wrap">
   <button class="chip jobs-chip" onclick={() => open = !open} aria-expanded={open} data-testid="jobs-chip" title={t('輸出進度', 'Export progress')}>
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r={R} fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="2.4"/><circle cx="9" cy="9" r={R} fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" stroke-dasharray={C} stroke-dashoffset={C * (1 - pct / 100)} transform="rotate(-90 9 9)"/></svg>
    <span>{t('輸出中', 'Exporting')} {pct}%</span>
   </button>
   {#if open}
    <div class="pop-back" role="presentation" onclick={() => open = false}></div>
    <div class="menu-pop jobs-pop">{@render rows()}</div>
   {/if}
  </div>
 {:else}
  <section class="jobs-panel" aria-label={t('正在輸出', 'Exporting')} data-testid="jobs">
   <h2>{t('正在輸出', 'Exporting')}</h2>
   {@render rows()}
   <p class="hint">{t('輸出會在背景繼續，可以照常編輯；完成時會通知你。', 'Exports keep going in the background while you work; you are told when they finish.')}</p>
  </section>
 {/if}
{/if}
