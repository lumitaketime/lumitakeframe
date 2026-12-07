// Presenter side of the client display: opens the client window, on another screen when the
// browser allows it, and keeps it showing what the presenter chooses.
import {store} from './store.svelte.ts';
import {t} from './i18n.svelte.ts';
import {sessionOriginals} from './images.ts';
import {inApp} from './desktop.ts';
import {CHANNEL, DEFAULT_PX_PER_CM, freeze, sceneOf, spreadIndexOf, type DisplayState, type PresenterView, type Scene, type ScreenMode, type ToClient, type ToPresenter, type WallView} from './present.ts';

const SETTINGS = 'album-display';
const saved = (() => {try {return JSON.parse(localStorage.getItem(SETTINGS) ?? 'null') as {pxPerCm?: number; ruler?: number; wallView?: WallView} | null;} catch {return null;}})();

export const display = $state({
 /** A client window has answered in the last few seconds. */
 connected: false,
 size: {w: 0, h: 0},
 fullscreen: false,
 screen: 'follow' as ScreenMode,
 wallView: saved?.wallView ?? 'room' as WallView,
 pxPerCm: saved?.pxPerCm ?? DEFAULT_PX_PER_CM,
 ruler: saved?.ruler ?? 100,
 calibrate: false,
 /** What the client is showing, for the control panel. */
 shown: {t: 'none'} as Scene,
});
/** Parts of the presenter's view that live inside components. */
export const live = $state<{browser?: PresenterView['browser']; playback?: PresenterView['playback']}>({});

let channel: BroadcastChannel | undefined;
let win: Window | null = null;
let lastSeen = 0;
/** Mode to return to after a black or studio screen. */
let before: ScreenMode = 'follow';
/** What stays on the client while the presenter works privately. */
let held: Pick<DisplayState, 'project' | 'saved' | 'scene'> | undefined;

function view(): PresenterView {
 const v: PresenterView = {browser: store.browser.open ? live.browser : undefined};
 if (store.design) {v.design = store.design.id; v.spread = store.spread?.id;}
 else if (store.wall) v.wall = store.wall.id;
 else if (store.show) {v.show = store.show.id; v.playback = live.playback;}
 return v;
}
function current(): Pick<DisplayState, 'project' | 'saved' | 'scene'> {
 return {project: store.project?.id ?? null, saved: store.savedAt, scene: sceneOf(view())};
}
function state(): DisplayState {
 const base = display.screen === 'hold' && held ? held : current();
 let original: Blob | undefined;
 // A linked original exists only in this window, so send the file along for a sharp full-screen photo.
 if (base.scene.t === 'photo') {const p = store.photo(base.scene.photo); if (p && !p.stored) original = sessionOriginals().get(p.id);}
 return {...base, screen: display.screen, wallView: display.wallView, pxPerCm: display.pxPerCm, calibrate: display.calibrate, ruler: display.ruler, original};
}
function post(m: ToClient) { try {channel?.postMessage(m);} catch {/* The window may be closing. */} }

/** Starts listening for client windows and mirroring the editor; returns a cleanup function. */
export function initPresenter(): () => void {
 if (typeof BroadcastChannel === 'undefined') return () => undefined;
 channel = new BroadcastChannel(CHANNEL);
 channel.onmessage = (e: MessageEvent<ToPresenter>) => {
  const m = e.data;
  if (m.type === 'bye') {display.connected = false; return;}
  lastSeen = Date.now(); display.connected = true;
  if (m.type === 'status') {display.size = {w: m.w, h: m.h}; display.fullscreen = m.fullscreen;}
  // Pages turned in the preview window turn here too while it follows this window.
  if (m.type === 'goto' && display.screen === 'follow' && !store.browser.open && store.design?.id === m.design) {
   const i = spreadIndexOf(store.design, m.spread);
   if (i !== undefined && i !== store.spreadIndex) {store.spreadIndex = i; store.selection = null;}
  }
  // A new client loads the project from storage, so save pending edits first.
  if (m.type === 'hello') void store.flush().then(() => post({type: 'state', state: $state.snapshot(state()) as DisplayState}));
 };
 const stop = $effect.root(() => {
  $effect(() => {
   const s = state();
   display.shown = s.scene;
   post({type: 'state', state: $state.snapshot(s) as DisplayState});
  });
 });
 const watch = setInterval(() => {
  if (win?.closed) win = null;
  if (display.connected && Date.now() - lastSeen > 7000) display.connected = false;
 }, 1000);
 const key = (e: KeyboardEvent) => {
  if (!display.connected || e.metaKey || e.ctrlKey || e.altKey) return;
  if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  const k = e.key.toLowerCase();
  if (k === 'b') setScreen(display.screen === 'black' ? before : 'black');
  else if (k === 'h') setScreen(display.screen === 'hold' ? 'follow' : 'hold');
  else return;
  e.preventDefault(); e.stopPropagation();
 };
 addEventListener('keydown', key, true);
 return () => {stop(); clearInterval(watch); removeEventListener('keydown', key, true); channel?.close(); channel = undefined;};
}

