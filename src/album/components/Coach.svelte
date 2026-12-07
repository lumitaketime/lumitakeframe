<script lang="ts">
 // One tip of a guided tour at a time: a ring around what it points at and a short note beside it,
 // with Next, Back and Skip. The page stays usable underneath; Esc ends the tour.
 import {coach, endTour, TOURS} from '../coach.svelte.ts';
 import {t} from '../i18n.svelte.ts';

 let rect = $state<{x: number; y: number; w: number; h: number} | null>(null);
 let bw = $state(300), bh = $state(140);
 let view = $state({w: 1200, h: 800});
 /** Which tips have something on screen to point at, so the count matches what will be shown. */
 let shown = $state<boolean[]>([]);
 const steps = $derived(coach.tour ? TOURS[coach.tour] ?? [] : []);
 const step = $derived(steps[coach.step]);

 function box(sel: string) {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth ? {x: r.left, y: r.top, w: r.width, h: r.height} : null;
 }
 /** Points at the current tip's target, skipping tips whose target is not on screen. */
 function locate() {
  view = {w: innerWidth, h: innerHeight};
  if (!coach.tour) {rect = null; return;}
  shown = steps.map(s => !!box(s.target));
  for (let i = coach.step; i < steps.length; i++) {
   const r = box(steps[i].target);
   if (r) {if (i !== coach.step) coach.step = i; rect = r; return;}
  }
  endTour();
 }
 $effect(() => {
  void coach.step;
  if (!coach.tour) return;
  const timer = setInterval(locate, 400);
  requestAnimationFrame(locate);
  addEventListener('resize', locate);
  const key = (e: KeyboardEvent) => {if (e.key === 'Escape') {e.stopImmediatePropagation(); endTour();}};
  addEventListener('keydown', key, {capture: true});
  return () => {clearInterval(timer); removeEventListener('resize', locate); removeEventListener('keydown', key, {capture: true});};
 });
 function next() {
  const i = shown.findIndex((v, k) => k > coach.step && v);
  if (i < 0) endTour(); else coach.step = i;
 }
 function back() {
  for (let i = coach.step - 1; i >= 0; i--) if (box(steps[i].target)) {coach.step = i; return;}
 }
 const pad = 6;
 /** The note sits below its target, above it when there is no room, kept inside the window. */
 const pos = $derived.by(() => {
  if (!rect) return {x: 0, y: 0};
  const below = rect.y + rect.h + pad + 12, above = rect.y - pad - 12 - bh;
  const y = below + bh < view.h - 8 ? below : above > 8 ? above : Math.max(8, Math.min(view.h - bh - 8, rect.y + rect.h / 2 - bh / 2));
  const x = Math.max(12, Math.min(view.w - bw - 12, rect.x + rect.w / 2 - bw / 2));
  return {x, y};
 });
</script>

{#if coach.tour && step && rect}
 <div class="coach-ring" style="left:{rect.x - pad}px;top:{rect.y - pad}px;width:{rect.w + pad * 2}px;height:{rect.h + pad * 2}px" aria-hidden="true"></div>
 <div class="coach-note" role="dialog" aria-live="polite" aria-label={t(step.tzh, step.ten)} bind:clientWidth={bw} bind:clientHeight={bh} style="left:{pos.x}px;top:{pos.y}px" data-testid="coach">
  <small class="coach-count">{shown.slice(0, coach.step + 1).filter(Boolean).length} / {Math.max(1, shown.filter(Boolean).length)}</small>
  <b>{t(step.tzh, step.ten)}</b>
  <p>{t(step.zh, step.en)}</p>
  <div class="coach-actions">
   <button class="chip ghost" onclick={endTour} data-testid="coach-skip">{t('略過導覽', 'Skip tour')}</button>
   <span class="tabs-fill"></span>
   {#if coach.step > 0}<button class="chip" onclick={back}>{t('上一步', 'Back')}</button>{/if}
   <button class="chip on" onclick={next} data-testid="coach-next">{!shown.slice(coach.step + 1).some(Boolean) ? t('知道了', 'Got it') : t('下一步', 'Next')}</button>
  </div>
 </div>
{/if}
