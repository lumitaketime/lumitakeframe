import type {Design, Rect, Spec, Spread, SpreadKind, Unit} from './model.ts';
import {uid} from './model.ts';

export const MM_PER_IN = 25.4;
export function toMm(value: number, unit: Unit, dpi = 300): number {
 if (unit === 'cm') return value * 10;
 if (unit === 'in') return value * MM_PER_IN;
 if (unit === 'px') return value / dpi * MM_PER_IN;
 return value;
}
export function fromMm(mm: number, unit: Unit, dpi = 300): number {
 if (unit === 'cm') return mm / 10;
 if (unit === 'in') return mm / MM_PER_IN;
 if (unit === 'px') return mm / MM_PER_IN * dpi;
 return mm;
}
export function formatLength(mm: number, unit: Unit, dpi = 300): string {
 const v = fromMm(mm, unit, dpi);
 const digits = unit === 'px' ? 0 : unit === 'in' ? 3 : unit === 'cm' ? 2 : 1;
 return `${Number(v.toFixed(digits))}`;
}
export const pxAt = (mm: number, dpi: number) => Math.round(mm / MM_PER_IN * dpi);

interface PresetInput {name: string; w: number; h: number; unit: Unit; lab?: string; bleed?: number; safe?: number; start?: 'left' | 'right'}
function preset(p: PresetInput): Spec {
 const w = toMm(p.w, p.unit), h = toMm(p.h, p.unit);
 return {id: 'preset:' + p.name, name: p.name, lab: p.lab ?? '', pageW: w, pageH: h, bleed: p.bleed ?? 3, safe: p.safe ?? 8,
  gutter: 6, start: p.start ?? 'left', dpi: 300, unit: p.unit, spacing: 4, buffer: 12};
}
/** Common album and card trim sizes. Exact bleed and safe values differ by lab; check the lab's own sheet. */
export const ALBUM_PRESETS: Spec[] = [
 preset({name: '30 × 30 cm', w: 30, h: 30, unit: 'cm'}),
 preset({name: '25 × 25 cm', w: 25, h: 25, unit: 'cm'}),
 preset({name: '20 × 20 cm', w: 20, h: 20, unit: 'cm'}),
 preset({name: '30 × 20 cm', w: 30, h: 20, unit: 'cm'}),
 preset({name: '40 × 30 cm', w: 40, h: 30, unit: 'cm'}),
 preset({name: '12 × 12 in', w: 12, h: 12, unit: 'in'}),
 preset({name: '10 × 10 in', w: 10, h: 10, unit: 'in'}),
 preset({name: '8 × 8 in', w: 8, h: 8, unit: 'in'}),
 preset({name: '12 × 8 in', w: 12, h: 8, unit: 'in'}),
 preset({name: '14 × 11 in', w: 14, h: 11, unit: 'in'}),
 preset({name: 'A4 橫式 Landscape', w: 297, h: 210, unit: 'mm'}),
 preset({name: 'A4 直式 Portrait', w: 210, h: 297, unit: 'mm'}),
 preset({name: '雜誌 Magazine 8.5 × 11 in', w: 8.5, h: 11, unit: 'in', start: 'right'}),
];

export interface CardPreset {id: string; zh: string; en: string; spec: Spec; layout: 'flat' | 'folded'}
function card(id: string, zh: string, en: string, w: number, h: number, unit: Unit, layout: 'flat' | 'folded'): CardPreset {
 const spec = preset({name: en, w, h, unit, safe: 5});
 spec.id = 'card:' + id; spec.buffer = 8; spec.gutter = 0; spec.spacing = 3;
 return {id, zh, en, spec, layout};
}
export const CARD_PRESETS: CardPreset[] = [
 card('flat57', '5×7 in 平面卡', '5×7 in flat card', 5, 7, 'in', 'flat'),
 card('fold57', '5×7 in 摺卡', '5×7 in folded card', 5, 7, 'in', 'folded'),
 card('post46', '4×6 in 明信片', '4×6 in postcard', 6, 4, 'in', 'flat'),
 card('sq14', '14×14 cm 方形摺卡', '14×14 cm square folded', 14, 14, 'cm', 'folded'),
 card('a5', 'A5 平面卡', 'A5 flat card', 148, 210, 'mm', 'flat'),
];
export function cardSpreads(layout: 'flat' | 'folded'): Spread[] {
 const make = (kind: SpreadKind): Spread => ({id: uid(), kind, items: [], bg: {color: '#ffffff'}, notes: []});
 return layout === 'flat' ? [make('single'), make('single')] : [make('spread'), make('spread')];
}

export function copySpec(spec: Spec, name?: string): Spec {
 return {...structuredCloneSafe(spec), id: spec.id.startsWith('preset:') || spec.id.startsWith('card:') ? uid() : spec.id, ...(name ? {name} : {})};
}
function structuredCloneSafe<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

/** Size of a spread canvas, bleed included. */
export function spreadSize(spec: Spec, kind: SpreadKind): {w: number; h: number} {
 if (kind === 'cover' && spec.cover) {
  const c = spec.cover;
  return {w: c.w * 2 + c.spine + c.wrap * 2, h: c.h + c.wrap * 2};
 }
 const pages = kind === 'single' ? 1 : 2;
 return {w: spec.pageW * pages + spec.bleed * 2, h: spec.pageH + spec.bleed * 2};
}