export function setScreen(mode: ScreenMode) {
 if (mode === display.screen) return;
 if (mode === 'hold') held = {...current(), scene: freeze(sceneOf(view()), Date.now(), Number.POSITIVE_INFINITY)};
 if ((mode === 'black' || mode === 'logo') && (display.screen === 'follow' || display.screen === 'hold')) before = display.screen;
 display.screen = mode;
}
export function setWallView(v: WallView) { display.wallView = v; keep(); }
export function setScale(pxPerCm: number) { display.pxPerCm = Math.max(2, Math.min(400, pxPerCm)); keep(); }
export function setRuler(cm: number) { display.ruler = Math.max(10, Math.min(1000, Math.round(cm))); keep(); }
function keep() { try {localStorage.setItem(SETTINGS, JSON.stringify({pxPerCm: display.pxPerCm, ruler: display.ruler, wallView: display.wallView}));} catch {/* optional */} }

interface ScreenInfo { availLeft: number; availTop: number; availWidth: number; availHeight: number }
type ScreenDetails = {screens: ScreenInfo[]; currentScreen: ScreenInfo};
/** Another screen, from the Window Management API; asks for permission only when allowed to. */
async function otherScreen(ask: boolean): Promise<ScreenInfo | undefined> {
 const w = window as Window & {getScreenDetails?: () => Promise<ScreenDetails>};
 if (!w.getScreenDetails) return undefined;
 try {
  if (!ask) {
   const p = await navigator.permissions.query({name: 'window-management' as PermissionName});
   if (p.state !== 'granted') return undefined;
  }
  const d = await w.getScreenDetails();
  return d.screens.find(s => s !== d.currentScreen);
 } catch {return undefined;}
}
const URL_PATH = './album.html?display';
const NAME = 'lumitake-album-display';

/** Opens the client window, on the second screen when there is one and the browser allows it. */
export async function openDisplay() {
 if (win && !win.closed) {win.focus(); return;}
 const extended = (screen as Screen & {isExtended?: boolean}).isExtended === true;
 if (inApp()) {
  // The Mac app puts the window full screen on the other screen itself.
  win = window.open(URL_PATH, NAME, 'popup,width=1280,height=760');
  if (win) store.notify(extended ? t('預覽視窗已在第二螢幕全螢幕開啟。', 'The preview window is open full screen on the second screen.') : t('預覽視窗已開啟：接上投影機或電視後，把視窗拖過去，再雙擊畫面進入全螢幕。', 'Preview window opened: connect the projector or TV, drag the window there, then double-click it for full screen.'));
  return;
 }
 if (!extended) {
  // One screen (or a browser without the API): open now, while the click still counts as a user action.
  win = window.open(URL_PATH, NAME, 'popup,width=1280,height=760');
  if (!win) blocked();
  else store.notify(t('預覽視窗已開啟：拖到投影機或電視那一側，再雙擊畫面進入全螢幕。', 'Preview window opened: drag it to the projector or TV, then double-click it for full screen.'));
  return;
 }
 const granted = await otherScreen(false);
 const place = (s: ScreenInfo) => `popup,left=${s.availLeft},top=${s.availTop},width=${s.availWidth},height=${s.availHeight}`;
 win = window.open(URL_PATH, NAME, granted ? place(granted) : 'popup,width=1280,height=760');
 if (!win) {blocked(); return;}
 if (granted) return;
 // Ask for window management, then move the window onto the other screen.
 const s = await otherScreen(true);
 if (s && win && !win.closed) {
  try {win.moveTo(s.availLeft, s.availTop); win.resizeTo(s.availWidth, s.availHeight);} catch {/* The user can drag the window instead. */}
 } else store.notify(t('請把預覽視窗拖到第二螢幕，再雙擊畫面進入全螢幕。', 'Drag the preview window to the second screen, then double-click it for full screen.'));
}
function blocked() {
 store.notify(t('瀏覽器擋下了預覽視窗。請允許此網站開啟彈出式視窗，然後再按一次。', 'The browser blocked the preview window. Allow pop-ups for this site and try again.'));
}
export function closeDisplay() {
 post({type: 'close'});
 try {win?.close();} catch {/* already closed */}
 win = null; display.connected = false;
}
