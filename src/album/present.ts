// Client display for in-person sales: a second window on a projector or TV shows what the
// presenter chooses, kept in sync over a BroadcastChannel. Both windows read the same project
// from IndexedDB, so messages only carry what to show. Pure helpers live here; window handling
// is in presenter.svelte.ts and the client view in ClientDisplay.svelte.
import type {Rect} from './model.ts';

export const CHANNEL = 'lumitake-album-display';

/** What the client window shows when it follows the presenter. */
export type Scene =
 | {t: 'none'}
 | {t: 'spread'; design: string; spread: string}
 | {t: 'photo'; photo: string}
 | {t: 'photos'; photos: string[]}
 | {t: 'wall'; wall: string}
 | {t: 'show'; show: string; playing: boolean; time: number; at: number};

/**
 * follow: mirror the presenter's current view. hold: keep showing what is on screen while the
 * presenter works privately. black and logo: blank or studio screens between topics.
 */
export type ScreenMode = 'follow' | 'hold' | 'black' | 'logo';
export type WallView = 'room' | 'actual';

export interface DisplayState {
 project: string | null;
 /** When the project was last saved; the client reloads it when this changes. */
 saved: number;
 screen: ScreenMode;
 scene: Scene;
 wallView: WallView;
 /** CSS pixels per centimetre on the projected wall. */
 pxPerCm: number;
 calibrate: boolean;
 /** Length of the calibration ruler in centimetres. */
 ruler: number;
 /** Full-resolution file of a photo scene whose original is linked only in the presenter window. */
 original?: Blob;
}
export type ToClient = {type: 'state'; state: DisplayState} | {type: 'close'};
/** goto: the preview window turned to another spread of the design on show; the main window follows. */
export type ToPresenter = {type: 'hello'} | {type: 'status'; w: number; h: number; fullscreen: boolean} | {type: 'bye'} | {type: 'goto'; design: string; spread: string};

/** The editor's spread index for a spread id: -1 for the cover, undefined when the design has no such spread. */
export function spreadIndexOf(d: {cover?: {id: string}; spreads: {id: string}[]}, spread: string): number | undefined {
 if (d.cover?.id === spread) return -1;
 const i = d.spreads.findIndex(s => s.id === spread);
 return i >= 0 ? i : undefined;
}

/**
 * Turns the preview window asked for that the main window has not shown yet. A state naming one
 * of them answers it and the ones before; any other new spread means the main window moved on by
 * itself, and the preview follows it again.
 */
export function settleAsked(asked: string[], shown: string, before: string): {asked: string[]; follow: boolean} {
 const k = asked.indexOf(shown);
 if (k >= 0) {const rest = asked.slice(k + 1); return {asked: rest, follow: !rest.length};}
 return shown !== before ? {asked: [], follow: true} : {asked, follow: false};
}

/** About 96 CSS pixels per inch, the usual desktop monitor, before calibration. */
export const DEFAULT_PX_PER_CM = 96 / 2.54;

/** What the presenter is looking at, collected from the editor. */
export interface PresenterView {
 browser?: {mode: 'grid' | 'loupe' | 'compare' | 'survey'; current: string; compare: string[]; survey: string[]};
 design?: string;
 spread?: string;
 wall?: string;
 show?: string;
 playback?: {show: string; playing: boolean; time: number; at: number};
}

/** Picks the scene for the client: the image browser first, then the item being edited. */
export function sceneOf(v: PresenterView): Scene {
 const b = v.browser;
 if (b) {
  if (b.mode === 'compare' && b.compare.length > 1) return {t: 'photos', photos: b.compare.slice(0, 2)};
  if (b.mode === 'survey' && b.survey.length > 1) return {t: 'photos', photos: b.survey.slice(0, 12)};
  if (b.current) return {t: 'photo', photo: b.current};
 }
 if (v.design && v.spread) return {t: 'spread', design: v.design, spread: v.spread};
 if (v.wall) return {t: 'wall', wall: v.wall};
 if (v.show) {
  const p = v.playback?.show === v.show ? v.playback : undefined;
  return {t: 'show', show: v.show, playing: p?.playing ?? false, time: p?.time ?? 0, at: p?.at ?? 0};
 }
 return {t: 'none'};
}

/** Slideshow time for a playback scene at wall-clock time now (ms), clamped to the show. */
export function playhead(s: {playing: boolean; time: number; at: number}, now: number, total: number): number {
 const t = s.playing ? s.time + (now - s.at) / 1000 : s.time;
 return Math.max(0, Math.min(total, t));
}
/** Stops a playing scene at the given time, for holding the current frame. */
export function freeze<T extends Scene>(s: T, now: number, total: number): T {
 return s.t === 'show' && s.playing ? {...s, playing: false, time: playhead(s, now, total), at: now} : s;
}

/** New scale after measuring a ruler that should be `target` cm and measures `measured` cm on the wall. */
export function calibrate(pxPerCm: number, target: number, measured: number): number {
 if (!(target > 0) || !(measured > 0)) return pxPerCm;
 return Math.max(2, Math.min(400, pxPerCm * target / measured));
}

export function bounds(rects: Rect[]): Rect | undefined {
 if (!rects.length) return undefined;
 const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
 const r = Math.max(...rects.map(q => q.x + q.w)), b = Math.max(...rects.map(q => q.y + q.h));
 return {x, y, w: r - x, h: b - y};
}

/**
 * Places wall art at real size in the middle of the screen. box is in centimetres and w, h in
 * CSS pixels; returns the offset in pixels, whether it fits and the projected area in cm.
 */
export function actualSize(box: Rect | undefined, pxPerCm: number, w: number, h: number): {x: number; y: number; fits: boolean; screen: {w: number; h: number}} {
 const screen = {w: w / pxPerCm, h: h / pxPerCm};
 if (!box) return {x: 0, y: 0, fits: true, screen};
 return {
  x: w / 2 - (box.x + box.w / 2) * pxPerCm,
  y: h / 2 - (box.y + box.h / 2) * pxPerCm,
  fits: box.w <= screen.w + 1e-6 && box.h <= screen.h + 1e-6,
  screen,
 };
}

/** Columns and rows that give n photos of the given aspect the largest cells in a w × h area. */
export function gridOf(n: number, w: number, h: number, aspect = 1.5): {cols: number; rows: number} {
 let best = {cols: 1, rows: Math.max(1, n)}, size = -1;
 for (let cols = 1; cols <= Math.max(1, n); cols++) {
  const rows = Math.ceil(n / cols);
  const cell = Math.min(w / cols / aspect, h / rows);
  if (cell > size + 1e-9) {size = cell; best = {cols, rows};}
 }
 return best;
}

/** Ruler length shown for calibration: the chosen length, shortened in 10 cm steps to fit 90% of the width. */
export function rulerLength(ruler: number, pxPerCm: number, width: number): number {
 const room = width * .9 / pxPerCm;
 if (ruler <= room) return ruler;
 return Math.max(10, Math.floor(room / 10) * 10);
}
