<script lang="ts">
 // Layout variations for the spread being edited, in the right-hand panel. Every option change
 // brings a fresh, ranked set computed in a worker; hovering a card previews it on the spread and
 // clicking applies it, both with a short morph so photos glide into place. ↑ ↓ (or , .) step
 // through them.
 import {onMount} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import type {Block, Item, Photo, Ratio} from '../model.ts';
 import {geometry} from '../units.ts';
 import {leaves} from '../layout.ts';
 import {defaultSuggest, recommend, type SuggestOptions, type SuggestRequest, type SuggestStyle, type Suggestion} from '../recommend.ts';
 import SpreadCanvas from './SpreadCanvas.svelte';
 import Icon from './Icon.svelte';
 import SpaceControl from './SpaceControl.svelte';

 const KEY = 'album-suggest';
 const saved = (() => {try {return JSON.parse(localStorage.getItem(KEY) ?? 'null') as {more?: boolean; o?: Partial<SuggestOptions>} | null;} catch {return null;}})();
 const design = $derived(store.design!);
 const spread = $derived(store.spread!);
 const open = true;
 /** The finer options (ratio, spacing, margin, hero, order) fold away until asked for. */
 let more = $state(saved?.more ?? false);
 let o = $state<SuggestOptions>({...defaultSuggest(store.design!.spec), ...saved?.o, scope: 'spread', hero: 'auto'});
 let seed = $state(1);
 let list = $state.raw<Suggestion[]>([]);
 let busy = $state(false);
 let active = $state(-1);
 /** The layout before the first suggestion was applied on this spread, to go back to. */
 let original = $state.raw<{spread: string; items: Item[]} | null>(null);
 /** Layout and options right after applying a suggestion; while both hold, the list stays. */
 let appliedKey = '';
 let host: HTMLDivElement | undefined = $state();
 let row: HTMLDivElement | undefined = $state();
 let rowW = $state(260);

 const twoPages = $derived(spread.kind === 'spread');
 const photoIds = $derived(spread.items.filter((i): i is Block => i.t === 'block').flatMap(b => leaves(b.root).map(l => l.photo)));
 const heroChoices = $derived([...new Set(photoIds)].map(id => store.photo(id)).filter((p): p is Photo => !!p));
 const g = $derived(geometry(design.spec, spread.kind));
 // Two-page spreads get one card per row, single pages two.
 const cols = $derived(g.w / g.h > 1.2 ? 1 : 2);
 const cardW = $derived(Math.max(80, Math.floor((rowW - 10 * (cols - 1) - 12) / cols)));
 $effect(() => {try {localStorage.setItem(KEY, JSON.stringify({more, o: {style: o.style, ratio: o.ratio, spacing: o.spacing, margin: o.margin, order: o.order, space: o.space}}));} catch {/* optional */}});
 // A new spread starts from the whole spread and the album's own spacing; its original is forgotten.
 let lastSpread = '';
 $effect(() => {
  const id = spread.id;
  if (id === lastSpread) return;
  lastSpread = id; active = -1; appliedKey = ''; list = []; store.preview = null;
  if (original?.spread !== id) original = null;
  if (o.scope !== 'spread' && !twoPages) o.scope = 'spread';
  if (o.hero !== 'auto' && o.hero !== 'none' && !photoIds.includes(o.hero)) o.hero = 'auto';
 });

 // Worker with "latest wins": one request in flight, the newest one waiting.
 let worker: Worker | undefined;
 let flying = 0, waiting: SuggestRequest | null = null, nextId = 0;
 function send(req: SuggestRequest) {
  waiting = req; busy = true;
  if (flying) return;
  const r = waiting; waiting = null;
  const id = flying = ++nextId;
  flyingSpace = r.options.space ?? 0;
  if (worker) worker.postMessage({id, req: r});
  else setTimeout(() => done(id, recommend(r)), 0);
 }
 function done(id: number, result: Suggestion[]) {
  if (id !== flying) return;
  flying = 0;
  list = result; listSpace = flyingSpace;
  if (waiting) {const r = waiting; waiting = null; send(r);}
  else {
   busy = false;
   // White space changed with an airy layout on the spread: the same layout, with the new white space.
   if (reapply && listSpace === (o.space ?? 0)) reapplyNow();
  }
 }
 /** The airy layout (by name) to put back on the spread once the list for the new white space is in. */
 let reapply = '', flyingSpace = 0, listSpace = 0;
 function reapplyNow() {
  const i = list.findIndex(s => s.kind === 'minimal' && s.name?.[0] === reapply);
  reapply = '';
  // Not in the list: the layout looks the same at this white space (full bleed), and is already on the spread.
  if (i >= 0) apply(i);
 }
 function spaceChanged() {
  const name = active >= 0 && list[active]?.kind === 'minimal' ? list[active].name?.[0] : undefined;
  if (!name) return;
  reapply = name;
  // The slider may stop where the last list was already made: put it back now.
  if (!busy && listSpace === (o.space ?? 0)) reapplyNow();
 }
 onMount(() => {
  try {
   worker = new Worker(new URL('../suggest.worker.ts', import.meta.url), {type: 'module'});
   worker.onmessage = (e: MessageEvent<{id: number; list: Suggestion[]}>) => done(e.data.id, e.data.list);
   worker.onerror = () => {worker?.terminate(); worker = undefined; flying = 0; if (waiting) send(waiting);};
  } catch {worker = undefined;}
  addEventListener('keydown', key);
  return () => {worker?.terminate(); removeEventListener('keydown', key); store.preview = null;};
 });
 // Cards fill the panel's width.
 $effect(() => {
  if (!row) return;
  const ro = new ResizeObserver(([e]) => {rowW = Math.max(120, Math.floor(e.contentRect.width));});
  ro.observe(row);
  return () => ro.disconnect();
 });

 const keyOf = (items: Item[]) => blockSig(items) + JSON.stringify(o) + seed;
 const blockSig = (items: Item[]) => JSON.stringify(items.filter(i => i.t === 'block').map(b => [Math.round(b.x * 10), Math.round(b.y * 10), Math.round(b.w * 10), Math.round(b.h * 10), (b as Block).root]), (k, v) => k === 'id' ? undefined : v);
 // Ask for new suggestions when the spread, its photos or any option changes.
 $effect(() => {
  if (!open) return;
  const snap = $state.snapshot(spread) as typeof spread;
  const opts = $state.snapshot(o) as SuggestOptions;
  // After applying a suggestion the list stays, so , and . can keep stepping through it.
  if (appliedKey && keyOf(snap.items) === appliedKey) return;
  appliedKey = ''; active = -1;
  const photos = [...new Set(photoIds)].map(id => store.photo(id)).filter((p): p is Photo => !!p).map(p => $state.snapshot(p) as Photo);
  send({spread: snap, spec: $state.snapshot(design.spec), photos, options: opts, defaults: $state.snapshot(store.user.defaults), count: 12, seed});
 });

 function preview(items: Item[] | null) {
  if (store.preview === items) return;
  store.morphSeq++;
  store.preview = items;
 }
 function apply(i: number) {
  const s = list[i];
  if (!s) return;
  if (!original || original.spread !== spread.id) original = {spread: spread.id, items: $state.snapshot(spread.items) as Item[]};
  store.morphSeq++;
  store.preview = null;
  const items = structuredClone(s.items);
  appliedKey = keyOf(items);
  active = i;
  store.edit(() => {spread.items = items; store.selection = null;});
 }
 function restore() {
  if (!original) return;
  store.morphSeq++;
  store.preview = null;
  const items = structuredClone(original.items);
  appliedKey = keyOf(items);
  active = -1;
  store.edit(() => {spread.items = items; store.selection = null;});
 }
 function key(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (!open || el?.closest?.('input, textarea, select, [contenteditable="true"]') || store.modal || store.browser.open || store.theater || e.metaKey || e.ctrlKey || e.altKey) return;
  // Arrow keys move a selected text box or element; with nothing or a photo selected they step here.
  const arrows = (e.key === 'ArrowDown' || e.key === 'ArrowUp') && (!store.selection || store.selection.t === 'leaf');
  if (e.key !== ',' && e.key !== '.' && !arrows) return;
  e.preventDefault();
  if (!list.length) return;
  const forward = e.key === '.' || e.key === 'ArrowDown';
  apply(forward ? (active + 1) % list.length : (active <= 0 ? list.length - 1 : active - 1));
  host?.querySelectorAll('.suggest-card')[active + 1]?.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
 }
 const kindLabel = (s: Suggestion) => s.hero ? t('主角', 'Hero') : ({minimal: t('極簡', 'Minimal'), clean: t('簡潔', 'Clean'), bold: t('滿版', 'Bold'), grid: t('格線', 'Grid'), collage: t('拼貼', 'Collage')})[s.kind];
 const styles: [SuggestStyle, string, string][] = [['auto', '推薦', 'Best'], ['minimal', '極簡', 'Minimal'], ['clean', '留白', 'Clean'], ['bold', '滿版', 'Bold'], ['grid', '格線', 'Grid'], ['collage', '拼貼', 'Collage']];
 const ratios: [Ratio, string, string][] = [['original', '原比例', 'Original'], ['mixed', '混合', 'Mixed'], ['h32', '橫 3:2', '3:2'], ['v32', '直 2:3', '2:3'], ['square', '方形', 'Square']];
