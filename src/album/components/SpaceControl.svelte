<script lang="ts">
 // White space for album layouts: three steps (tight, standard, airy) and a slider between and
 // beyond them. onchange runs when a step is picked or the slider is let go.
 import {t} from '../i18n.svelte.ts';
 import {SPACE_STEPS} from '../spreads.ts';
 let {value = $bindable(0), hint = '', onchange}: {value?: number; hint?: string; onchange?: () => void} = $props();
 const near = (v: number) => Math.abs((value ?? 0) - v) < .05;
</script>

<div class="space-ctl" role="group" aria-label={t('留白', 'White space')}>
 <span class="space-name">{t('留白', 'White space')}</span>
 <div class="seg">
  {#each SPACE_STEPS as [v, zh, en] (v)}<button class:on={near(v)} aria-pressed={near(v)} onclick={() => {value = v; onchange?.();}}>{t(zh, en)}</button>{/each}
 </div>
 <input type="range" min="-1" max="1" step=".05" bind:value onchange={() => onchange?.()} aria-label={t('留白多寡', 'Amount of white space')}/>
 {#if hint}<small class="space-hint">{hint}</small>{/if}
</div>