export interface Geometry {
 w: number; h: number; trim: Rect; safe: Rect[];
 pages: (Rect & {side: 'left' | 'right' | 'single' | 'back' | 'front'})[];
 /** Fold position, if the canvas holds two pages. */
 fold?: number; gutter?: Rect; spine?: Rect;
 /** Distance from canvas edge to cut line. */
 bleed: number;
}
export function geometry(spec: Spec, kind: SpreadKind): Geometry {
 const {w, h} = spreadSize(spec, kind);
 if (kind === 'cover' && spec.cover) {
  const c = spec.cover, b = c.wrap;
  const trim = {x: b, y: b, w: w - b * 2, h: h - b * 2};
  const back = {x: b, y: b, w: c.w, h: c.h, side: 'back' as const}, front = {x: b + c.w + c.spine, y: b, w: c.w, h: c.h, side: 'front' as const};
  const inset = (r: Rect): Rect => ({x: r.x + spec.safe, y: r.y + spec.safe, w: r.w - spec.safe * 2, h: r.h - spec.safe * 2});
  return {w, h, trim, pages: [back, front], safe: [inset(back), inset(front)], spine: {x: b + c.w, y: 0, w: c.spine, h}, bleed: b};
 }
 const b = spec.bleed, trim = {x: b, y: b, w: w - b * 2, h: h - b * 2};
 const inset = (r: Rect): Rect => ({x: r.x + spec.safe, y: r.y + spec.safe, w: r.w - spec.safe * 2, h: r.h - spec.safe * 2});
 if (kind === 'single') {
  const page = {...trim, side: 'single' as const};
  return {w, h, trim, pages: [page], safe: [inset(page)], bleed: b};
 }
 const left = {x: b, y: b, w: spec.pageW, h: spec.pageH, side: 'left' as const};
 const right = {x: b + spec.pageW, y: b, w: spec.pageW, h: spec.pageH, side: 'right' as const};
 const fold = b + spec.pageW;
 return {w, h, trim, pages: [left, right], safe: [inset(left), inset(right)], fold,
  gutter: spec.gutter > 0 ? {x: fold - spec.gutter, y: 0, w: spec.gutter * 2, h} : undefined, bleed: b};
}

/** Area in which auto design places a page's photos. */
export function designArea(spec: Spec, page: Rect & {side: string}, fold?: number): Rect {
 const m = Math.max(spec.buffer, 0);
 let x = page.x + m, r = page.x + page.w - m;
 if (fold !== undefined && page.side === 'left') r = Math.min(r, fold - Math.max(spec.gutter, m * .6));
 if (fold !== undefined && page.side === 'right') x = Math.max(x, fold + Math.max(spec.gutter, m * .6));
 return {x, y: page.y + m, w: Math.max(10, r - x), h: Math.max(10, page.h - m * 2)};
}
/** Page rectangle extended into the bleed on every side away from the fold. */
export function bleedArea(spec: Spec, page: Rect & {side: string}, fold?: number): Rect {
 const b = spec.bleed;
 const leftOpen = fold === undefined || page.side !== 'right', rightOpen = fold === undefined || page.side !== 'left';
 const x = page.x - (leftOpen ? b : 0), w = page.w + (leftOpen ? b : 0) + (rightOpen ? b : 0);
 return {x, y: page.y - b, w, h: page.h + b * 2};
}

/** Spread kinds that make up a book of the given page count. */
export function bookKinds(start: 'left' | 'right', pages: number): {kind: SpreadKind; side?: 'left' | 'right'}[] {
 const n = Math.max(2, Math.round(pages / 2) * 2);
 if (start === 'left') return Array.from({length: n / 2}, () => ({kind: 'spread' as const}));
 const out: {kind: SpreadKind; side?: 'left' | 'right'}[] = [{kind: 'single', side: 'right'}];
 for (let p = 2; p + 1 <= n - 1; p += 2) out.push({kind: 'spread'});
 out.push({kind: 'single', side: 'left'});
 return out;
}

/** Page numbers held by each spread, in book order. */
export function pageMap(design: Design): number[][] {
 let page = 1;
 return design.spreads.map(s => {
  const n = s.kind === 'single' ? 1 : 2;
  const pages = Array.from({length: n}, (_, i) => page + i);
  page += n;
  return pages;
 });
}
export function pageLabel(pages: number[], cardSides?: {zh: string; en: string}[], lang: 'zh' | 'en' = 'zh'): string {
 if (cardSides) return pages.map(p => cardSides[p - 1]?.[lang] ?? String(p)).join(' · ');
 return pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]}` : String(pages[0]);
}
export function pageCount(design: Design): number { return design.spreads.reduce((n, s) => n + (s.kind === 'single' ? 1 : 2), 0); }

/** Parses "1-4, 9, 12-20" into sorted unique page numbers within 1..max. Returns null when malformed. */
export function parseRanges(input: string, max: number): number[] | null {
 const text = input.trim();
 if (!text) return Array.from({length: max}, (_, i) => i + 1);
 const out = new Set<number>();
 for (const part of text.split(/[,，、\s]+/).filter(Boolean)) {
  const m = /^(\d+)(?:\s*[-–~]\s*(\d+))?$/.exec(part);
  if (!m) return null;
  let a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
  if (a > b) [a, b] = [b, a];
  if (a < 1 || b > max) return null;
  for (let p = a; p <= b; p++) out.add(p);
 }
 return [...out].sort((x, y) => x - y);
}
