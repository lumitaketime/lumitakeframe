<script lang="ts">
 // Controls for the preview window: open it, choose what it shows, how album pages change, and
 // calibrate real-size wall art on a projector.
 import {store} from '../store.svelte.ts';
 import {t, ui} from '../i18n.svelte.ts';
 import {setTurnStyle, turn, TURN_STYLES, turnName} from '../turn.svelte.ts';
 import {closeDisplay, display, openDisplay, setRuler, setScale, setScreen, setWallView} from '../presenter.svelte.ts';
 import {actualSize, bounds, calibrate, rulerLength, type ScreenMode} from '../present.ts';
 import {outer} from '../wall.ts';
 import {pageLabel, pageMap} from '../units.ts';

 let {onclose}: {onclose: () => void} = $props();
 let measured = $state<number | null>(null);
 const label = $derived.by(() => {
  const s = display.shown, p = store.project;
  if (display.screen === 'black') return t('黑畫面', 'Black screen');
  if (display.screen === 'logo' || s.t === 'none' || !p) return t('工作室畫面', 'Studio screen');
  if (s.t === 'spread') {
   const d = p.designs.find(x => x.id === s.design);
   if (!d) return '';
   const i = d.spreads.findIndex(x => x.id === s.spread);
   return `${d.name} · ${i < 0 ? t('封面', 'Cover') : t(`第 ${pageLabel(pageMap(d)[i] ?? [])} 頁`, `Pages ${pageLabel(pageMap(d)[i] ?? [])}`)}`;
  }
  if (s.t === 'photo') return p.photos.find(x => x.id === s.photo)?.name ?? '';
  if (s.t === 'photos') return t(`${s.photos.length} 張照片並排`, `${s.photos.length} photos side by side`);
  if (s.t === 'wall') return (p.walls.find(x => x.id === s.wall)?.name ?? '') + ' · ' + (display.wallView === 'actual' ? t('實際尺寸', 'Real size') : t('房間示意', 'Room view'));
  const sh = p.shows.find(x => x.id === s.show);
  return `${sh?.name ?? ''} · ${s.playing ? t('播放中', 'Playing') : t('暫停', 'Paused')}`;
 });
 const wall = $derived(display.shown.t === 'wall' ? store.project?.walls.find(w => w.id === (display.shown as {wall: string}).wall) : store.wall);
 const box = $derived(wall?.prints.length ? bounds(wall.prints.map(outer)) : undefined);
 const fit = $derived(display.size.w ? actualSize(box, display.pxPerCm, display.size.w, display.size.h) : undefined);
 const shownRuler = $derived(display.size.w ? rulerLength(display.ruler, display.pxPerCm, display.size.w) : display.ruler);
 const cm = (v: number) => Math.round(v);
 function apply() {
  if (!measured || measured <= 0) return;
  setScale(calibrate(display.pxPerCm, shownRuler, measured));
  store.notify(t(`已校正：${shownRuler} cm 的線現在會投影成 ${shownRuler} cm`, `Calibrated: the ${shownRuler} cm line now projects at ${shownRuler} cm`));
  measured = null;
 }
 const modes: [ScreenMode, string, string, string][] = [
  ['follow', '跟隨', 'Follow', ''],
  ['hold', '定格', 'Hold', 'H'],
  ['black', '黑畫面', 'Black', 'B'],
  ['logo', '工作室', 'Studio', ''],
 ];
</script>

