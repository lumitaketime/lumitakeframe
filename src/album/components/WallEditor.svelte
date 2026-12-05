<script lang="ts">
 // Wall art editor: arrange framed prints or canvas wraps in a sample room or a photo of the
 // client's wall, then export a room preview and full-size print files.
 import {onMount} from 'svelte';
 import type {Frame, FrameStyle, WallPrint} from '../model.ts';
 import {frame as makeFrame, leaf as makeLeaf, uid} from '../model.ts';
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {image, images, ready} from '../cache.svelte.ts';
 import {dropTarget, type DragPayload} from '../drag.svelte.ts';
 import {replacePhoto} from '../layout.ts';
 import {CLUSTERS, FRAME_STYLES, PRINT_SIZES, applyCluster, builtinRoomImage, drawWall, exportPrint, newPrint, outer, printPpi, roomInfo, type WallDraw} from '../wall.ts';
 import {download, zipFiles, canPickFolder, saveToFolder} from '../export/exporter.ts';
 import {canvasBlob} from '../../photo.ts';
 import type {Source} from '../render.ts';

 const wall = $derived(store.wall!);
 const project = $derived(store.project!);
 const info = $derived(roomInfo(project, wall));
 let host: HTMLDivElement | undefined = $state();
 let canvas: HTMLCanvasElement | undefined = $state();
 let box = $state({w: 800, h: 500});
 let cropping = $state<string | null>(null);
 let calibrating = $state<{x: number; y: number}[] | null>(null);
 let hover = $state<string | null>(null);
 let dropping = $state(false);
 let guides = $state<{x: number[]; y: number[]}>({x: [], y: []});
 let busy = $state('');
 let dpi = $state(300);
 const view = $derived.by(() => {
  const s = Math.min(box.w / info.width, box.h / info.height);
  return {s, w: Math.round(info.width * s), h: Math.round(info.height * s), k: info.scale * s};
 });
 const selected = $derived(store.selection?.t === 'print' ? wall.prints.find(p => p.id === (store.selection as {id: string}).id) : undefined);
 const selectedPhoto = $derived(selected?.content ? store.photo(selected.content.photo) : undefined);
 const ppi = $derived(selected && selectedPhoto ? printPpi(selected, {w: selectedPhoto.width, h: selectedPhoto.height}) : 0);
 const uploaded = $derived(!info.builtin);
 const roomAsset = $derived(project.assets.find(a => a.id === wall.room));

 function source(): WallDraw {
  const room: Source | undefined = info.builtin ? builtinRoomImage(info.builtin, wall.wallColor, () => images.tick++) : image('asset', wall.room) as Source | undefined;
  return {room, info, wall, image: id => image('proxy', id) as Source | undefined, sizeOf: id => {const p = store.photo(id); return p ? {w: p.width, h: p.height} : undefined;}};
 }
 $effect(() => {
  if (!canvas) return;
  void images.tick; void JSON.stringify(wall);
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(view.w * dpr); canvas.height = Math.round(view.h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  drawWall(ctx, source(), view.s * dpr);
 });
 onMount(() => {
  const ro = new ResizeObserver(([e]) => box = {w: e.contentRect.width - 24, h: e.contentRect.height - 24});
  ro.observe(host!);
  const off = dropTarget({el: () => canvas, over, leave: () => {hover = null; dropping = false;}, drop});
  addEventListener('keydown', key);
  return () => {ro.disconnect(); off(); removeEventListener('keydown', key);};
 });

 const toCm = (cx: number, cy: number) => {const r = canvas!.getBoundingClientRect(); return {x: (cx - r.left) / view.k, y: (cy - r.top) / view.k};};
 const hit = (x: number, y: number) => [...wall.prints].reverse().find(p => {const o = outer(p); return x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h;});
 function over(x: number, y: number, p: DragPayload) {
  if (!p.photos.length) return false;
  const c = toCm(x, y);
  hover = hit(c.x, c.y)?.id ?? null; dropping = !hover;
  return true;
 }
 function drop(x: number, y: number, p: DragPayload) {
  const c = toCm(x, y), target = hit(c.x, c.y);
  hover = null; dropping = false;
  if (!p.photos.length) return;
  const style = selected?.frame ?? wall.prints[0]?.frame ?? makeFrame('black');
  store.edit(() => {
   if (target) {
    if (target.content) replacePhoto(target.content, p.photos[0]); else target.content = makeLeaf(p.photos[0]);
    store.selection = {t: 'print', id: target.id};
    return;
   }
   let at = c.x - (p.photos.length - 1) * 30;
   for (const id of p.photos.slice(0, 8)) {
    const n = newPrint(id, store.aspectOf(id), at, c.y, style);
    wall.prints.push(n); at += n.w + 6;
    store.selection = {t: 'print', id: n.id};
   }
  });
 }

 // Moving, resizing and cropping prints.
 let action: {mode: 'move' | 'resize' | 'crop'; id: string; sx: number; sy: number; x: number; y: number; w: number; h: number; cx: number; cy: number} | null = null;
 function down(e: PointerEvent) {
  const c = toCm(e.clientX, e.clientY);
  if (calibrating) {
   calibrating = [...calibrating, c];
   if (calibrating.length === 2) finishCalibration();
   return;
  }
  const p = hit(c.x, c.y);
  if (cropping && p?.id !== cropping) {cropping = null; store.commit();}
  if (!p) {store.selection = null; return;}
  store.selection = {t: 'print', id: p.id};
  canvas!.setPointerCapture(e.pointerId);
  action = {mode: cropping === p.id ? 'crop' : 'move', id: p.id, sx: c.x, sy: c.y, x: p.x, y: p.y, w: p.w, h: p.h, cx: p.content?.cx ?? .5, cy: p.content?.cy ?? .5};
 }
 function handle(e: PointerEvent, p: WallPrint) {
  e.stopPropagation();
  const c = toCm(e.clientX, e.clientY);
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  action = {mode: 'resize', id: p.id, sx: c.x, sy: c.y, x: p.x, y: p.y, w: p.w, h: p.h, cx: 0, cy: 0};
 }
 function move(e: PointerEvent) {
  if (!action) return;
  const p = wall.prints.find(x => x.id === action!.id);
  if (!p) return;
  const c = toCm(e.clientX, e.clientY), dx = c.x - action.sx, dy = c.y - action.sy;
  if (action.mode === 'move') {
   let x = action.x + dx, y = action.y + dy;
   const snap = snapTo(p, x, y); x = snap.x; y = snap.y;
   p.x = x; p.y = y;
  } else if (action.mode === 'resize') {
   const scale = Math.max(.15, (action.w + dx) / action.w);
   p.w = Math.round(action.w * scale * 10) / 10; p.h = Math.round(action.h * scale * 10) / 10;
  } else if (p.content) {
   const photo = store.photo(p.content.photo);
   if (!photo) return;
   const s = Math.max(p.w / photo.width, p.h / photo.height) * p.content.zoom;
   const ox = photo.width * s - p.w, oy = photo.height * s - p.h;
   p.content.cx = ox > 0 ? Math.max(0, Math.min(1, action.cx - dx / ox * (p.content.flip ? -1 : 1))) : .5;
   p.content.cy = oy > 0 ? Math.max(0, Math.min(1, action.cy - dy / oy)) : .5;
  }
 }
 function up() { if (action) {action = null; guides = {x: [], y: []}; store.commit();} }
 /** Snaps a moving print to the wall centre and to other prints' edges and centres. */
 function snapTo(p: WallPrint, x: number, y: number) {
  const tol = 2.5 / Math.max(.2, view.k / 2), gx: number[] = [], gy: number[] = [];
  const xs = [info.anchor.x], ys: number[] = [];
  for (const o of wall.prints) if (o.id !== p.id) {xs.push(o.x, o.x + o.w / 2, o.x + o.w); ys.push(o.y, o.y + o.h / 2, o.y + o.h);}
  const mine = (v: number, len: number) => [v, v + len / 2, v + len];
  let bx = x, by = y, best = tol;
  for (const t of xs) for (const [i, m] of mine(x, p.w).entries()) if (Math.abs(t - m) < best) {best = Math.abs(t - m); bx = t - [0, p.w / 2, p.w][i]; gx.splice(0, gx.length, t);}
  best = tol;
  for (const t of ys) for (const [i, m] of mine(y, p.h).entries()) if (Math.abs(t - m) < best) {best = Math.abs(t - m); by = t - [0, p.h / 2, p.h][i]; gy.splice(0, gy.length, t);}
  guides = {x: gx, y: gy};
  return {x: bx, y: by};
 }
 function wheel(e: WheelEvent) {
  if (!cropping) return;
  const p = wall.prints.find(x => x.id === cropping);
  if (!p?.content) return;
  e.preventDefault();
  p.content.zoom = Math.max(1, Math.min(6, p.content.zoom * (1 - e.deltaY * .0015)));
 }
 function dbl(e: MouseEvent) {
  const c = toCm(e.clientX, e.clientY), p = hit(c.x, c.y);
  if (p?.content) {cropping = p.id; store.selection = {t: 'print', id: p.id};}
 }
 function key(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (el?.closest?.('input, textarea, select') || store.browser.open || store.modal || !store.wall) return;
  if (e.key === 'Escape') {if (cropping) {cropping = null; store.commit();} else if (calibrating) calibrating = null; else store.selection = null; return;}
  const p = selected;
  if (!p) return;
  if ((e.key === 'd' || e.key === 'D') && !e.metaKey && !e.ctrlKey) {e.preventDefault(); duplicate(p); return;}
  if (e.key === 'Backspace' || e.key === 'Delete') {e.preventDefault(); removePrint(p); return;}
  if (e.key.startsWith('Arrow')) {
   e.preventDefault();
   const step = e.shiftKey ? 10 : 1;
   if (e.key === 'ArrowLeft') p.x -= step; if (e.key === 'ArrowRight') p.x += step;
   if (e.key === 'ArrowUp') p.y -= step; if (e.key === 'ArrowDown') p.y += step;
   store.commit();
  }
 }
 function duplicate(p: WallPrint) {
  const copy: WallPrint = {...structuredClone($state.snapshot(p) as WallPrint), id: uid(), x: p.x + p.w + 6};
  if (copy.content) copy.content.id = uid();
  store.edit(() => {wall.prints.push(copy);});
  store.selection = {t: 'print', id: copy.id};
 }
 function removePrint(p: WallPrint) { store.edit(() => {wall.prints = wall.prints.filter(x => x.id !== p.id);}); store.selection = null; }
 function setSize(p: WallPrint, w: number, h: number) {
  const landscape = p.w > p.h;
  const [a, b] = [Math.min(w, h), Math.max(w, h)];
  const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
  store.edit(() => {[p.w, p.h] = landscape ? [b, a] : [a, b]; p.x = cx - p.w / 2; p.y = cy - p.h / 2;});
 }
 function rotate(p: WallPrint) { const cx = p.x + p.w / 2, cy = p.y + p.h / 2; store.edit(() => {[p.w, p.h] = [p.h, p.w]; p.x = cx - p.w / 2; p.y = cy - p.h / 2;}); }
 function setStyle(targets: WallPrint[], style: FrameStyle) {
  store.edit(() => {for (const p of targets) {const keep = p.frame; p.frame = {...makeFrame(style), mat: style === 'canvas' || style === 'none' ? 0 : keep.mat, matColor: keep.matColor};}});
 }
 function setFrame<K extends keyof Frame>(p: WallPrint, k: K, v: Frame[K]) { p.frame[k] = v; }
 function cluster(id: string) {
  const c = CLUSTERS.find(x => x.id === id)!;
  store.edit(() => applyCluster(wall, c, info, wall.prints[0]?.frame ?? makeFrame('black')));
  store.selection = null;
 }
 function finishCalibration() {
  const [a, b] = calibrating!;
  calibrating = null;
  const answer = prompt(t('這條線在牆上實際是幾公分？（例如沙發寬度 220）', 'How long is this line on the real wall, in cm? (e.g. sofa width 220)'));
  const cmLen = Number(answer);
  if (!cmLen || cmLen <= 0 || !roomAsset) return;
  // The line was measured in centimetres at the old scale; convert to room pixels first.
  const px = Math.hypot(b.x - a.x, b.y - a.y) * info.scale;
  const next = px / cmLen, ratio = info.scale / next;
  store.edit(() => {
   roomAsset.scale = next;
   // Keep prints at the same place in the photo while their real size stays the same.
   for (const p of wall.prints) {p.x *= ratio; p.y *= ratio;}
  });
  store.notify(t(`已校準：每公分 ${next.toFixed(2)} 像素`, `Calibrated: ${next.toFixed(2)} px per cm`));
 }

 async function exportMockup() {
  busy = t('產生預覽圖…', 'Rendering preview…');
  try {
   await ready('proxy', wall.prints.flatMap(p => p.content ? [p.content.photo] : []));
   if (!info.builtin) await ready('asset', [wall.room]);
   const d = source();
   if (info.builtin && !d.room) await new Promise(r => setTimeout(r, 300));
   const c = document.createElement('canvas');
   const s = Math.min(1, 4000 / Math.max(info.width, info.height));
   c.width = Math.round(info.width * s); c.height = Math.round(info.height * s);
   const ctx = c.getContext('2d')!;
   ctx.imageSmoothingQuality = 'high';
   drawWall(ctx, source(), s);
   download(await canvasBlob(c, 'image/jpeg', .9), `${project.name}_${wall.name}_room.jpg`.replace(/[\\/:*?"<>|]+/g, '-'));
   c.width = c.height = 0;
  } finally {busy = '';}
 }
 async function exportPrints() {
  const list = wall.prints.filter(p => p.content);
  if (!list.length) {store.notify(t('牆上還沒有照片', 'No photos on the wall yet')); return;}
  const files: {name: string; data: Uint8Array}[] = [], fallbacks: string[] = [];
  try {
   for (const [i, p] of list.entries()) {
    busy = `${t('輸出印刷檔', 'Exporting print files')} ${i + 1}/${list.length}`;
    const r = await exportPrint(project, p, dpi);
    if (!r) continue;
    const photo = store.photo(p.content!.photo)!;
    if (r.fallback) fallbacks.push(photo.name);
    const kind = p.frame.style === 'canvas' ? `canvas-wrap${Math.round(p.frame.depth * 10)}mm` : p.frame.style;
    files.push({name: `${String(i + 1).padStart(2, '0')}_${Math.round(p.w)}x${Math.round(p.h)}cm_${kind}_${photo.name.replace(/\.[^.]+$/, '')}.jpg`, data: r.data});
   }
   if (canPickFolder() && files.length > 1 && confirm(t('直接存到資料夾？（取消則下載 ZIP）', 'Save straight to a folder? (Cancel downloads a ZIP)'))) await saveToFolder(files);
   else for (const z of zipFiles(files, `${project.name}_${wall.name}_prints`)) download(z.blob, z.name);
   if (fallbacks.length) store.notify(t(`${fallbacks.length} 張原檔未連結，已用預覽圖輸出；請重新連結後再匯出。`, `${fallbacks.length} originals not linked; previews were used. Relink and export again.`));
  } catch (e) {store.notify(t('匯出失敗：', 'Export failed: ') + (e instanceof Error ? e.message : String(e)));}
  finally {busy = '';}
 }
 const px = (r: {x: number; y: number; w: number; h: number}) => `left:${r.x * view.k}px;top:${r.y * view.k}px;width:${r.w * view.k}px;height:${r.h * view.k}px`;
 const sizeId = (p: WallPrint) => PRINT_SIZES.find(s => Math.abs(Math.min(s.w, s.h) - Math.min(p.w, p.h)) < .6 && Math.abs(Math.max(s.w, s.h) - Math.max(p.w, p.h)) < .6)?.id ?? '';
 const inches = (cmv: number) => (cmv / 2.54).toFixed(1);
</script>

<div class="wall-editor">
 <div class="wall-stage" bind:this={host}>
  <div class="wall-canvas" style:width="{view.w}px" style:height="{view.h}px">
   <canvas bind:this={canvas} style:width="{view.w}px" style:height="{view.h}px" class:dropping class:calibrating={!!calibrating}
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} ondblclick={dbl} onwheel={wheel}></canvas>
   <div class="overlay" aria-hidden="true">
    {#each guides.x as gx (gx)}<div class="snap-line v" style="left:{gx * view.k}px"></div>{/each}
    {#each guides.y as gy (gy)}<div class="snap-line h" style="top:{gy * view.k}px"></div>{/each}
    {#each wall.prints as p (p.id)}
     {#if hover === p.id}<div class="swap-target" style={px(outer(p))}><span>⇄</span></div>{/if}
    {/each}
    {#if selected}
     <div class="item-outline" style={px(outer(selected))}>
      <span class="size-tag">{Math.round(selected.w)} × {Math.round(selected.h)} cm · {inches(selected.w)} × {inches(selected.h)} in</span>
      {#if !cropping}<span role="presentation" class="handle br" onpointerdown={e => handle(e, selected)} onpointermove={move} onpointerup={up}></span>{/if}
     </div>
    {/if}
    {#if calibrating?.length === 1}<div class="calib-dot" style="left:{calibrating[0].x * view.k}px;top:{calibrating[0].y * view.k}px"></div>{/if}
   </div>
  </div>
  {#if cropping}<p class="stage-hint">{t('拖曳調整構圖，滾輪縮放；按 Esc 完成。', 'Drag to reposition, scroll to zoom; press Esc when done.')}</p>
  {:else if calibrating}<p class="stage-hint">{t('在照片上點兩下，標出一段已知長度（例如沙發寬度）。', 'Click two points on the photo that mark a known length, such as the sofa width.')}</p>
  {:else if !wall.prints.length}<p class="stage-hint">{t('從下方影像庫把照片拖到牆上，或在右側選一個組合範本。', 'Drag photos from the image well onto the wall, or choose a cluster on the right.')}</p>{/if}
 </div>
 <aside class="inspector wall-panel">
  {#if selected}
   <section>
    <h3>{t('這幅作品', 'This print')}</h3>
    {#if selectedPhoto}<p class="hint" class:warn={ppi < 150}>{selectedPhoto.name} · {ppi} ppi {ppi < 150 ? t('（偏低，建議縮小尺寸）', '(low; consider a smaller size)') : ''}</p>{/if}
    <label class="field">{t('尺寸', 'Size')}
     <select value={sizeId(selected)} onchange={e => {const s = PRINT_SIZES.find(x => x.id === e.currentTarget.value); if (s) setSize(selected, s.w, s.h);}}>
      <option value="">{t('自訂', 'Custom')}</option>
      {#each PRINT_SIZES as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
     </select></label>
    <div class="color-row">
     <input type="number" min="5" max="400" step=".1" value={Math.round(selected.w * 10) / 10} onchange={e => store.edit(() => {selected.w = Math.max(5, +e.currentTarget.value);})} aria-label={t('寬（公分）', 'Width (cm)')}/>×
     <input type="number" min="5" max="400" step=".1" value={Math.round(selected.h * 10) / 10} onchange={e => store.edit(() => {selected.h = Math.max(5, +e.currentTarget.value);})} aria-label={t('高（公分）', 'Height (cm)')}/> cm
     <button class="small-btn" onclick={() => rotate(selected)} title={t('橫直互換', 'Rotate')}>⟲</button>
    </div>
    <h4>{t('框', 'Frame')}</h4>
    <div class="frame-grid">
     {#each FRAME_STYLES as f (f.id)}<button class:on={selected.frame.style === f.id} onclick={() => setStyle([selected], f.id)}><span class="frame-swatch" style:background={f.color} class:canvas={f.id === 'canvas'}></span>{t(f.zh, f.en)}</button>{/each}
    </div>
    {#if selected.frame.style === 'canvas'}
     <label class="field">{t('內框厚度', 'Stretcher depth')} <span>{selected.frame.depth.toFixed(1)} cm</span><input type="range" min="1.8" max="5" step=".1" value={selected.frame.depth} oninput={e => setFrame(selected, 'depth', +e.currentTarget.value)} onchange={() => store.commit()}/></label>
     <div class="seg"><button class:on={selected.frame.edge === 'mirror'} onclick={() => store.edit(() => setFrame(selected, 'edge', 'mirror'))}>{t('鏡像邊', 'Mirror edge')}</button><button class:on={selected.frame.edge === 'color'} onclick={() => store.edit(() => setFrame(selected, 'edge', 'color'))}>{t('色邊', 'Colour edge')}</button></div>
     {#if selected.frame.edge === 'color'}<div class="color-row"><input type="color" value={selected.frame.matColor} onchange={e => store.edit(() => setFrame(selected, 'matColor', e.currentTarget.value))}/></div>{/if}
    {:else if selected.frame.style !== 'none'}
     <label class="field">{t('框寬', 'Moulding width')} <span>{selected.frame.width.toFixed(1)} cm</span><input type="range" min=".8" max="8" step=".1" value={selected.frame.width} oninput={e => setFrame(selected, 'width', +e.currentTarget.value)} onchange={() => store.commit()}/></label>
     <label class="field">{t('卡紙', 'Mat')} <span>{selected.frame.mat.toFixed(1)} cm</span><input type="range" min="0" max="15" step=".5" value={selected.frame.mat} oninput={e => setFrame(selected, 'mat', +e.currentTarget.value)} onchange={() => store.commit()}/></label>
     {#if selected.frame.mat > 0}<div class="color-row"><span>{t('卡紙顏色', 'Mat colour')}</span><input type="color" value={selected.frame.matColor} onchange={e => store.edit(() => setFrame(selected, 'matColor', e.currentTarget.value))}/></div>{/if}
    {/if}
    {#if selected.content}
     <h4>{t('構圖', 'Crop')}</h4>
     <label class="field">{t('縮放', 'Zoom')}<input type="range" min="1" max="4" step=".01" bind:value={selected.content.zoom} onchange={() => store.commit()}/></label>
     <div class="row-buttons">
      <button class:on={cropping === selected.id} onclick={() => {if (cropping) {cropping = null; store.commit();} else cropping = selected.id;}}>⌗ {cropping ? t('完成', 'Done') : t('拖曳構圖', 'Reposition')}</button>
      <button onclick={() => store.edit(() => {selected.content!.flip = !selected.content!.flip;})}>⇋ {t('翻轉', 'Flip')}</button>
     </div>
    {/if}
    <div class="row-buttons wrap">
     <button onclick={() => duplicate(selected)}>⧉ {t('複製 (D)', 'Duplicate (D)')}</button>
     <button onclick={() => store.edit(() => setStyle(wall.prints, selected.frame.style))}>{t('框套用全部', 'Frame to all')}</button>
     <button class="danger" onclick={() => removePrint(selected)}>✕ {t('刪除', 'Delete')}</button>
    </div>
   </section>
  {/if}
  <section>
   <h3>{t('組合範本', 'Clusters')}</h3>
   <div class="cluster-grid">
    {#each CLUSTERS as c (c.id)}
     <button onclick={() => cluster(c.id)} title={t(c.zh, c.en)}>
      <svg viewBox="-110 -70 220 140" aria-hidden="true">{#each c.prints as p, i (i)}<rect x={p.dx - p.w / 2} y={p.dy - p.h / 2} width={p.w} height={p.h} rx="1"/>{/each}</svg>
      <span>{t(c.zh, c.en)}</span>
     </button>
    {/each}
   </div>
   <p class="hint">{t('套用範本會保留牆上已有的照片。尺寸可再個別調整。', 'Clusters keep the photos already on the wall; adjust sizes afterwards.')}</p>
  </section>
  <section>
   <h3>{t('房間', 'Room')}</h3>
   {#if info.builtin}
    <div class="color-row"><span>{t('牆面顏色', 'Wall colour')}</span><input type="color" bind:value={wall.wallColor} onchange={() => store.commit()}/>
     {#each ['#e9e4dc', '#f4f2ee', '#d9dcd6', '#c9d3d8', '#3c4148', '#e6d6c3'] as c (c)}<button class="swatch" style:background={c} onclick={() => store.edit(() => {wall.wallColor = c;})} aria-label={c}></button>{/each}</div>
   {:else}
    <button class="btn" onclick={() => calibrating = []}>📏 {t('校準尺寸', 'Calibrate size')}</button>
    <p class="hint">{t('客戶的房間照片需要校準一次，作品才會以真實比例顯示。', 'Calibrate a client room photo once so prints show at their real size.')}</p>
   {/if}
   <p class="hint">{t('在下方「房間」分頁可換房間或上傳客戶的房間照片。', 'Change rooms or upload a client’s room photo in the Rooms tab below.')}</p>
  </section>
  <section>
   <h3>{t('匯出', 'Export')}</h3>
   <button class="btn block" onclick={exportMockup} disabled={!!busy}>{t('房間預覽圖 (JPG)', 'Room preview (JPG)')}</button>
   <label class="field">{t('印刷解析度', 'Print resolution')}<select bind:value={dpi}>{#each [300, 240, 200, 150] as v (v)}<option value={v}>{v} DPI</option>{/each}</select></label>
   <button class="btn primary block" onclick={exportPrints} disabled={!!busy || !wall.prints.some(p => p.content)}>{t('各幅印刷檔（原檔輸出）', 'Print files (from originals)')}</button>
   <p class="hint">{t('畫布會自動加上側邊（鏡像或色邊）與包邊預留。', 'Canvas wraps include the sides (mirror or colour) and extra to staple.')}</p>
   {#if busy}<p class="hint">{busy}</p>{/if}
  </section>
 </aside>
</div>
