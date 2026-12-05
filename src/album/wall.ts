// Wall art: framed prints and canvas wraps shown in a room. Print rectangles are in
// centimetres on the wall, from the top-left corner of the room image; rect is the visible
// photo, and frame and mat are drawn outside it.
import type {Frame, FrameStyle, Leaf, Project, Rect, Wall, WallPrint} from './model.ts';
import {frame as makeFrame, leaf as makeLeaf, uid} from './model.ts';
import {placePhoto} from './layout.ts';
import type {Source} from './render.ts';
import {roomById, roomSvgUrl, type Room} from './rooms.ts';
import {decodeOriginal, closeImage} from './images.ts';
import {canvasFits, encodeStrips} from './export/exporter.ts';
import {canvasBlob} from '../photo.ts';
import {tagJpeg} from './export/jpeg.ts';
import {srgbProfile} from './export/icc.ts';

export interface PrintSize { id: string; w: number; h: number; label: string }
const inch = (w: number, h: number): PrintSize => ({id: `${w}x${h}in`, w: +(w * 2.54).toFixed(1), h: +(h * 2.54).toFixed(1), label: `${w}×${h} in`});
const cm = (w: number, h: number): PrintSize => ({id: `${w}x${h}cm`, w, h, label: `${w}×${h} cm`});
/** Common print sizes, short side first. */
export const PRINT_SIZES: PrintSize[] = [
 inch(8, 10), inch(8, 12), inch(11, 14), cm(30, 40), inch(12, 18), inch(16, 20), cm(40, 60), cm(50, 70), inch(20, 30),
 cm(60, 80), cm(60, 90), inch(24, 36), inch(30, 40), cm(70, 100), cm(80, 120), inch(40, 60), cm(30, 30), cm(50, 50), cm(70, 70),
];

export const FRAME_STYLES: {id: FrameStyle; zh: string; en: string; color: string}[] = [
 {id: 'black', zh: '黑框', en: 'Black', color: '#1d1d1f'},
 {id: 'white', zh: '白框', en: 'White', color: '#f2f1ec'},
 {id: 'oak', zh: '橡木', en: 'Oak', color: '#b88d5e'},
 {id: 'walnut', zh: '胡桃木', en: 'Walnut', color: '#5c3d2b'},
 {id: 'gold', zh: '金色', en: 'Gold', color: '#b8974c'},
 {id: 'silver', zh: '銀色', en: 'Silver', color: '#a9abae'},
 {id: 'canvas', zh: '畫布內框', en: 'Canvas wrap', color: '#ffffff'},
 {id: 'none', zh: '無框', en: 'Unframed', color: '#ffffff'},
];

/** Room geometry for a built-in room or an uploaded room photo. */
export interface RoomInfo { width: number; height: number; scale: number; anchor: {x: number; y: number}; builtin?: Room }
export function roomInfo(project: Project, wall: Wall): RoomInfo {
 const builtin = roomById(wall.room);
 if (builtin) return {width: builtin.width, height: builtin.height, scale: builtin.scale, anchor: builtin.anchor, builtin};
 const a = project.assets.find(x => x.id === wall.room);
 if (a?.width && a.height) {
  const scale = a.scale ?? a.width / 400;
  return {width: a.width, height: a.height, scale, anchor: {x: a.width / scale / 2, y: a.height / scale * .38}};
 }
 const fallback = roomById('builtin:living')!;
 return {width: fallback.width, height: fallback.height, scale: fallback.scale, anchor: fallback.anchor, builtin: fallback};
}

const roomImages = new Map<string, HTMLImageElement>();
/** Built-in rooms are SVG drawings recoloured with the chosen wall colour. */
export function builtinRoomImage(room: Room, wallColor: string, loaded: () => void): HTMLImageElement | undefined {
 const key = room.id + wallColor;
 const hit = roomImages.get(key);
 if (hit) return hit.complete && hit.naturalWidth ? hit : undefined;
 const img = new Image();
 img.onload = loaded;
 img.src = roomSvgUrl(room, wallColor);
 roomImages.set(key, img);
 if (roomImages.size > 12) roomImages.delete(roomImages.keys().next().value!);
 return undefined;
}

export function outer(p: WallPrint): Rect {
 const e = p.frame.style === 'canvas' || p.frame.style === 'none' ? 0 : p.frame.width + p.frame.mat;
 return {x: p.x - e, y: p.y - e, w: p.w + e * 2, h: p.h + e * 2};
}
function shade(hex: string, k: number) {
 const v = parseInt(hex.replace('#', ''), 16);
 const c = [v >> 16 & 255, v >> 8 & 255, v & 255].map(x => Math.max(0, Math.min(255, Math.round(k > 1 ? x + (255 - x) * (k - 1) : x * k))));
 return `rgb(${c.join(',')})`;
}

