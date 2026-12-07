// One renderer for every surface: editor canvas, planner thumbnails, print export strips
// and slideshow frames. Coordinates are millimetres scaled by px-per-mm.
import type {Block, Decor, Leaf, Rect, Spec, Spread, TextItem} from './model.ts';
import {blockLayout, placePhoto, type AspectOf} from './layout.ts';
import {geometry} from './units.ts';

export type Source = CanvasImageSource & {width: number; height: number};
export interface DrawContext {
 spec: Spec; spread: Spread;
 /** Pixels per millimetre. */
 scale: number;
 /** Millimetre offset of the canvas origin, for drawing a region of the spread. */
 originX?: number; originY?: number;
 aspectOf: AspectOf;
 /** Original pixel size, used so crops match on every source resolution. */
 sizeOf: (photoId: string) => {w: number; h: number};
 image: (photoId: string) => Source | undefined;
 asset: (assetId: string) => Source | undefined;
 /** Already cropped and scaled photo for a leaf (export path); drawn into its clip rectangle. */
 prepared?: (leafId: string) => Source | undefined;
 hide?: Set<string>;
 placeholders?: boolean;
 /** Text printed in the corner of each photo, such as its file name. */
 label?: (photoId: string) => string | undefined;
}

export function drawSpread(ctx: CanvasRenderingContext2D, d: DrawContext) {
 const g = geometry(d.spec, d.spread.kind), k = d.scale;
 ctx.save();
 ctx.scale(k, k);
 ctx.translate(-(d.originX ?? 0), -(d.originY ?? 0));
 drawBackground(ctx, d, g.w, g.h, g.fold);
 for (const item of d.spread.items) {
  if (d.hide?.has(item.id)) continue;
  if (item.t === 'block') drawBlock(ctx, item, d);
  else if (item.t === 'text') {ctx.save(); ctx.scale(1 / k, 1 / k); drawText(ctx, item, k); ctx.restore();}
  else drawDecor(ctx, item, d);
 }
 ctx.restore();
}

