<script lang="ts">
 // Help: the workflow in four steps, every shortcut, and the print words people trip over.
 import {t} from '../i18n.svelte.ts';
 import Icon from './Icon.svelte';
 import {buildLabel, clearEntries, entries, summary} from '../diagnostics.ts';

 let {onclose, ontour}: {onclose: () => void; ontour?: () => void} = $props();
 const mac = typeof navigator !== 'undefined' && /Mac|iPad|iPhone/.test(navigator.platform || navigator.userAgent);
 const mod = mac ? '⌘' : 'Ctrl';
 const keys: [string[], string, string][] = [
  [['←', '→'], '上／下一個跨頁', 'Previous / next spread'],
  [['↑', '↓'], '切換版型變化', 'Step through layout variations'],
  [['M'], '鏡像目前跨頁', 'Mirror the spread'],
  [['T'], '新增文字', 'Add text'],
  [['Tab'], '劇院模式（全螢幕預覽）；幻燈片與相片牆全螢幕播放', 'Theater (full-screen preview); play a slideshow or photo wall full screen'],
  [[mod, 'Z'], '復原', 'Undo'],
  [['⇧', mod, 'Z'], '重做', 'Redo'],
  [['⌫'], '移除選取的照片或物件', 'Remove the selected photo or item'],
  [['Esc'], '取消選取、結束裁切', 'Deselect, finish cropping'],
  [['⇧', '點選'], 'IG 貼文：選擇多個', 'Posts: select several'],
  [['←', '↑', '→', '↓'], 'IG 貼文：微調選取的項目（加 ⇧ 一次 5 mm）', 'Posts: nudge the selection (with ⇧, 5 mm)'],
  [[mod, 'D'], 'IG 貼文：複製選取的項目', 'Posts: duplicate the selection'],
  [['⌥', '拖曳'], 'IG 貼文：拖曳時不對齊', 'Posts: drag without snapping'],
  [['?'], '開啟這份說明', 'Open this help'],
 ];
 // Diagnostics: errors kept on this device, copied by hand when asking for help.
 let errors = $state(entries().length);
 let copied = $state(false);
 async function copyReport() {
  const text = await summary();
  try {await navigator.clipboard.writeText(text); copied = true; setTimeout(() => copied = false, 2000);}
  catch {prompt(t('複製這段文字', 'Copy this text'), text);}
 }
 const words: [string, string, string, string][] = [
  ['出血', 'Bleed', '印刷後會被裁掉的外圍。滿版照片要延伸到這裡，裁切後才不會露白邊。', 'The outer band cut off after printing. Full-bleed photos must reach it so no white edge shows.'],
  ['安全邊界', 'Safe area', '文字和人臉放在這條線以內，就不會被裁到或太靠近邊緣。', 'Keep text and faces inside this line so nothing gets trimmed or crowds the edge.'],
  ['裝訂線', 'Gutter', '跨頁中間被書背吃掉的區域，避免把人臉或重點放在這裡。', 'The band at the fold that the binding swallows; keep faces and key details out of it.'],
  ['跨頁', 'Spread', '翻開相簿時左右兩頁一起看的畫面。', 'The two facing pages seen together when the album lies open.'],
  ['時間軸切點', 'Timeline cut', '時間軸上的橘色分隔線，決定哪些照片放在同一個跨頁。', 'The orange marks on the timeline that decide which photos share a spread.'],
 ];
</script>