/** Draws one print; k is pixels per centimetre and the context is already in wall pixels. */
export function drawPrint(ctx: CanvasRenderingContext2D, p: WallPrint, img: Source | undefined, size: {w: number; h: number} | undefined, k: number) {
 const f = p.frame, o = outer(p), canvasWrap = f.style === 'canvas';
 const px = (r: Rect) => ({x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k});
 const O = px(o), P = px(p);
 const depth = canvasWrap ? f.depth : f.style === 'none' ? .3 : 2.5;
 // Soft shadow from a light above the wall.
 ctx.save();
 ctx.shadowColor = 'rgba(0,0,0,.32)'; ctx.shadowBlur = (1 + depth * .9) * k; ctx.shadowOffsetY = (.4 + depth * .35) * k; ctx.shadowOffsetX = depth * .12 * k;
 ctx.fillStyle = '#777'; ctx.fillRect(O.x, O.y, O.w, O.h);
 ctx.restore();
 if (!canvasWrap && f.style !== 'none') {
  const color = FRAME_STYLES.find(s => s.id === f.style)?.color ?? '#1d1d1f';
  const wood = f.style === 'oak' || f.style === 'walnut';
  const metal = f.style === 'gold' || f.style === 'silver';
  if (wood || metal) {
   const g = ctx.createLinearGradient(O.x, O.y, O.x + O.w, O.y + O.h);
   g.addColorStop(0, shade(color, metal ? 1.35 : 1.12)); g.addColorStop(.5, color); g.addColorStop(1, shade(color, .78));
   ctx.fillStyle = g;
  } else ctx.fillStyle = color;
  ctx.fillRect(O.x, O.y, O.w, O.h);
  // Moulding bevel: light top-left, dark bottom-right.
  const fw = f.width * k;
  ctx.fillStyle = 'rgba(255,255,255,.14)';
  ctx.beginPath(); ctx.moveTo(O.x, O.y); ctx.lineTo(O.x + O.w, O.y); ctx.lineTo(O.x + O.w - fw, O.y + fw); ctx.lineTo(O.x + fw, O.y + fw); ctx.lineTo(O.x + fw, O.y + O.h - fw); ctx.lineTo(O.x, O.y + O.h); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,.16)';
  ctx.beginPath(); ctx.moveTo(O.x + O.w, O.y + O.h); ctx.lineTo(O.x, O.y + O.h); ctx.lineTo(O.x + fw, O.y + O.h - fw); ctx.lineTo(O.x + O.w - fw, O.y + O.h - fw); ctx.lineTo(O.x + O.w - fw, O.y + fw); ctx.lineTo(O.x + O.w, O.y); ctx.fill();
  if (f.mat > 0) {
   const M = {x: O.x + fw, y: O.y + fw, w: O.w - fw * 2, h: O.h - fw * 2};
   ctx.fillStyle = f.matColor; ctx.fillRect(M.x, M.y, M.w, M.h);
   ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(M.x, M.y, M.w, Math.max(1, .25 * k));
   // Bevelled mat opening.
   ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = Math.max(1, .18 * k);
   ctx.strokeRect(P.x - ctx.lineWidth / 2, P.y - ctx.lineWidth / 2, P.w + ctx.lineWidth, P.h + ctx.lineWidth);
  }
 }
 drawPhoto(ctx, p.content, img, size, P);
 if (canvasWrap) {
  // Gallery wrap: the side of the stretcher shows to the right and below.
  const d = Math.max(1, f.depth * .22 * k);
  ctx.save();
  if (f.edge === 'mirror' && img && p.content && size) {
   ctx.beginPath(); ctx.rect(P.x + P.w, P.y + d * .4, d, P.h); ctx.clip();
   ctx.translate(P.x * 2 + P.w * 2, 0); ctx.scale(-1, 1);
   drawPhoto(ctx, p.content, img, size, P);
  } else {ctx.fillStyle = f.matColor; ctx.fillRect(P.x + P.w, P.y + d * .4, d, P.h);}
  ctx.restore();
  ctx.save();
  if (f.edge === 'mirror' && img && p.content && size) {
   ctx.beginPath(); ctx.rect(P.x + d * .4, P.y + P.h, P.w + d * .6, d); ctx.clip();
   ctx.translate(0, P.y * 2 + P.h * 2); ctx.scale(1, -1);
   drawPhoto(ctx, p.content, img, size, P);
  } else {ctx.fillStyle = f.matColor; ctx.fillRect(P.x + d * .4, P.y + P.h, P.w + d * .6, d);}
  ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(P.x + P.w, P.y + d * .4, d, P.h);
  ctx.fillStyle = 'rgba(0,0,0,.42)'; ctx.fillRect(P.x + d * .4, P.y + P.h, P.w + d * .6, d);
  ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(P.x, P.y, P.w, Math.max(1, .15 * k));
 }
}
function drawPhoto(ctx: CanvasRenderingContext2D, l: Leaf | null, img: Source | undefined, size: {w: number; h: number} | undefined, r: Rect) {
 if (!l || !img || !size) {
  ctx.fillStyle = '#d8d8dc'; ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = 'rgba(0,0,0,.2)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1; ctx.strokeRect(r.x + 4, r.y + 4, r.w - 8, r.h - 8); ctx.setLineDash([]);
  return;
 }
 const place = placePhoto(r, l, size.w, size.h, true);
 ctx.save();
 ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
 const d = place.dest;
 if (l.flip) {ctx.translate(d.x * 2 + d.w, 0); ctx.scale(-1, 1);}
 ctx.drawImage(img, d.x, d.y, d.w, d.h);
 ctx.restore();
}

