<script lang="ts">
 // Layout picker: alternative arrangements of the photos already on a spread, for the whole
 // spread or one page, plus the user's pinned designs.
 import type {Block, Item, Spread} from '../model.ts';
 import {cloneFresh, leaf as makeLeaf} from '../model.ts';
 import {store, type Pinned} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {alternatives, designBlock, picker, random, spreadPhotos} from '../autodesign.ts';
 import {applyItems, photosOf} from '../actions.ts';
 import {designArea, geometry} from '../units.ts';
 import {leaves, rebalance, replacePhoto} from '../layout.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';

 let {index, onclose}: {index: number; onclose: () => void} = $props();
 const design = store.design!;
 // svelte-ignore state_referenced_locally
 const target: Spread = index === -1 ? design.cover! : design.spreads[index];
 const g = geometry(design.spec, target.kind);
 type Scope = 'full' | 'left' | 'right';
 let scope = $state<Scope>('full');
 let seed = $state(Date.now() % 1e9);
 let pinName = $state('');
 const blocks = target.items.filter((i): i is Block => i.t === 'block');
 const first = blocks[0];
 const opts = {ratio: first?.ratio ?? 'original', spacing: first?.spacing ?? design.spec.spacing, defaults: store.user.defaults};
 const onPage = (b: Item, side: 'left' | 'right') => g.fold === undefined ? side === 'left' : side === 'left' ? b.x + b.w / 2 < g.fold : b.x + b.w / 2 >= g.fold;
 const photoCount = spreadPhotos(target).length;

 const options = $derived.by((): Item[][] => {
  if (scope === 'full') return alternatives(target, design.spec, photosOf(spreadPhotos(target)), opts, store.aspectOf, 12, seed);
  const page = g.pages[scope === 'left' ? 0 : 1];
  if (!page) return [];
  const mine = blocks.filter(b => onPage(b, scope as 'left' | 'right'));
  const ids = mine.flatMap(b => leaves(b.root).map(l => l.photo));
  if (!ids.length) return [];
  const others = target.items.filter(i => i.t === 'block' && !mine.includes(i));
  const out: Item[][] = [], seen = new Set<string>();
  const rng = random(seed);
  for (let i = 0; i < 40 && out.length < 12; i++) {
   const style = i % 2 ? 'bold' : 'clean';
   const b = designBlock(photosOf(ids), designArea(design.spec, page, g.fold), {...opts, style}, store.aspectOf, picker(rng, i ? 1 : 0), rng);
   if (!b) continue;
   const sig = JSON.stringify(b.root, ['t', 'dir', 'kids']) + Math.round(b.w) + Math.round(b.h);
   if (seen.has(sig)) continue;
   seen.add(sig);
   out.push([...others, b]);
  }
  return out;
 });
 const pinned = $derived(store.user.pinned.filter(p => p.kind === target.kind));

 function apply(items: Item[]) {
  store.edit(() => applyItems(target, cloneFresh(items).filter(i => i.t === 'block')));
  onclose();
 }
 /** Scales a pinned design to this spread and fills its frames with the spread's photos. */
 function fromPinned(p: Pinned): Item[] {
  const items = cloneFresh(p.items);
  const sx = (g.w - g.bleed * 2) / (p.w - p.bleed * 2), sy = (g.h - g.bleed * 2) / (p.h - p.bleed * 2);
  const photos = spreadPhotos(target);
  let n = 0;
  for (const it of items) {
   it.x = (it.x - p.bleed) * sx + g.bleed; it.y = (it.y - p.bleed) * sy + g.bleed; it.w *= sx; it.h *= sy;
   if (it.t === 'text') it.size *= Math.min(sx, sy);
   if (it.t === 'block') {
    for (const l of leaves(it.root)) {const id = photos[n++]; if (id) replacePhoto(l, id); else l.photo = '';}
    if (leaves(it.root).every(l => !l.photo)) it.root = makeLeaf('');
    if (leaves(it.root).some(l => l.photo)) rebalance(it, store.aspectOf, false);
   }
  }
  return items.filter(it => it.t !== 'block' || leaves(it.root).some(l => l.photo));
 }
 function usePinned(p: Pinned) {
  const items = fromPinned(p);
  store.edit(() => {target.items = [...items, ...target.items.filter(i => i.t !== 'block' && !items.some(x => x.t === i.t))];});
  if (p.count > photoCount) store.notify(t(`此版型有 ${p.count} 個框，這個跨頁只有 ${photoCount} 張照片；空框已移除。`, `This design has ${p.count} frames but the spread has ${photoCount} photos; empty frames were removed.`));
  onclose();
 }
 function pin() {
  store.pin(pinName.trim() || `${t('版型', 'Design')} ${store.user.pinned.length + 1}`);
  pinName = '';
  store.notify(t('已釘選目前跨頁的版型', 'Pinned the current spread design'));
 }
 function unpin(id: string) { store.user.pinned = store.user.pinned.filter(p => p.id !== id); void store.saveUser(); }
 const previewW = 220;
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="picker-title">
  <div class="modal-head">
   <h2 id="picker-title">{t('版型挑選器', 'Layout picker')} <small class="muted">{photoCount} {t('張照片', 'photos')}</small></h2>
   {#if target.kind === 'spread'}
    <div class="seg">
     <button class:on={scope === 'full'} onclick={() => scope = 'full'}>{t('整個跨頁', 'Full spread')}</button>
     <button class:on={scope === 'left'} onclick={() => scope = 'left'}>{t('只改左頁', 'Left page')}</button>
     <button class:on={scope === 'right'} onclick={() => scope = 'right'}>{t('只改右頁', 'Right page')}</button>
    </div>
   {/if}
   <button class="chip" onclick={() => seed = Math.floor(Math.random() * 1e9)}>⟳ {t('更多版型', 'More layouts')}</button>
   <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}>✕</button>
  </div>
  {#if !photoCount}
   <p class="hint">{t('這個跨頁還沒有照片。先從下方影像庫拖曳照片到跨頁，或使用釘選的版型。', 'This spread has no photos yet. Drag photos onto it from the image well first, or use a pinned design.')}</p>
  {/if}
  <div class="picker-grid">
   {#each options as items, i (i)}
    <button class="picker-item" onclick={() => apply(items)}><SpreadCanvas spec={design.spec} spread={target} items={[...items, ...target.items.filter(x => x.t !== 'block')]} width={previewW} guides/></button>
   {:else}
    {#if photoCount && scope !== 'full'}<p class="hint">{t('這一頁沒有照片。', 'This page has no photos.')}</p>{/if}
   {/each}
  </div>
  <h3>{t('釘選的版型', 'Pinned designs')}</h3>
  <div class="picker-grid">
   {#each pinned as p (p.id)}
    <div class="picker-item pinned">
     <button onclick={() => usePinned(p)}><SpreadCanvas spec={design.spec} spread={target} items={fromPinned(p)} width={previewW} guides/></button>
     <span>{p.name} · {p.count} {t('框', 'frames')}</span>
     <button class="asset-del" onclick={() => unpin(p.id)} aria-label={t('移除', 'Remove')}>✕</button>
    </div>
   {:else}<p class="hint">{t('還沒有釘選版型。排好喜歡的跨頁後，在下方釘選即可重複使用。', 'No pinned designs yet. Pin a spread you like below to reuse it later.')}</p>{/each}
  </div>
  <form class="pin-row" onsubmit={e => {e.preventDefault(); pin();}}>
   <input bind:value={pinName} placeholder={t('版型名稱，例如「3 直＋1 橫」', 'Design name, e.g. 3 vertical + 1 horizontal')}/>
   <button class="btn">📌 {t('釘選目前跨頁', 'Pin current spread')}</button>
  </form>
 </div>
</div>
