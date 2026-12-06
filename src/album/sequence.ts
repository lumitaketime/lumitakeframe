// Photos in the order they appear in an album, card or slideshow, renamed with a number pattern
// such as "Wedding_0001.jpg" or "IMG_1234_001.jpg". The album itself is not exported here: this
// hands the client or lab the original photo files, numbered in album order.
import type {Design, Photo, Project, Show, Spread} from './model.ts';
import {blockLayout, type AspectOf} from './layout.ts';
import {geometry, pageMap} from './units.ts';

/** rows: left to right, then down. columns: top to bottom, then right. Left page before right. */
export type ReadOrder = 'rows' | 'columns';
export interface SequenceOptions {
 cover: boolean;
 order: ReadOrder;
 /** Number a photo every time it appears instead of only the first time. */
 repeats: boolean;
 /** Add photos the album does not use after the album photos, in project order. */
 unused: boolean;
}
export interface SequenceItem {
 photo: string;
 /** Page number, 0 for the cover and for photos outside the album. */
 page: number;
 /** Placed in the album, as opposed to added from the unused photos. */
 placed: boolean;
}
interface Placed { photo: string; x: number; y: number; w: number; h: number; side: number }

/** Groups cells into rows (or columns) and reads each group across. */
function readCells(list: Placed[], order: ReadOrder): Placed[] {
 const [a, b, size] = order === 'rows' ? ['y', 'x', 'h'] as const : ['x', 'y', 'w'] as const;
 const sorted = [...list].sort((p, q) => p[a] - q[a] || p[b] - q[b]);
 const bands: Placed[][] = [];
 let end = -Infinity;
 for (const c of sorted) {
  // A cell joins the current band when its middle lies within the band's first cell.
  if (bands.length && c[a] + c[size] / 2 < end) bands[bands.length - 1].push(c);
  else {bands.push([c]); end = c[a] + c[size];}
 }
 return bands.flatMap(g => g.sort((p, q) => p[b] - q[b] || p[a] - q[a]));
}

/** Photos of one spread in reading order, with the page each sits on (0 or 1 within the spread). */
export function spreadOrder(spread: Spread, design: Design, aspectOf: AspectOf, order: ReadOrder): {photo: string; side: number}[] {
 const g = geometry(design.spec, spread.kind);
 const split = g.fold ?? (spread.kind === 'cover' && g.spine ? g.spine.x + g.spine.w / 2 : undefined);
 const cells: Placed[] = [];
 for (const it of spread.items) {
  if (it.t !== 'block') continue;
  for (const c of blockLayout(it, aspectOf).cells) {
   if (!c.leaf.photo) continue;
   cells.push({photo: c.leaf.photo, x: c.x, y: c.y, w: c.w, h: c.h, side: split !== undefined && c.x + c.w / 2 > split ? 1 : 0});
  }
 }
 return [0, 1].flatMap(side => readCells(cells.filter(c => c.side === side), order)).map(c => ({photo: c.photo, side: c.side}));
}

function finish(items: SequenceItem[], photos: Photo[], o: Pick<SequenceOptions, 'repeats' | 'unused'>): SequenceItem[] {
 const known = new Set(photos.map(p => p.id));
 const seen = new Set<string>(), out: SequenceItem[] = [];
 for (const it of items) {
  if (!known.has(it.photo) || (!o.repeats && seen.has(it.photo))) continue;
  seen.add(it.photo); out.push(it);
 }
 if (o.unused) {
  const used = new Set(items.map(i => i.photo));
  for (const p of [...photos].sort((a, b) => a.order - b.order)) if (!used.has(p.id)) out.push({photo: p.id, page: 0, placed: false});
 }
 return out;
}

/** Photos of a design in book order: the cover first when asked, then each spread page by page. */
export function designSequence(design: Design, photos: Photo[], aspectOf: AspectOf, o: SequenceOptions): SequenceItem[] {
 const items: SequenceItem[] = [];
 if (o.cover && design.cover) for (const c of spreadOrder(design.cover, design, aspectOf, o.order)) items.push({photo: c.photo, page: 0, placed: true});
 const map = pageMap(design);
 design.spreads.forEach((s, i) => {
  for (const c of spreadOrder(s, design, aspectOf, o.order)) items.push({photo: c.photo, page: map[i][Math.min(c.side, map[i].length - 1)], placed: true});
 });
 return finish(items, photos, o);
}