<div class="modal-back" role="presentation" onclick={e => {if (e.target === e.currentTarget) onclose();}}>
 <div class="modal wide help-sheet" role="dialog" aria-modal="true" aria-labelledby="help-title">
  <div class="modal-head"><h2 id="help-title">{t('說明與快捷鍵', 'Help and shortcuts')}</h2>
   {#if ontour}<button class="chip" onclick={ontour} data-testid="help-tour"><Icon name="play" size={14}/>{t('重新看導覽', 'Watch the tour again')}</button>{/if}
   <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}><Icon name="close"/></button></div>
  <div class="help-grid">
   <section>
    <h3>{t('做一本相簿的四個步驟', 'Four steps to an album')}</h3>
    <ol class="help-steps">
     <li><b>{t('整理照片', 'Photos')}</b>{t('匯入整個資料夾，在圖池或選片裡挑選、評分、排順序；圖池的「✦ 智慧分組」可先依場景、連拍、色調等分堆，之後照片仍可自由拖動。', 'Import the whole folder, then pick, rate and order photos on the pool board or in Cull; Smart groups on the pool sorts them into heaps by scene, bursts, colour and more, which you can still rearrange freely.')}</li>
     <li><b>{t('排版設計', 'Design')}</b>{t('用自動排版產生整本（「極簡留白」每個跨頁一兩張照片），再用時間軸切分跨頁、右側挑版型、在畫布上拖拉微調。', 'Auto design the book (Minimal puts one or two photos on each spread), then cut spreads on the timeline, pick layouts on the right and fine-tune on the canvas.')}</li>
     <li><b>{t('預覽校稿', 'Preview')}</b>{t('開啟預覽視窗或劇院模式（Tab）逐頁翻閱：可抓住頁角用手翻（預覽視窗翻頁時主畫面會跟著換），在跨頁上留下修改備註。', 'Open the preview window or theater mode (Tab) and turn the pages, by hand from a page corner if you like (the main window follows the preview window), leaving notes on spreads.')}</li>
     <li><b>{t('輸出', 'Export')}</b>{t('輸出印刷檔，或依相簿順序重新編號輸出 JPEG。', 'Export print files, or the JPEGs renumbered in album order.')}</li>
    </ol>
    <h3>{t('IG 貼文', 'Instagram posts')}</h3>
    <ul class="help-list">
     <li>{t('「新增作品 → IG 貼文」：自動挑照片排好整篇，或選「空白開始」自己挑版型。', 'New item → Instagram post: let it pick and lay out photos, or Start blank and choose layouts yourself.')}</li>
     <li>{t('下方「加一張」從版型庫挑一個加在後面；「版型」換掉選取這張的排法。跨兩張的版型會讓照片接過接縫。', 'Slide (bottom bar) adds a slide from the layout library; Layout changes the selected slide. Two-slide layouts carry photos across the seam.')}</li>
     <li>{t('空框裡點 ＋ 挑照片，或按「自動放照片」一次填滿；選好的照片會先放。', 'Tap + in an empty frame to choose its photo, or Auto fill to fill them all; selected photos go first.')}</li>
     <li>{t('排好的一張可以從 ⋯ 存成「我的版型」，下次在版型庫最上面。', 'Save a slide you like from ⋯ as your own layout; it appears first in the library.')}</li>
    </ul>
    <h3>{t('在畫布上', 'On the canvas')}</h3>
    <ul class="help-list">
     <li>{t('把照片拖到另一張照片中央＝替換或交換；拖到邊緣＝插在那一側；拖到空白處＝加入並重新排版。', 'Drop a photo on the middle of another to replace or swap, on an edge to insert on that side, on empty space to add and lay out again.')}</li>
     <li>{t('拖曳照片之間的縫隙＝兩邊一起調整大小；選取照片後拖四個角＝縮放這張。', 'Drag the gap between photos to resize both; select a photo and drag its corners to resize it.')}</li>
     <li>{t('雙擊照片＝裁切構圖，拖曳移動、滑桿或滾輪縮放。', 'Double-click a photo to crop: drag to move, use the slider or scroll to zoom.')}</li>
     <li>{t('拖著照片停在上方 ‹ › 約半秒＝翻到前後跨頁再放；也可以直接放到時間軸上的任何跨頁。', 'Hold a dragged photo over ‹ › above for half a second to turn to the spread before or after and drop it there, or drop it on any spread in the timeline.')}</li>
     <li>{t('時間軸上抓住跨頁名稱左右拖＝整個跨頁換位置；總覽裡直接拖縮圖也可以。', 'Drag a spread by its name along the timeline to move the whole spread; in the overview, drag its picture.')}</li>
     <li>{t('自由擺放開啟時，選取照片後工具列最前面的「✥ 移動」＝拖動整組。', 'With free placement on, Move at the front of the photo toolbar drags the whole group.')}</li>
    </ul>
   </section>
   <section>
    <h3>{t('快捷鍵', 'Shortcuts')}</h3>
    <dl class="help-keys">
     {#each keys as [k, zh, en] (zh)}<dt>{#each k as part (part)}<kbd>{part}</kbd>{/each}</dt><dd>{t(zh, en)}</dd>{/each}
    </dl>
    <h3>{t('名詞解釋', 'Glossary')}</h3>
    <dl class="help-words">
     {#each words as [zh, en, dz, de] (zh)}<dt>{t(zh, en)}</dt><dd>{t(dz, de)}</dd>{/each}
    </dl>
    <h3>{t('診斷資訊', 'Diagnostics')}</h3>
    <p class="hint" data-testid="help-diagnostics">{t('版本', 'Version')} {buildLabel()} · {errors ? t(`記錄了 ${errors} 個錯誤`, `${errors} error${errors > 1 ? 's' : ''} recorded`) : t('沒有錯誤記錄', 'No errors recorded')}。{t('記錄只存在這台裝置。複製的內容有版本、瀏覽器、儲存空間、這次使用中最慢的編輯與儲存時間和錯誤，不含照片或檔名；回報問題時可以貼給開發者，送出前可先看過。', 'Kept only on this device. The copy has the version, browser, storage, the slowest edit and save this session and the errors, never photos or file names; paste it into a bug report after reading it over.')}</p>
    <div class="row-buttons">
     <button class="chip" onclick={copyReport} data-testid="help-copy-diagnostics"><Icon name={copied ? 'check' : 'copy'} size={14}/>{copied ? t('已複製', 'Copied') : t('複製診斷資訊', 'Copy diagnostics')}</button>
     {#if errors}<button class="chip" onclick={() => {clearEntries(); errors = 0;}}>{t('清除記錄', 'Clear')}</button>{/if}
    </div>
   </section>
  </div>
 </div>
</div>