<div class="present-panel" role="dialog" aria-label={t('預覽視窗', 'Preview window')}>
 <div class="present-head">
  <strong>{t('預覽視窗', 'Preview window')}</strong>
  {#if display.connected}
   <span class="present-status on">● {t('已連線', 'Connected')}{display.size.w ? ` · ${display.size.w}×${display.size.h}` : ''}</span>
  {:else}
   <span class="present-status">○ {t('未連線', 'Not connected')}</span>
  {/if}
  <button class="icon-btn" onclick={onclose} aria-label={t('關閉', 'Close')}>✕</button>
 </div>

 {#if !display.connected}
  <p class="hint">{t('在投影機、電視或第二台螢幕上只顯示作品，編輯工具不會出現在上面。', 'Show just the work on a projector, TV or second monitor; editing tools stay on this screen.')}</p>
  <button class="btn primary block" onclick={() => void openDisplay()}>⧉ {t('開啟預覽視窗', 'Open the preview window')}</button>
  <p class="hint">{t('有第二螢幕時，Chrome 或 Edge 會詢問是否允許「管理視窗」，允許後預覽視窗會自動放到第二螢幕。', 'With a second screen, Chrome or Edge asks to manage windows; allow it and the preview window moves there.')}</p>
 {:else}
  <div class="seg present-modes" role="group" aria-label={t('預覽視窗顯示', 'Preview shows')}>
   {#each modes as [m, zh, en, k] (m)}
    <button class:on={display.screen === m} onclick={() => setScreen(m)} title={k ? t(`快捷鍵 ${k}`, `Shortcut ${k}`) : undefined}>{t(zh, en)}{#if k}<kbd>{k}</kbd>{/if}</button>
   {/each}
  </div>
  <p class="present-now">{t('預覽視窗目前顯示：', 'Preview shows: ')}<b>{label}</b></p>
  <p class="hint">{display.screen === 'hold'
   ? t('定格中：你可以自由瀏覽或修改，預覽視窗不會跟著變。', 'Holding: browse or edit freely; the preview window stays as it is.')
   : t('跟隨時，預覽視窗顯示你目前的跨頁、選片的照片、掛畫或幻燈片。', 'When following, the preview window shows your current spread, the photo in the browser, wall art or slideshow.')}</p>
  <h4>{t('相簿換頁', 'Album pages')}</h4>
  <div class="seg" role="group" aria-label={t('相簿換頁', 'Album pages')}>
   {#each TURN_STYLES as s (s)}<button class:on={turn.style === s} onclick={() => setTurnStyle(s)}>{turnName(s, ui.lang)}</button>{/each}
  </div>
  {#if !display.fullscreen}<p class="hint warn">{t('預覽視窗還不是全螢幕：在那個視窗雙擊或按 F。', 'The preview window is not full screen yet: double-click it or press F there.')}</p>{/if}

  <h4>{t('掛畫顯示', 'Wall art')}</h4>
  <div class="seg">
   <button class:on={display.wallView === 'room'} onclick={() => setWallView('room')}>{t('房間示意', 'Room view')}</button>
   <button class:on={display.wallView === 'actual'} onclick={() => setWallView('actual')}>{t('實際尺寸投影', 'Real size')}</button>
  </div>
  {#if display.wallView === 'actual'}
   <p class="hint">{t('把投影機對著要掛畫的牆，掛畫會以真實尺寸投影，方便確認大小。', 'Point the projector at a wall and the wall art is projected at its real size.')}</p>
   {#if fit}
    <p class="hint" class:warn={box && !fit.fits}>
     {t('投影範圍', 'Projected area')} {cm(fit.screen.w)} × {cm(fit.screen.h)} cm{#if box}{' · '}{t('目前組合', 'Arrangement')} {cm(box.w)} × {cm(box.h)} cm{#if !fit.fits}{' · ⚠ '}{t('超出投影範圍', 'larger than the projection')}{/if}{/if}
    </p>
   {/if}
   <label class="toggle"><input type="checkbox" bind:checked={display.calibrate}/> {t('顯示校正尺', 'Show calibration ruler')}</label>
   {#if display.calibrate}
    <p class="hint">{t(`預覽視窗上有一條 ${shownRuler} cm 的白線。用捲尺量它投在牆上的實際長度：`, `The preview window shows a ${shownRuler} cm line. Measure it on the wall:`)}</p>
    <form class="present-row" onsubmit={e => {e.preventDefault(); apply();}}>
     <input type="number" min="1" step="0.5" bind:value={measured} placeholder={t('量到的長度', 'Measured')} aria-label={t('量到的長度 (cm)', 'Measured length (cm)')}/>
     <span>cm</span>
     <button class="chip primary" disabled={!measured}>{t('套用', 'Apply')}</button>
    </form>
    <div class="present-row">
     <button class="chip" onclick={() => setScale(display.pxPerCm / 1.01)}>− 1%</button>
     <button class="chip" onclick={() => setScale(display.pxPerCm * 1.01)}>＋ 1%</button>
     <label class="present-ruler">{t('尺長', 'Ruler')} <input type="number" min="10" max="1000" step="10" value={display.ruler} onchange={e => setRuler(Number((e.currentTarget as HTMLInputElement).value))}/> cm</label>
    </div>
   {/if}
  {/if}
  <button class="btn block" onclick={closeDisplay}>{t('關閉預覽視窗', 'Close the preview window')}</button>
 {/if}
</div>
