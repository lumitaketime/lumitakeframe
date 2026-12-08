// Downscaling shared by the page (canvas elements) and the preview worker (OffscreenCanvas).
export type Surface = HTMLCanvasElement | OffscreenCanvas;
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Source = CanvasImageSource & {width: number; height: number};
export interface Crop {x: number; y: number; w: number; h: number}

/** Downscales with repeated halving so large reductions stay sharp in every browser. */
export function downscale<C extends Surface>(make: (w: number, h: number) => C, src: Source, w: number, h: number, crop?: Crop, flip = false): C {
 const c = crop ?? {x: 0, y: 0, w: src.width, h: src.height};
 const context = (s: C) => {const ctx = s.getContext('2d') as Context; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; return ctx;};
 let source: Source = src, sx = c.x, sy = c.y, sw = c.w, sh = c.h;
 let temp: C | undefined;
 while (sw / 2 > w * 1.05 && sh / 2 > h * 1.05) {
  const next = make(Math.max(1, Math.round(sw / 2)), Math.max(1, Math.round(sh / 2)));
  context(next).drawImage(source, sx, sy, sw, sh, 0, 0, next.width, next.height);
  if (temp) {temp.width = temp.height = 0;}
  temp = next; source = next; sx = 0; sy = 0; sw = next.width; sh = next.height;
 }
 const out = make(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
 const ctx = context(out);
 if (flip) {ctx.translate(out.width, 0); ctx.scale(-1, 1);}
 ctx.drawImage(source, sx, sy, sw, sh, 0, 0, out.width, out.height);
 if (temp) {temp.width = temp.height = 0;}
 return out;
}
/** The size that fits within `edge` on the long side, never enlarged. */
export const fit = (w: number, h: number, edge: number) => {const k = Math.min(1, edge / Math.max(w, h)); return {w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k))};};