</script>

<div class="suggest side" bind:this={host}>
 <div class="suggest-head">
  {#if twoPages}
   <div class="seg full" role="group" aria-label={t('範圍', 'Scope')}>
    <button class:on={o.scope === 'spread'} onclick={() => o.scope = 'spread'}>{t('整個跨頁', 'Spread')}</button>
    <button class:on={o.scope === 'left'} onclick={() => o.scope = 'left'}>{t('左頁', 'Left')}</button>
    <button class:on={o.scope === 'right'} onclick={() => o.scope = 'right'}>{t('右頁', 'Right')}</button>
   </div>
  {/if}
  <div class="style-chips" role="group" aria-label={t('風格', 'Style')}>
   {#each styles as [v, zh, en] (v)}<button class="chip" class:on={o.style === v} aria-pressed={o.style === v} onclick={() => o.style = v}>{t(zh, en)}</button>{/each}
  </div>
  {#if o.style === 'auto' || o.style === 'minimal'}<SpaceControl bind:value={o.space} onchange={spaceChanged}/>{/if}
  <div class="suggest-actions">
   <button class="chip ghost" onclick={() => seed++} title={t('換一批建議', 'More suggestions')}><Icon name="redo" size={14}/>{t('換一批', 'Shuffle')}</button>
   <button class="chip ghost" class:on={more} onclick={() => more = !more} aria-expanded={more}><Icon name="filter" size={14}/>{t('更多選項', 'Options')}</button>
   <span class="suggest-busy" class:on={busy} aria-hidden="true"></span>
  </div>
  {#if more}
   <div class="suggest-more">
    <label class="field">{t('照片比例', 'Photo ratio')}<select bind:value={o.ratio}>{#each ratios as [v, zh, en] (v)}<option value={v}>{t(zh, en)}</option>{/each}</select></label>
    <label class="field">{t('主角照片', 'Hero photo')}
     <select bind:value={o.hero}>
      <option value="auto">{t('自動', 'Auto')}</option>
      <option value="none">{t('不要主角', 'No hero')}</option>
      {#each heroChoices as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
     </select>
    </label>
    <label class="field">{t('照片順序', 'Photo order')}
     <select bind:value={o.order}>
      <option value="keep">{t('固定', 'Keep')}</option>
      <option value="free">{t('可調整', 'Free')}</option>
     </select>
    </label>
    <label class="suggest-range" title={t('照片間距', 'Spacing between photos')}>{t('間距', 'Spacing')} <input type="range" min="0" max="20" step="0.5" bind:value={o.spacing}/><b>{o.spacing}</b></label>
    <label class="suggest-range" title={t('與頁緣的距離', 'Distance from the page edge')}>{t('邊界', 'Margin')} <input type="range" min="0" max="40" step="1" bind:value={o.margin}/><b>{o.margin}</b></label>
   </div>
  {/if}
 </div>
 <div class="suggest-list" bind:this={row} role="group" aria-label={t('版型變化', 'Layout variations')} style:--cols={cols} onpointerleave={() => preview(null)}>
  {#if list.length || original?.spread === spread.id}
   <!-- A fixed first slot, so cards never shift under the pointer: the current layout, or the one before suggestions. -->
   {@const back = original?.spread === spread.id ? original : null}
   <button class="suggest-card back" class:on={!back} onpointerenter={e => {if (e.pointerType === 'mouse') preview(back ? back.items : null);}} onclick={restore} disabled={!back}
    title={back ? t('回到套用建議前的版面', 'Back to the layout before suggestions') : t('目前的版面', 'The current layout')}>
    <SpreadCanvas spec={design.spec} spread={spread} items={back ? back.items : spread.items} width={cardW}/>
    <small>{back ? `↩ ${t('原本', 'Original')}` : t('目前', 'Current')}</small>
   </button>
  {/if}
  {#each list as s, i (i)}
   <button class="suggest-card" class:on={i === active} aria-pressed={i === active} data-testid="suggestion"
    onpointerenter={e => {if (e.pointerType === 'mouse') preview(s.items);}} onclick={() => apply(i)}>
    <SpreadCanvas spec={design.spec} spread={spread} items={s.items} width={cardW}/>
    <small>{i + 1}. {s.name ? t(s.name[0], s.name[1]) : kindLabel(s)}</small>
   </button>
  {:else}
   <p class="hint">{photoIds.length ? (busy ? t('正在找版型…', 'Finding layouts…') : t('沒有其他版型；試試別的選項。', 'No other layouts; try other options.')) : t('這個跨頁還沒有照片，從左側拖照片進來就會出現版型變化。', 'Drop photos on this spread from the left to see layout variations.')}</p>
  {/each}
 </div>
 <p class="hint suggest-keys">{t('滑過預覽，點一下套用；↑ ↓ 切換。', 'Hover to preview, click to apply; ↑ ↓ to step.')}</p>
</div>
