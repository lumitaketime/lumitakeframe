<script lang="ts">
 // Non-interactive spread rendering for the planner, picker and theater.
 import type {Item, Spec, Spread} from '../model.ts';
 import {drawSpread, type Source} from '../render.ts';
 import {geometry} from '../units.ts';
 import {image, images} from '../cache.svelte.ts';
 import {store} from '../store.svelte.ts';
 import {composed} from '../strip.ts';

 /**
  * strip: on a post, also draw what the neighbouring slides carry across the seams (off for made-up previews).
  * empty: draw frames still waiting for a photo (off where the post is shown as it will be posted).
  */
 let {spec, spread, items, width = 320, quality = 'thumb', guides = false, names = false, cls = '', strip = true, empty = true}: {
  spec: Spec; spread: Spread; items?: Item[]; width?: number; quality?: 'thumb' | 'proxy'; guides?: boolean; names?: boolean; cls?: string; strip?: boolean; empty?: boolean;
 } = $props();
 let canvas: HTMLCanvasElement | undefined = $state();
 const g = $derived(geometry(spec, spread.kind));
 const height = $derived(Math.round(width * g.h / g.w));

 $effect(() => {
  if (!canvas) return;
  void images.tick;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const d = store.design;
  const view = strip && d?.kind === 'social' ? composed(d, spread, items) : items ? {...spread, items} : spread;
  drawSpread(ctx, {
   spec, spread: view, scale: canvas.width / g.w,
   aspectOf: store.aspectOf, sizeOf: store.sizeOf,
   image: id => image(quality, id) as Source | undefined,
   asset: id => image('asset', id) as Source | undefined,
   label: names ? id => store.photo(id)?.name : undefined,
   placeholders: empty ? undefined : false,
  });
  if (guides) {
   const k = canvas.width / g.w;
   ctx.save(); ctx.scale(k, k);
   ctx.strokeStyle = 'rgba(226,92,150,.9)'; ctx.lineWidth = 1 / k * dpr;
   ctx.strokeRect(g.trim.x, g.trim.y, g.trim.w, g.trim.h);
   if (g.fold !== undefined) {ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.moveTo(g.fold, 0); ctx.lineTo(g.fold, g.h); ctx.stroke();}
   ctx.restore();
  }
 });
</script>
<canvas bind:this={canvas} class={cls} style:width="{width}px" style:height="{height}px"></canvas>
