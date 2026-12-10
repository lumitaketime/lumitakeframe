<script lang="ts">
 // Delivers the photos of an album, card or slideshow as files numbered in album order, such as
 // "IMG_1234_001.jpg" or "Wedding_0001.jpg". The pattern, numbering and output are all adjustable
 // and the new names update as you type.
 import {onDestroy} from 'svelte';
 import {store} from '../store.svelte.ts';
 import {cancelJob, finished, jobFor, jobLabel, leftLabel, track} from '../jobs.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import type {Photo} from '../model.ts';
 import {designSequence, sequenceCsv, sequenceNames, showSequence, TOKENS, type NameOptions, type ReadOrder, type SequenceItem} from '../sequence.ts';
 import {folderSink, runRenumber, zipSink, type RenumberOptions} from '../export/renumber.ts';
 import {canPickFolder} from '../export/exporter.ts';
 import {hasOriginal} from '../images.ts';
 import {links, relinkFiles} from '../importer.svelte.ts';
 import {pickFiles} from '../assets.ts';

 let {source = store.currentId, onclose}: {source?: string; onclose: () => void} = $props();
 const project = store.project!;
 interface Saved { order: ReadOrder; repeats: boolean; unused: boolean; cover: boolean; names: NameOptions; out: RenumberOptions; csv: boolean; folder: boolean }
 const saved = (() => {try {return JSON.parse(localStorage.getItem('album-renumber') ?? 'null') as Partial<Saved> | null;} catch {return null;}})();
 const sources = [
  ...project.designs.map(d => ({id: d.id, name: d.name, kind: d.kind === 'album' ? t('相簿', 'Album') : t('卡片', 'Card')})),
  ...project.shows.map(s => ({id: s.id, name: s.name, kind: t('幻燈片', 'Slideshow')})),
 ];
 // svelte-ignore state_referenced_locally
 let from = $state(sources.some(s => s.id === source) ? source : sources[0]?.id ?? '');
 let order = $state<ReadOrder>(saved?.order ?? 'rows');
 let repeats = $state(saved?.repeats ?? false);
 let unused = $state(saved?.unused ?? false);
 let cover = $state(saved?.cover ?? true);
 let names = $state<NameOptions>({template: '{name}_{n}', digits: 3, start: 1, step: 1, ext: 'keep', lower: false, ...saved?.names});
 let out = $state<RenumberOptions>({format: 'original', quality: .92, edge: 0, ...saved?.out});
 let csv = $state(saved?.csv ?? false);
 let folder = $state((saved?.folder ?? true) && canPickFolder());
 /** These photos' export, which keeps running when the dialog is closed. */
 const job = $derived(jobFor(from, 'photos'));
 const running = $derived(!!job);
 let open = true;
 onDestroy(() => {open = false;});
 let result = $state<{count: number; fallbacks: string[]; failed: string[]; where: string} | null>(null);
 let field: HTMLInputElement | undefined = $state();

 const design = $derived(project.designs.find(d => d.id === from));
 const show = $derived(project.shows.find(s => s.id === from));
 const label = $derived(design?.name ?? show?.name ?? '');
 const byId = $derived(new Map(project.photos.map(p => [p.id, p])));
 const sequence = $derived.by((): SequenceItem[] => {
  const o = {cover, order, repeats, unused};
  if (design) return designSequence(design, project.photos, store.aspectOf, o);
  if (show) return showSequence(show, project, store.aspectOf, o);
  return [];
 });
 const rows = $derived(sequence.map(s => ({photo: byId.get(s.photo) as Photo, page: s.page, placed: s.placed})));
 const renamed = $derived(sequenceNames(rows, {...names, ext: out.format === 'jpeg' ? 'jpg' : names.ext}, {album: label, project: project.name}));
 const preview = $derived(rows.length <= 9 ? rows.map((_, i) => i) : [0, 1, 2, 3, 4, 5, -1, rows.length - 2, rows.length - 1]);
 const missing = $derived.by(() => {void links.tick; return rows.filter(r => !hasOriginal(r.photo)).length;});
 const noNumber = $derived(!names.template.includes('{n}'));

 const presets: [string, string, string, number][] = [
  ['檔名_001', 'Name_001', '{name}_{n}', 3],
  ['001_檔名', '001_Name', '{n}_{name}', 3],
  ['自訂名稱_0001', 'Custom_0001', `${project.name}_{n}`, 4],
  ['相簿_頁碼_序號', 'Album_page_number', '{album}_p{page}_{n}', 3],
 ];
 const tokenLabel: Record<string, [string, string]> = {
  '{n}': ['序號', 'Number'], '{name}': ['原檔名', 'File name'], '{page}': ['頁碼', 'Page'],
  '{album}': ['相簿名稱', 'Album'], '{project}': ['專案名稱', 'Project'], '{date}': ['拍攝日期', 'Date taken'],
 };
 function insert(token: string) {
  const el = field;
  const a = el?.selectionStart ?? names.template.length, b = el?.selectionEnd ?? a;
  names.template = names.template.slice(0, a) + token + names.template.slice(b);
  requestAnimationFrame(() => {el?.focus(); el?.setSelectionRange(a + token.length, a + token.length);});
 }
 async function relink(dir: boolean) { relinkFiles(await pickFiles('image/*,.heic,.heif', true, dir)); }

 async function start() {
  if (!rows.length) return;
  try {localStorage.setItem('album-renumber', JSON.stringify({order, repeats, unused, cover, names, out, csv, folder} satisfies Saved));} catch {/* optional */}
  const base = `${project.name}_${label}`.replace(/[\\/:*?"<>|]+/g, '-');
  // Ask for the folder first, while the click still counts as a user action.
  const sink = folder ? await folderSink() : zipSink(base);
  if (!sink) {store.notify(t('未選擇資料夾', 'No folder chosen')); return;}
  result = null;
  const entries = $state.snapshot(rows.map((r, i) => ({photo: r.photo, name: renamed[i]})));
  const extra = csv ? [{name: `${base}.csv`, blob: new Blob([sequenceCsv(rows.map((r, i) => ({name: renamed[i], original: r.photo.name, page: r.page, placed: r.placed})))], {type: 'text/csv'})}] : [];
  const title = `${project.name} · ${label}`, total = entries.length, opts = $state.snapshot(out) as RenumberOptions;
  try {
   let cancelled = false;
   const r = await track({kind: 'photos', project: project.id, target: from, title}, async (progress, cancel) => {
    progress(0, total);
    const r = await runRenumber(project, entries, opts, sink, extra, (done, name) => progress(done, total, name), cancel);
    cancelled = cancel.cancel;
    return r;
   });
   if (cancelled) store.notify(t(`已取消，已輸出 ${r.count} 張`, `Cancelled after ${r.count} photos`));
   else finished(t(`「${title}」已輸出 ${r.count} 張照片`, `"${title}": ${r.count} photos exported`));
   if (open) result = {...r, where: folder ? t('資料夾', 'the folder') : t(' ZIP', 'a ZIP')};
  } catch (e) {
   store.notify(t('輸出失敗：', 'Export failed: ') + (e instanceof Error ? e.message : String(e)));
  }
 }
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="renumber-title">
  <div class="modal-head">
   <h2 id="renumber-title">{t('依相簿順序輸出照片', 'Photos in album order')}</h2>
   <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}>✕</button>
  </div>
  <p class="hint">{t('照著相簿排好的順序，把照片檔重新編號命名後輸出，例如要交付或送印的精修檔。相簿本身不受影響。', 'Exports the photo files renumbered in the order they appear in the album, for example to deliver retouched files. The album itself is unchanged.')}</p>

  <div class="rn-grid">
   <section>
    <h4>{t('順序', 'Order')}</h4>
    <label class="field">{t('依照', 'Follow')}
     <select bind:value={from}>{#each sources as s (s.id)}<option value={s.id}>{s.kind} · {s.name}</option>{/each}</select>
    </label>
    <div class="seg" role="group" aria-label={t('同一頁內的順序', 'Order on a page')}>
     <button class:on={order === 'rows'} onclick={() => order = 'rows'}>{t('橫向：左→右，再往下', 'Rows: left to right')}</button>
     <button class:on={order === 'columns'} onclick={() => order = 'columns'}>{t('直向：上→下，再往右', 'Columns: top to bottom')}</button>
    </div>
    {#if design?.cover?.items.length}<label class="toggle"><input type="checkbox" bind:checked={cover}/> {t('封面照片排在最前面', 'Cover photos first')}</label>{/if}
    <label class="toggle"><input type="checkbox" bind:checked={repeats}/> {t('重複使用的照片每次都輸出', 'Export a photo each time it appears')}</label>
    <label class="toggle"><input type="checkbox" bind:checked={unused}/> {t('沒放進相簿的照片接在最後', 'Add unused photos at the end')}</label>

    <h4>{t('檔名', 'File names')}</h4>
    <div class="chips">{#each presets as [zh, en, tpl, d] (zh)}<button class="chip" class:on={names.template === tpl && names.digits === d} onclick={() => {names.template = tpl; names.digits = d;}}>{t(zh, en)}</button>{/each}</div>
    <label class="field">{t('命名規則（可直接輸入文字）', 'Pattern (type any text)')}
     <input bind:this={field} bind:value={names.template} spellcheck="false" class="mono" aria-describedby="rn-tokens"/>
    </label>
    <div class="chips tokens" id="rn-tokens">
     {#each TOKENS as tk (tk)}<button class="chip" onclick={() => insert(tk)} title={tk}>＋ {t(...tokenLabel[tk])}</button>{/each}
    </div>
    {#if noNumber}<p class="hint warn">{t('規則裡沒有 {n}，同名的檔案會自動加上 _2、_3。', 'The pattern has no {n}; repeated names get _2, _3.')}</p>{/if}
    <div class="rn-numbers">
     <label class="field">{t('位數', 'Digits')}
      <div class="seg">{#each [2, 3, 4, 5] as d (d)}<button class:on={names.digits === d} onclick={() => names.digits = d}>{'0'.repeat(d - 1)}1</button>{/each}</div>
     </label>
     <label class="field">{t('起始', 'Start')}<input type="number" min="0" step="1" bind:value={names.start}/></label>
     <label class="field">{t('間隔', 'Step')}<input type="number" min="1" step="1" bind:value={names.step}/></label>
    </div>
    <label class="toggle"><input type="checkbox" bind:checked={names.lower}/> {t('檔名全部小寫', 'Lower-case names')}</label>
   </section>

   <section>
    <h4>{t('預覽', 'Preview')} <small>{t(`共 ${rows.length} 個檔案`, `${rows.length} files`)}</small></h4>
    {#if rows.length}
     <table class="rn-preview" data-testid="renumber-preview">
      <thead><tr><th>#</th><th>{t('頁', 'Page')}</th><th>{t('原檔名', 'Original')}</th><th>{t('新檔名', 'New name')}</th></tr></thead>
      <tbody>
       {#each preview as i, k (k)}
        {#if i < 0}<tr class="gap"><td colspan="4">⋮</td></tr>
        {:else}<tr><td>{i + 1}</td><td>{rows[i].placed ? rows[i].page || t('封面', 'Cover') : '—'}</td><td class="orig">{rows[i].photo.name}</td><td class="new">{renamed[i]}</td></tr>{/if}
       {/each}
      </tbody>
     </table>
    {:else}
     <p class="hint">{t('這個項目裡還沒有照片。', 'There are no photos in this item yet.')}</p>
    {/if}

    <h4>{t('輸出', 'Output')}</h4>
    <div class="seg">
     <button class:on={out.format === 'original'} onclick={() => out.format = 'original'}>{t('原始檔案', 'Original files')}</button>
     <button class:on={out.format === 'jpeg'} onclick={() => out.format = 'jpeg'}>{t('轉成 JPEG', 'Convert to JPEG')}</button>
    </div>
    <p class="hint">{out.format === 'original'
     ? t('原檔直接複製，不重新壓縮，畫質與 EXIF 完整保留；HEIC、PNG 會維持原格式。', 'Files are copied unchanged, keeping full quality and EXIF; HEIC and PNG stay as they are.')
     : t('每張重新編碼成 sRGB JPEG，可縮小尺寸；EXIF 不會保留。', 'Each photo is re-encoded as an sRGB JPEG and can be resized; EXIF is not kept.')}</p>
    {#if out.format === 'jpeg'}
     <div class="rn-numbers">
      <label class="field">{t('品質', 'Quality')} <span>{Math.round(out.quality * 100)}</span><input type="range" min=".6" max="1" step=".01" bind:value={out.quality}/></label>
      <label class="field">{t('長邊', 'Long edge')}<select bind:value={out.edge}><option value={0}>{t('原尺寸', 'Full size')}</option>{#each [6000, 4096, 3000, 2048, 1600] as v (v)}<option value={v}>{v} px</option>{/each}</select></label>
     </div>
    {/if}
    {#if canPickFolder()}
     <div class="seg">
      <button class:on={folder} onclick={() => folder = true}>{t('存到資料夾', 'Save to a folder')}</button>
      <button class:on={!folder} onclick={() => folder = false}>{t('下載 ZIP', 'Download ZIP')}</button>
     </div>
    {/if}
    <label class="toggle"><input type="checkbox" bind:checked={csv}/> {t('附上對照表 (CSV：新檔名、原檔名、頁碼)', 'Include a list (CSV: new name, original, page)')}</label>
   </section>
  </div>

  {#if missing > 0}
   <div class="relink-bar">
    <span>⚠ {t(`${missing} 張原檔未連結，會改用預覽圖（長邊 1600 px）輸出。`, `${missing} originals are not linked; preview images (1600 px) would be used.`)}</span>
    <button class="chip" onclick={() => relink(true)}>{t('重新連結資料夾', 'Relink folder')}</button>
    <button class="chip" onclick={() => relink(false)}>{t('選取檔案', 'Choose files')}</button>
   </div>
  {/if}
  {#if job}
   <div class="import-progress"><span>{jobLabel(job)}</span><progress max={job.total} value={job.done}></progress><button class="chip" onclick={() => cancelJob(job.id)}>{t('取消', 'Cancel')}</button></div>
   <p class="hint">{leftLabel(job)}{leftLabel(job) ? ' · ' : ''}{t('可以關閉這個視窗繼續編輯或回到首頁。', 'You can close this to keep working or go home.')}</p>
  {/if}
  {#if result}
   <p class="hint ok">✓ {t(`已輸出 ${result.count} 張照片到${result.where}`, `Exported ${result.count} photos to ${result.where}`)}</p>
   {#if result.fallbacks.length}<p class="hint warn">{t('以下照片用預覽圖輸出：', 'These used preview images:')} {result.fallbacks.slice(0, 12).join(', ')}{result.fallbacks.length > 12 ? '…' : ''}</p>{/if}
   {#if result.failed.length}<p class="hint warn">{t('以下照片無法讀取：', 'These could not be read:')} {result.failed.slice(0, 12).join(', ')}</p>{/if}
  {/if}
  <div class="modal-actions">
   <button class="btn" onclick={onclose}>{running ? t('在背景繼續', 'Keep it running') : t('關閉', 'Close')}</button>
   <button class="btn primary" onclick={start} disabled={running || !rows.length}>{running ? t('輸出中…', 'Exporting…') : t(`輸出 ${rows.length} 張照片`, `Export ${rows.length} photos`)}</button>
  </div>
 </div>
</div>