export interface WallDraw {
 room: Source | undefined; info: RoomInfo; wall: Wall;
 image: (photoId: string) => Source | undefined; sizeOf: (photoId: string) => {w: number; h: number} | undefined;
}
/** Draws the room and every print; scale is canvas pixels per room pixel. */
export function drawWall(ctx: CanvasRenderingContext2D, d: WallDraw, scale: number) {
 const W = d.info.width * scale, H = d.info.height * scale;
 if (d.room) ctx.drawImage(d.room, 0, 0, W, H);
 else {ctx.fillStyle = d.wall.wallColor; ctx.fillRect(0, 0, W, H);}
 const k = d.info.scale * scale;
 for (const p of d.wall.prints) drawPrint(ctx, p, p.content ? d.image(p.content.photo) : undefined, p.content ? d.sizeOf(p.content.photo) : undefined, k);
}

/** Effective resolution of a print from its original, in pixels per inch. */
export function printPpi(p: WallPrint, size: {w: number; h: number}): number {
 if (!p.content) return 0;
 const pl = placePhoto({x: 0, y: 0, w: p.w * 10, h: p.h * 10}, p.content, size.w, size.h, true);
 return Math.round(25.4 / pl.scale);
}

/** Cluster templates: sizes in cm and offsets of each print's centre from the cluster centre. */
export interface Cluster { id: string; zh: string; en: string; prints: {dx: number; dy: number; w: number; h: number}[] }
const gap = 6;
function row(sizes: [number, number][], g = gap): Cluster['prints'] {
 const total = sizes.reduce((s, [w]) => s + w, 0) + g * (sizes.length - 1);
 let x = -total / 2;
 return sizes.map(([w, h]) => {const c = {dx: x + w / 2, dy: 0, w, h}; x += w + g; return c;});
}
export const CLUSTERS: Cluster[] = [
 {id: 'single-large', zh: '單幅大圖', en: 'One large', prints: [{dx: 0, dy: 0, w: 101.6, h: 76.2}]},
 {id: 'single-pano', zh: '全景長幅', en: 'Panorama', prints: [{dx: 0, dy: 0, w: 150, h: 50}]},
 {id: 'triptych', zh: '三聯直幅', en: 'Triptych', prints: row([[40, 60], [40, 60], [40, 60]])},
 {id: 'diptych', zh: '雙聯', en: 'Diptych', prints: row([[50, 70], [50, 70]])},
 {id: 'grid4', zh: '四格方陣', en: 'Grid of four', prints: [{dx: -28, dy: -28, w: 50, h: 50}, {dx: 28, dy: -28, w: 50, h: 50}, {dx: -28, dy: 28, w: 50, h: 50}, {dx: 28, dy: 28, w: 50, h: 50}]},
 {id: 'hero-two', zh: '一大兩小', en: 'Hero + two', prints: [{dx: -31, dy: 0, w: 76.2, h: 101.6}, {dx: 41.5, dy: -27.8, w: 50.8, h: 40.6}, {dx: 41.5, dy: 27.8, w: 50.8, h: 40.6}]},
 {id: 'gallery5', zh: '藝廊五幅', en: 'Gallery of five', prints: [
  {dx: 0, dy: 0, w: 60, h: 80}, {dx: -59, dy: -21.5, w: 40, h: 30}, {dx: -59, dy: 21.5, w: 40, h: 50}, {dx: 59, dy: -21.5, w: 40, h: 50}, {dx: 59, dy: 25.5, w: 40, h: 30}]},
 {id: 'row5', zh: '一字排開', en: 'Row of five', prints: row([[30, 40], [30, 40], [30, 40], [30, 40], [30, 40]], 5)},
];

