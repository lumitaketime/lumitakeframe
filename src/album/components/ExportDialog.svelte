<script lang="ts">
 // Print, split-page, web and PDF export with page ranges, resolution check and relinking.
 import {store} from '../store.svelte.ts';
 import {t} from '../i18n.svelte.ts';
 import {pageCount, pageMap, parseRanges, pxAt} from '../units.ts';
 import {blockLayout, leaves, placePhoto} from '../layout.ts';
 import {canPickFolder, download, pickFolder, runExport, writeFolder, zipFiles, type DirectoryHandle, type ExportMode, type ExportOptions} from '../export/exporter.ts';
 import {cancelJob, finished, jobFor, jobLabel, leftLabel, track} from '../jobs.svelte.ts';
 import {onDestroy} from 'svelte';
 import {missingOriginals, relinkFiles, links} from '../importer.svelte.ts';
 import {pickFiles} from '../assets.ts';
 import {geometry} from '../units.ts';
 import {captionText} from '../post.ts';
 import Icon from './Icon.svelte';

 let {onclose, onphotos}: {onclose: () => void; onphotos?: () => void} = $props();
 const project = store.project!;
 const design = store.design!;
 const total = pageCount(design);
 const saved = (() => {try {return JSON.parse(localStorage.getItem('album-export') ?? 'null') as Partial<ExportOptions> | null;} catch {return null;}})();
 /** Instagram posts export numbered 1080 px slides (or a proof PDF). */
 const post = design.kind === 'social';
 /** Frames of ready-made layouts still waiting for a photo. */
 const emptyFrames = $derived(post ? design.spreads.reduce((n, sp) => n + sp.items.reduce((m, it) => m + (it.t === 'block' ? leaves(it.root).filter(l => !l.photo).length : 0), 0), 0) : 0);
 let mode = $state<ExportMode>(post ? (saved?.mode === 'pdf' ? 'pdf' : 'social') : saved?.mode === 'social' ? 'print' : saved?.mode ?? 'print');
 let range = $state('');
 let quality = $state(saved?.quality ?? .95);
 let prefix = $state(saved?.prefix ?? true);
 let fileNames = $state(false);
 let webEdge = $state(saved?.webEdge ?? 2048);
 let watermark = $state(saved?.watermark ?? (store.user.studio ? `© ${store.user.studio}` : ''));
 let pdfPages = $state<'spread' | 'page'>(saved?.pdfPages ?? 'spread');
 let pdfDpi = $state(saved?.pdfDpi ?? 150);
 let cover = $state(!!design.cover?.items.length);
 let toFolder = $state(false);
 /** This design's export, which keeps running when the dialog is closed. */
 const job = $derived(jobFor(design.id, 'export'));
 const running = $derived(!!job);
 let result = $state<{count: number; fallbacks: string[]} | null>(null);
 let open = true;
 onDestroy(() => {open = false;});
 const pages = $derived(parseRanges(range, total));
 const missing = $derived.by(() => {void links.tick; return missingOriginals();});
 const fromOriginals = $derived(mode === 'print' || mode === 'splits' || mode === 'social');

 /** Photos printed below the recommended resolution on the chosen pages. */
 const lowRes = $derived.by(() => {
  const want = new Set(pages ?? []), map = pageMap(design), out: {page: string; name: string; ppi: number}[] = [];
  const check = (s: typeof design.spreads[number], label: string) => {
   for (const it of s.items) if (it.t === 'block') for (const c of blockLayout(it, store.aspectOf).cells) {
    const p = store.photo(c.leaf.photo);
    if (!p) continue;
    const ppi = Math.round(25.4 / placePhoto(c, c.leaf, p.width, p.height, it.fill).scale);
    if (ppi < design.spec.dpi * .75) out.push({page: label, name: p.name, ppi});
   }
  };
  design.spreads.forEach((s, i) => {if (map[i].some(n => want.has(n))) check(s, map[i].join('–'));});
  if (cover && design.cover) check(design.cover, t('封面', 'Cover'));
  return out;
 });
 const sizeLabel = $derived.by(() => {
  const g = geometry(design.spec, 'spread'), dpi = design.spec.dpi;
  if (mode === 'social') {const s = geometry(design.spec, 'single'); return `${pxAt(s.w, dpi)} × ${pxAt(s.h, dpi)} px · ${design.spreads.length} ${t('張', 'slides')}`;}
  if (mode === 'web') return `${t('長邊', 'Long edge')} ${webEdge} px`;
  if (mode === 'pdf') return `${pdfDpi} DPI · ${pdfPages === 'page' ? t('單頁', 'single pages') : t('跨頁', 'spreads')}`;
  if (mode === 'splits') return `${pxAt(design.spec.pageW + design.spec.bleed * 2, dpi)} × ${pxAt(g.h, dpi)} px · ${dpi} DPI`;
  return `${pxAt(g.w, dpi)} × ${pxAt(g.h, dpi)} px · ${dpi} DPI`;
 });

 async function copyCaption() {
  if (!design.social) return;
  try {await navigator.clipboard.writeText(captionText(design.social)); store.notify(t('已複製文案。', 'Caption copied.'));} catch {store.notify(t('無法複製，請手動選取文字。', 'Could not copy; select the text by hand.'));}
 }
 async function relink(folder: boolean) { relinkFiles(await pickFiles('image/*,.heic,.heif', true, folder)); }
 async function start() {
  if (!pages || job) return;
  const o: ExportOptions = {mode, pages, quality, prefix, fileNames, webEdge, watermark: mode === 'web' ? watermark : '', pdfPages, pdfDpi, cover};
  try {localStorage.setItem('album-export', JSON.stringify(o));} catch {/* optional */}
  // The folder is chosen now, while the click still counts as the user's action.
  let dir: DirectoryHandle | undefined;
  if (mode !== 'pdf' && toFolder && canPickFolder()) {
   dir = await pickFolder();
   if (!dir) {store.notify(t('未選擇資料夾', 'No folder chosen')); return;}
  }
  result = null;
  const base = `${project.name}_${design.name}`, title = `${project.name} · ${design.name}`;
  try {
   const r = await track({kind: 'export', project: project.id, target: design.id, title}, async (progress, cancel) => {
    // A copy, so edits made while it runs in the background do not change it halfway.
    const copy = $state.snapshot(project) as typeof project;
    const r = await runExport(copy, copy.designs.find(d => d.id === design.id)!, o, p => progress(p.done, p.total, p.label), cancel);
    if (cancel.cancel) return null;
    progress(r.pdf ? 1 : r.files.length, r.pdf ? 1 : r.files.length, t('存檔中', 'Saving'));
    if (r.pdf) download(r.pdf, `${base}.pdf`.replace(/[\\/:*?"<>|]+/g, '-'));
    else if (dir) await writeFolder(dir, r.files);
    else for (const z of zipFiles(r.files, `${base}_${mode}`)) download(z.blob, z.name);
    return r;
   });
   if (!r) {store.notify(t('已取消匯出', 'Export cancelled')); return;}
   const count = r.pdf ? 1 : r.files.length;
   if (open) result = {count, fallbacks: r.fallbacks};
   finished(t(`「${title}」已匯出 ${count} 個檔案`, `"${title}": ${count} file(s) exported`) + (r.fallbacks.length ? t(`（${r.fallbacks.length} 張用預覽圖）`, ` (${r.fallbacks.length} from previews)`) : ''));
  } catch (e) {
   store.notify(t('匯出失敗：', 'Export failed: ') + (e instanceof Error ? e.message : String(e)));
  }
 }
 const modes: [ExportMode, string, string, string, string][] = post ? [
  ['social', 'IG 圖片', 'Instagram images', '每張一個 JPG（1080 px 寬），依輪播順序編號 01、02…', 'One 1080 px JPG per slide, numbered 01, 02… in carousel order'],
  ['pdf', '校稿 PDF', 'Proof PDF', '一份 PDF，方便看稿', 'One PDF to review'],
 ] : [
  ['print', '印刷跨頁', 'Print spreads', '整個跨頁一個檔案，含出血，用原檔輸出', 'One file per spread with bleed, from originals'],
  ['splits', '單頁分割', 'Split pages', '每頁一個檔案（印廠要求分頁時使用）', 'One file per page, for labs that want split pages'],
  ['web', '網頁／社群', 'Web & social', 'sRGB 小尺寸 JPG，可加浮水印', 'Small sRGB JPGs with an optional watermark'],
  ['pdf', '校稿 PDF', 'Proof PDF', '一份 PDF，方便看稿與標註修改', 'One PDF to review and mark up'],
 ];
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
  <div class="modal-head">
   <h2 id="export-title">{t('匯出', 'Export')} · {design.name}</h2>
   <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}>✕</button>
  </div>
  <div class="card-grid">
   {#each modes as [m, zh, en, dzh, den] (m)}<button class="choice" class:on={mode === m} onclick={() => mode = m}><strong>{t(zh, en)}</strong><small>{t(dzh, den)}</small></button>{/each}
   {#if onphotos}<button class="choice" onclick={onphotos} disabled={running}><strong>{t('照片依序編號', 'Numbered photos')} ›</strong><small>{t('依相簿順序把原始照片重新命名輸出，如 檔名_001', 'The photo files renamed in album order, e.g. Name_001')}</small></button>{/if}
  </div>
  <div class="spec-grid">
   <label class="field">{t('頁碼範圍', 'Pages')}<input bind:value={range} placeholder={t(`全部 1–${total}，例如 1-4, 9, 12-20`, `All 1–${total}, e.g. 1-4, 9, 12-20`)} class:invalid={!pages}/>{#if !pages}<em class="warn">{t('格式不正確或超出頁數', 'Invalid or out of range')}</em>{/if}</label>
   {#if design.cover && design.spec.cover}<label class="toggle"><input type="checkbox" bind:checked={cover}/> {t('包含封面', 'Include cover')}</label>{/if}
   {#if mode === 'social'}
    {#if emptyFrames}<p class="hint warn" data-testid="export-empty-frames">{t(`還有 ${emptyFrames} 個空框沒放照片，匯出時會留白。`, `${emptyFrames} empty frames have no photo yet; they export as blank space.`)}</p>{/if}
    <label class="field">{t('JPG 品質', 'JPEG quality')} <span>{Math.round(quality * 100)}</span><input type="range" min=".7" max=".95" step=".01" bind:value={quality}/></label>
    {#if design.social && (design.social.caption || design.social.hashtags.length)}
     <div class="export-caption">
      <label class="field">{t('文案', 'Caption')}<textarea rows="3" readonly value={captionText(design.social)}></textarea></label>
      <button class="chip" onclick={copyCaption}><Icon name="copy" size={14}/>{t('複製文案', 'Copy caption')}</button>
     </div>
    {/if}
   {:else if mode === 'print' || mode === 'splits'}
    <label class="field">{t('JPG 品質', 'JPEG quality')} <span>{Math.round(quality * 100)}</span><input type="range" min=".7" max="1" step=".01" bind:value={quality}/></label>
    <label class="toggle"><input type="checkbox" bind:checked={fileNames}/> {t('在照片上印檔名（挑片用）', 'Print file names on photos (for picking)')}</label>
   {:else if mode === 'web'}
    <label class="field">{t('長邊像素', 'Long edge')}<select bind:value={webEdge}>{#each [1080, 1600, 2048, 3000] as v (v)}<option value={v}>{v} px</option>{/each}</select></label>
    <label class="field">{t('浮水印文字', 'Watermark')}<input bind:value={watermark} placeholder="© Studio"/></label>
   {:else}
    <label class="field">{t('PDF 頁面', 'PDF pages')}<select bind:value={pdfPages}><option value="spread">{t('跨頁', 'Spreads')}</option><option value="page">{t('單頁', 'Single pages')}</option></select></label>
    <label class="field">{t('PDF 解析度', 'PDF resolution')}<select bind:value={pdfDpi}>{#each [100, 150, 200, 300] as v (v)}<option value={v}>{v} DPI</option>{/each}</select></label>
    <label class="toggle"><input type="checkbox" bind:checked={fileNames}/> {t('在照片上印檔名', 'Print file names on photos')}</label>
   {/if}
   <label class="toggle"><input type="checkbox" bind:checked={prefix}/> {t('檔名加上專案與相簿名稱', 'Prefix file names with project and album')}</label>
   {#if mode !== 'pdf' && canPickFolder()}<label class="toggle"><input type="checkbox" bind:checked={toFolder}/> {t('直接存到資料夾（不壓縮成 ZIP）', 'Save straight to a folder (no ZIP)')}</label>{/if}
  </div>
  <p class="hint">{t('輸出', 'Output')}: {sizeLabel}{fromOriginals ? ' · sRGB · ' + t('內嵌色彩描述檔', 'embedded profile') : ''}</p>
  {#if fromOriginals && missing > 0 && !project.storeOriginals}
   <div class="relink-bar">
    <span>⚠ {t(`${missing} 張原檔未連結，這些照片會用預覽圖輸出（解析度不足以印刷）。`, `${missing} originals are not linked; those photos would use preview images (not print quality).`)}</span>
    <button class="chip" onclick={() => relink(true)}>{t('重新連結資料夾', 'Relink folder')}</button>
    <button class="chip" onclick={() => relink(false)}>{t('選取檔案', 'Choose files')}</button>
   </div>
  {/if}
  {#if fromOriginals && lowRes.length}
   <details class="lowres">
    <summary>▲ {t(`${lowRes.length} 張照片低於建議解析度`, `${lowRes.length} photo(s) below the recommended resolution`)}</summary>
    <ul>{#each lowRes.slice(0, 40) as r, i (i)}<li><span>{t('頁', 'p.')} {r.page}</span> {r.name} <b>{r.ppi} ppi</b></li>{/each}</ul>
    <p class="hint">{post ? t('這些照片被放大超過原始解析度，在 Instagram 上可能變模糊；可縮小或換張照片。', 'These photos are enlarged beyond their resolution and may look soft on Instagram; make them smaller or swap them.') : t(`建議至少 ${Math.round(design.spec.dpi * .75)} ppi；可縮小該照片或換張照片。`, `Aim for at least ${Math.round(design.spec.dpi * .75)} ppi; make the photo smaller or swap it.`)}</p>
   </details>
  {/if}
  {#if job}
   <div class="import-progress" data-testid="export-progress"><span>{jobLabel(job)}</span><progress max={job.total} value={job.done}></progress><button class="chip" onclick={() => cancelJob(job.id)}>{t('取消', 'Cancel')}</button></div>
   <p class="hint">{leftLabel(job)}{leftLabel(job) ? ' · ' : ''}{t('可以關閉這個視窗繼續編輯或回到首頁，進度會顯示在上方列與首頁。', 'You can close this to keep working or go home; the progress stays in the top bar and on the home screen.')}</p>
  {/if}
  {#if result}
   <p class="hint ok">✓ {t(`已輸出 ${result.count} 個檔案`, `Exported ${result.count} file(s)`)}</p>
   {#if result.fallbacks.length}<p class="hint warn">{t('以下照片用預覽圖輸出，請重新連結原檔後再匯出：', 'These photos used preview images; relink their originals and export again:')} {result.fallbacks.slice(0, 12).join(', ')}{result.fallbacks.length > 12 ? '…' : ''}</p>{/if}
  {/if}
  <div class="modal-actions">
   <button class="btn" onclick={onclose}>{running ? t('在背景繼續', 'Keep it running') : t('關閉', 'Close')}</button>
   <button class="btn primary" onclick={start} disabled={running || !pages || !design.spreads.length}>{running ? t('匯出中…', 'Exporting…') : t('開始匯出', 'Export')}</button>
  </div>
 </div>
</div>