/** Photos of a slideshow in slide order; album spreads on slides add their photos in reading order. */
export function showSequence(show: Show, project: Project, aspectOf: AspectOf, o: SequenceOptions): SequenceItem[] {
 const items: SequenceItem[] = [];
 show.slides.forEach((s, i) => {
  if (s.t === 'photo') items.push({photo: s.photo, page: i + 1, placed: true});
  else if (s.t === 'spread') {
   const d = project.designs.find(x => x.id === s.design), sp = d && [...d.spreads, d.cover].find(x => x?.id === s.spread);
   if (d && sp) for (const c of spreadOrder(sp, d, aspectOf, o.order)) items.push({photo: c.photo, page: i + 1, placed: true});
  } else if (s.t === 'wall') {
   for (const p of project.walls.find(w => w.id === s.wall)?.prints ?? []) if (p.content?.photo) items.push({photo: p.content.photo, page: i + 1, placed: true});
  }
 });
 return finish(items, project.photos, o);
}

export interface NameOptions {
 /** Pattern with {n} number, {name} original name, {page}, {album}, {project} and {date}. */
 template: string;
 digits: number;
 start: number;
 step: number;
 /** Extension of every output file, or keep each original's extension. */
 ext: 'keep' | 'jpg';
 lower: boolean;
}
export const TOKENS = ['{n}', '{name}', '{page}', '{album}', '{project}', '{date}'] as const;

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]+/g;
export const cleanName = (s: string) => s.replace(ILLEGAL, '-').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
export function splitExt(name: string): [string, string] {
 const m = /^(.*?)(\.[A-Za-z0-9]{1,5})$/.exec(name);
 return m && m[1] ? [m[1], m[2]] : [name, ''];
}
const EXT_OF: Record<string, string> = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif', 'image/avif': '.avif'};
function stamp(ms: number | undefined): string {
 if (!ms) return '';
 const d = new Date(ms), z = (v: number) => String(v).padStart(2, '0');
 return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}`;
}

/**
 * New file names for a sequence. Names stay unique ignoring letter case, as on macOS and
 * Windows; a pattern without {n} gets "_2", "_3" on repeats.
 */
export function sequenceNames(items: {photo: Photo; page: number}[], o: NameOptions, ctx: {album: string; project: string}): string[] {
 const maxPage = Math.max(0, ...items.map(i => i.page));
 const pageDigits = Math.max(2, String(maxPage).length);
 const last = o.start + o.step * Math.max(0, items.length - 1);
 const digits = Math.max(1, Math.min(9, Math.max(o.digits, String(Math.abs(last)).length)));
 const taken = new Set<string>();
 return items.map((it, i) => {
  const [base, origExt] = splitExt(it.photo.name);
  const n = String(o.start + o.step * i).padStart(digits, '0');
  const values: Record<string, string> = {
   n, name: base, page: String(it.page).padStart(pageDigits, '0'), album: ctx.album, project: ctx.project,
   date: stamp(it.photo.taken ?? it.photo.modified),
  };
  let stem = cleanName(o.template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m)) || n;
  let ext = o.ext === 'jpg' ? '.jpg' : origExt || EXT_OF[it.photo.type] || '.jpg';
  if (o.lower) {stem = stem.toLowerCase(); ext = ext.toLowerCase();}
  let name = stem + ext;
  for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${stem}_${k}${ext}`;
  taken.add(name.toLowerCase());
  return name;
 });
}

/** Comma separated list of new names, original names and pages, for the lab or for records. */
export function sequenceCsv(rows: {name: string; original: string; page: number; placed: boolean}[]): string {
 const q = (s: string) => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
 const lines = ['#,file,original,page', ...rows.map((r, i) => [i + 1, q(r.name), q(r.original), r.placed ? (r.page || 'cover') : ''].join(','))];
 return '﻿' + lines.join('\r\n') + '\r\n';
}
