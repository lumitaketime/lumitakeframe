// Photo pool: every photo of the project on one large board, like files on a desktop. Photos
// can be dragged anywhere, sorted into a grid by time, name or rating, and dragged from there
// into the album. Positions are slot centres in board units; each photo is fitted into a
// CELL × CELL square. Pure helpers live here; the board itself is in Pool.svelte.
import type {Photo, Rect} from './model.ts';

export const CELL = 160;
export const GAP = 28;
export const PITCH = CELL + GAP;

export type Pos = [number, number];
export interface Board { pos: Record<string, Pos> }
export type PoolSort = 'date' | 'name' | 'rating' | 'import' | 'random';

/** Size of a photo of the given aspect fitted into its slot. */
export function fitBox(aspect: number): {w: number; h: number} {
 const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1.5;
 return a >= 1 ? {w: CELL, h: CELL / a} : {w: CELL * a, h: CELL};
}

/** Slot centres for ids laid out in rows of cols, starting at the top-left slot centre. */
export function gridPositions(ids: string[], cols: number, origin: Pos = [CELL / 2, CELL / 2]): Map<string, Pos> {
 const c = Math.max(1, Math.floor(cols)), out = new Map<string, Pos>();
 ids.forEach((id, i) => out.set(id, [origin[0] + (i % c) * PITCH, origin[1] + Math.floor(i / c) * PITCH]));
 return out;
}

/** Columns that make a grid of n photos roughly match the shape of a w × h view. */
export function columnsFor(n: number, w: number, h: number): number {
 if (n <= 1) return 1;
 const aspect = Math.max(.3, Math.min(6, w / Math.max(1, h)));
 return Math.max(1, Math.min(n, Math.round(Math.sqrt(n * aspect))));
}

/** Reading order of positioned photos: rows from the top, each row left to right. */
export function readingOrder(pos: Record<string, Pos>, ids: string[]): string[] {
 const list = ids.filter(id => pos[id]).sort((a, b) => pos[a][1] - pos[b][1] || pos[a][0] - pos[b][0]);
 const rows: string[][] = [];
 let top = -Infinity;
 for (const id of list) {
  // Photos whose centres are within half a slot of the row's first photo share the row.
  if (rows.length && pos[id][1] - top < CELL / 2) rows[rows.length - 1].push(id);
  else {rows.push([id]); top = pos[id][1];}
 }
 return rows.flatMap(r => r.sort((a, b) => pos[a][0] - pos[b][0] || pos[a][1] - pos[b][1]));
}

/** Ids in the chosen order. Random is repeatable for a given seed. */
export function poolOrder(photos: Photo[], by: PoolSort, seed = 1): string[] {
 const list = photos.map((p, i) => ({p, i}));
 const time = (p: Photo) => p.taken ?? p.modified;
 const name = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
 if (by === 'date') list.sort((a, b) => time(a.p) - time(b.p) || name.compare(a.p.name, b.p.name));
 else if (by === 'name') list.sort((a, b) => name.compare(a.p.name, b.p.name) || a.i - b.i);
 else if (by === 'rating') list.sort((a, b) => b.p.rating - a.p.rating || Number(b.p.favorite) - Number(a.p.favorite) || time(a.p) - time(b.p));
 else if (by === 'random') {
  let s = seed >>> 0 || 1;
  const rnd = () => {s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296;};
  for (let i = list.length - 1; i > 0; i--) {const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]];}
 }
 return list.map(x => x.p.id);
}

/** Bounds of the slots of the given positions. */
export function slotBounds(pos: Record<string, Pos>, ids: string[]): Rect | undefined {
 let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
 for (const id of ids) {
  const p = pos[id];
  if (!p) continue;
  x0 = Math.min(x0, p[0] - CELL / 2); y0 = Math.min(y0, p[1] - CELL / 2);
  x1 = Math.max(x1, p[0] + CELL / 2); y1 = Math.max(y1, p[1] + CELL / 2);
 }
 return x0 === Infinity ? undefined : {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}

/**
 * Positions for photos that have none yet (new imports): rows below everything already on
 * the board, in the given order. Returns only the new positions.
 */
export function placeNew(pos: Record<string, Pos>, all: string[], missing: string[], cols: number): Map<string, Pos> {
 if (!missing.length) return new Map();
 const b = slotBounds(pos, all.filter(id => pos[id]));
 const origin: Pos = b ? [b.x + CELL / 2, b.y + b.h + GAP * 2 + CELL / 2] : [CELL / 2, CELL / 2];
 const width = b ? Math.max(cols, Math.round((b.w + GAP) / PITCH)) : cols;
 return gridPositions(missing, width, origin);
}

/** A compact block of slots for photos dropped at a point, centred on it. */
export function clusterAt(ids: string[], at: Pos): Map<string, Pos> {
 const cols = Math.ceil(Math.sqrt(ids.length));
 const rows = Math.ceil(ids.length / Math.max(1, cols));
 return gridPositions(ids, cols, [at[0] - (cols - 1) * PITCH / 2, at[1] - (rows - 1) * PITCH / 2]);
}

export interface View { x: number; y: number; k: number }
export const MIN_ZOOM = .06, MAX_ZOOM = 4;
/** View that shows the rectangle in a w × h screen area with a margin. */
export function fitView(r: Rect | undefined, w: number, h: number, margin = 32): View {
 if (!r || w <= 0 || h <= 0) return {x: 0, y: 0, k: 1};
 const k = Math.max(MIN_ZOOM, Math.min(1.25, (w - margin * 2) / r.w, (h - margin * 2) / r.h));
 return {k, x: w / 2 - (r.x + r.w / 2) * k, y: h / 2 - (r.y + r.h / 2) * k};
}
/** Zooms by factor around the screen point (sx, sy), keeping the board point under it still. */
export function zoomAt(v: View, factor: number, sx: number, sy: number): View {
 const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.k * factor));
 const wx = (sx - v.x) / v.k, wy = (sy - v.y) / v.k;
 return {k, x: sx - wx * k, y: sy - wy * k};
}

/** Ids whose fitted photo rectangle meets the board rectangle r. */
export function inRect(pos: Record<string, Pos>, ids: string[], aspectOf: (id: string) => number, r: Rect): string[] {
 return ids.filter(id => {
  const p = pos[id];
  if (!p) return false;
  const b = fitBox(aspectOf(id));
  return p[0] + b.w / 2 >= r.x && p[0] - b.w / 2 <= r.x + r.w && p[1] + b.h / 2 >= r.y && p[1] - b.h / 2 <= r.y + r.h;
 });
}