/** Applies a cluster around the room's anchor, reusing photos already on the wall. */
export function applyCluster(wall: Wall, c: Cluster, info: RoomInfo, style: Frame) {
 const photos = wall.prints.map(p => p.content).filter((x): x is Leaf => !!x);
 wall.prints = c.prints.map((s, i) => ({
  id: uid(), x: info.anchor.x + s.dx - s.w / 2, y: info.anchor.y + s.dy - s.h / 2, w: s.w, h: s.h,
  content: photos[i] ? {...photos[i], id: uid(), cx: .5, cy: .5, zoom: 1} : null, frame: {...style},
 }));
}
/** A new print for a photo dropped on the wall, oriented like the photo. */
export function newPrint(photo: string, aspect: number, x: number, y: number, style: Frame = makeFrame('black')): WallPrint {
 const long = 70, short = 50;
 const [w, h] = aspect >= 1.15 ? [long, short] : aspect <= .87 ? [short, long] : [50, 50];
 return {id: uid(), x: x - w / 2, y: y - h / 2, w, h, content: photo ? makeLeaf(photo) : null, frame: {...style}};
}

/** Renders one print at full size from the original, as a print file. */
export async function exportPrint(project: Project, p: WallPrint, dpi: number, quality = .95): Promise<{data: Uint8Array; fallback: boolean} | undefined> {
 const photo = p.content ? project.photos.find(x => x.id === p.content!.photo) : undefined;
 if (!photo || !p.content) return undefined;
 // Canvas wraps need extra image for the stretcher sides plus a little to staple.
 const wrap = p.frame.style === 'canvas' ? p.frame.depth + 1.2 : 0;
 const px = (cmv: number) => Math.max(1, Math.round(cmv / 2.54 * dpi));
 const W = px(p.w + wrap * 2), H = px(p.h + wrap * 2), k = dpi / 2.54;
 const {image: img, original} = await decodeOriginal(project, photo);
 try {
  const face = {x: wrap * k, y: wrap * k, w: p.w * k, h: p.h * k};
  const place = placePhoto(face, p.content, photo.width, photo.height, true);
  const paint = (ctx: CanvasRenderingContext2D, y0: number) => {
   ctx.save(); ctx.translate(0, -y0);
   const draw = (mx: number, my: number) => {
    ctx.save();
    if (mx || my) {
     const cx = mx < 0 ? face.x : mx > 0 ? face.x + face.w : 0, cy = my < 0 ? face.y : my > 0 ? face.y + face.h : 0;
     ctx.beginPath();
     ctx.rect(mx < 0 ? 0 : mx > 0 ? face.x + face.w : face.x, my < 0 ? 0 : my > 0 ? face.y + face.h : face.y, mx ? wrap * k : face.w, my ? wrap * k : face.h);
     ctx.clip();
     ctx.translate(mx ? cx * 2 : 0, my ? cy * 2 : 0); ctx.scale(mx ? -1 : 1, my ? -1 : 1);
    } else {ctx.beginPath(); ctx.rect(face.x, face.y, face.w, face.h); ctx.clip();}
    const d = place.dest;
    if (p.content!.flip) {ctx.translate(d.x * 2 + d.w, 0); ctx.scale(-1, 1);}
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, d.x, d.y, d.w, d.h);
    ctx.restore();
   };
   draw(0, 0);
   if (wrap) {
    if (p.frame.edge === 'mirror') for (const [mx, my] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) draw(mx, my);
    else {
     ctx.fillStyle = p.frame.matColor;
     ctx.fillRect(0, 0, W, face.y); ctx.fillRect(0, face.y + face.h, W, H - face.y - face.h);
     ctx.fillRect(0, 0, face.x, H); ctx.fillRect(face.x + face.w, 0, W - face.x - face.w, H);
    }
   }
   ctx.restore();
  };
  if (canvasFits(W, H)) {
   const c = document.createElement('canvas');
   c.width = W; c.height = H;
   const ctx = c.getContext('2d')!;
   ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
   paint(ctx, 0);
   const blob = await canvasBlob(c, 'image/jpeg', quality);
   c.width = c.height = 0;
   return {data: tagJpeg(new Uint8Array(await blob.arrayBuffer()), dpi, srgbProfile()), fallback: !original};
  }
  return {data: await encodeStrips(W, H, quality, dpi, (ctx, y) => paint(ctx, y)), fallback: !original};
 } finally {closeImage(img);}
}