function drawBackground(ctx: CanvasRenderingContext2D, d: DrawContext, w: number, h: number, fold?: number) {
 const bg = d.spread.bg;
 ctx.fillStyle = bg.color || '#ffffff';
 ctx.fillRect(0, 0, w, h);
 if (fold !== undefined) {
  if (bg.left) {ctx.fillStyle = bg.left; ctx.fillRect(0, 0, fold, h);}
  if (bg.right) {ctx.fillStyle = bg.right; ctx.fillRect(fold, 0, w - fold, h);}
 }
 const tex = bg.asset ? d.asset(bg.asset) : undefined;
 if (tex) drawCover(ctx, tex, {x: 0, y: 0, w, h});
}
export function drawCover(ctx: CanvasRenderingContext2D, img: Source, r: Rect, cx = .5, cy = .5) {
 const s = Math.max(r.w / img.width, r.h / img.height), dw = img.width * s, dh = img.height * s;
 ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
 ctx.drawImage(img, r.x - (dw - r.w) * cx, r.y - (dh - r.h) * cy, dw, dh);
 ctx.restore();
}
export function drawContain(ctx: CanvasRenderingContext2D, img: Source, r: Rect) {
 const s = Math.min(r.w / img.width, r.h / img.height), dw = img.width * s, dh = img.height * s;
 ctx.drawImage(img, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
}

function roundRect(ctx: CanvasRenderingContext2D, r: Rect, radius: number) {
 ctx.beginPath();
 const rr = Math.max(0, Math.min(radius, r.w / 2, r.h / 2));
 if (rr > 0 && typeof ctx.roundRect === 'function') ctx.roundRect(r.x, r.y, r.w, r.h, rr);
 else ctx.rect(r.x, r.y, r.w, r.h);
}
function rgba(hex: string, alpha: number): string {
 const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
 const v = m ? parseInt(m[1], 16) : 0;
 return `rgba(${v >> 16 & 255},${v >> 8 & 255},${v & 255},${Math.max(0, Math.min(1, alpha))})`;
}

export function drawBlock(ctx: CanvasRenderingContext2D, b: Block, d: DrawContext) {
 const layout = blockLayout(b, d.aspectOf), k = d.scale;
 for (const cell of layout.cells) {
  // An empty frame of a ready-made layout shows only while editing; exports leave it out.
  if (!cell.leaf.photo && d.placeholders === false) continue;
  const size = d.sizeOf(cell.leaf.photo);
  const place = placePhoto(cell, cell.leaf, size.w, size.h, b.fill, b.align, b.valign);
  const clip = place.clip;
  if (b.shadow.opacity > 0) {
   ctx.save();
   const rad = b.shadow.angle * Math.PI / 180;
   // Canvas shadow values are in device pixels and ignore the transform.
   ctx.shadowColor = rgba(b.shadow.color, b.shadow.opacity);
   ctx.shadowBlur = b.shadow.blur * k;
   ctx.shadowOffsetX = Math.cos(rad) * b.shadow.distance * k;
   ctx.shadowOffsetY = Math.sin(rad) * b.shadow.distance * k;
   ctx.fillStyle = '#ffffff';
   roundRect(ctx, clip, b.radius); ctx.fill();
   ctx.restore();
  }
  ctx.save();
  roundRect(ctx, clip, b.radius); ctx.clip();
  drawLeafImage(ctx, cell.leaf, place, size, d);
  ctx.restore();
  const text = d.label?.(cell.leaf.photo);
  if (text) {
   ctx.save();
   const fs = Math.max(2.2, Math.min(5, clip.h * .06));
   ctx.font = `500 ${fs}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
   const tw = ctx.measureText(text).width;
   ctx.fillStyle = 'rgba(0,0,0,.62)'; ctx.fillRect(clip.x, clip.y, Math.min(clip.w, tw + fs), fs * 1.5);
   ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, clip.x + fs / 2, clip.y + fs * .75, clip.w - fs);
   ctx.restore();
  }
  if (b.stroke > 0) {
   ctx.save();
   ctx.strokeStyle = b.strokeColor; ctx.lineWidth = b.stroke;
   const s = b.stroke / 2;
   roundRect(ctx, {x: clip.x + s, y: clip.y + s, w: clip.w - b.stroke, h: clip.h - b.stroke}, Math.max(0, b.radius - s));
   ctx.stroke();
   ctx.restore();
  }
 }
}
function drawLeafImage(ctx: CanvasRenderingContext2D, l: Leaf, place: ReturnType<typeof placePhoto>, size: {w: number; h: number}, d: DrawContext) {
 const prepared = d.prepared?.(l.id);
 if (prepared) {ctx.drawImage(prepared, place.clip.x, place.clip.y, place.clip.w, place.clip.h); return;}
 const img = d.image(l.photo);
 if (!img) {
  if (d.placeholders !== false) {
   ctx.fillStyle = '#d9d9de'; ctx.fillRect(place.clip.x, place.clip.y, place.clip.w, place.clip.h);
  }
  return;
 }
 const dest = place.dest;
 if (l.flip) {
  ctx.translate(dest.x * 2 + dest.w, 0); ctx.scale(-1, 1);
 }
 // Source may be a proxy: the destination already reflects the original's aspect.
 void size;
 ctx.drawImage(img, dest.x, dest.y, dest.w, dest.h);
}

function drawDecor(ctx: CanvasRenderingContext2D, item: Decor, d: DrawContext) {
 const img = d.asset(item.asset);
 if (!img) return;
 ctx.save(); ctx.globalAlpha = item.opacity;
 drawContain(ctx, img, item);
 ctx.restore();
}

export const PT = 25.4 / 72;
const cjk = /[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
export function fontString(t: TextItem, px: number) {
 return `${t.italic ? 'italic ' : ''}${t.bold ? '700' : '400'} ${px}px ${t.font}`;
}
function measure(ctx: CanvasRenderingContext2D, s: string, tracking: number) {
 return ctx.measureText(s).width + (tracking ? tracking * Math.max(0, [...s].length - 1) : 0);
}
/** Greedy line breaking: spaces for Latin words, any character for CJK. */
export function wrapLines(ctx: CanvasRenderingContext2D, text: string, width: number, tracking = 0): string[] {
 const out: string[] = [];
 for (const para of text.split('\n')) {
  if (!para) {out.push(''); continue;}
  const tokens = para.match(/[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|\s+|[^\s\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+/g) ?? [para];
  let line = '';
  for (const tok of tokens) {
   const next = line + tok;
   if (line && measure(ctx, next.trimEnd(), tracking) > width) {
    out.push(line.trimEnd());
    line = /^\s+$/.test(tok) ? '' : tok;
    while (!cjk.test(line) && line.length > 1 && measure(ctx, line, tracking) > width) {
     let cut = line.length - 1;
     while (cut > 1 && measure(ctx, line.slice(0, cut), tracking) > width) cut--;
     out.push(line.slice(0, cut)); line = line.slice(cut);
    }
   } else line = next;
  }
  out.push(line.trimEnd());
 }
 return out;
}
/** Draws a text box; scale converts millimetres to pixels. The context must be untransformed for the box. */
export function drawText(ctx: CanvasRenderingContext2D, t: TextItem, scale: number) {
 const px = t.size * PT * scale, lineH = px * t.leading, tracking = t.tracking * px;
 const vertical = t.rotate === 90 || t.rotate === 270;
 const boxW = (vertical ? t.h : t.w) * scale;
 ctx.save();
 ctx.translate((t.x + t.w / 2) * scale, (t.y + t.h / 2) * scale);
 // Rotation is counter-clockwise, as print layout tools usually describe it.
 ctx.rotate(-t.rotate * Math.PI / 180);
 const w = boxW, h = (vertical ? t.w : t.h) * scale;
 ctx.translate(-w / 2, -h / 2);
 ctx.font = fontString(t, px);
 ctx.fillStyle = t.color; ctx.strokeStyle = t.color;
 ctx.textBaseline = 'alphabetic';
 const lines = wrapLines(ctx, t.text, w, tracking);
 const ascent = px * .8;
 lines.forEach((line, i) => {
  const y = i * lineH + (lineH - px) / 2 + ascent;
  const last = i === lines.length - 1 || t.text.split('\n').length > 1 && line === '';
  const lw = measure(ctx, line, tracking);
  let x = t.align === 'center' ? (w - lw) / 2 : t.align === 'right' ? w - lw : 0;
  if (t.align === 'justify' && !last && /\s/.test(line)) {
   const words = line.split(/\s+/), gaps = words.length - 1;
   const extra = (w - words.reduce((s, wd) => s + measure(ctx, wd, tracking), 0)) / gaps;
   let pen = 0;
   for (const wd of words) {drawRun(ctx, wd, pen, y, tracking); pen += measure(ctx, wd, tracking) + extra;}
   x = 0;
  } else drawRun(ctx, line, x, y, tracking);
  if (t.underline && line) {
   ctx.lineWidth = Math.max(1, px * .06);
   ctx.beginPath(); ctx.moveTo(t.align === 'justify' && !last ? 0 : x, y + px * .12); ctx.lineTo(t.align === 'justify' && !last ? w : x + lw, y + px * .12); ctx.stroke();
  }
 });
 ctx.restore();
}
function drawRun(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, tracking: number) {
 if (!tracking) {ctx.fillText(s, x, y); return;}
 let pen = x;
 for (const ch of s) {ctx.fillText(ch, pen, y); pen += ctx.measureText(ch).width + tracking;}
}

/** Page shading for the unused half when a single page sits on the right or left of a book. */
export function singleSide(spread: Spread): 'left' | 'right' | undefined { return spread.kind === 'single' ? spread.side : undefined; }
