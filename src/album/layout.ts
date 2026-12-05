// Photo block layout. A block holds a slicing tree: splits divide their area in rows or
// columns by weight, and each leaf shows one photo. "Rebalance" derives weights from
// photo aspect ratios so that whole photos fit with exact spacing.
import type {Block, HAlign, Leaf, Node, Ratio, Rect, Split, VAlign} from './model.ts';
import {leaf as makeLeaf, uid} from './model.ts';

export type AspectOf = (photoId: string) => number;

export function leaves(node: Node): Leaf[] { return node.t === 'leaf' ? [node] : node.kids.flatMap(leaves); }
export function findLeaf(node: Node, id: string): Leaf | undefined { return leaves(node).find(l => l.id === id); }
export function parentOf(node: Node, id: string): {parent: Split; index: number} | undefined {
 if (node.t === 'leaf') return undefined;
 for (let i = 0; i < node.kids.length; i++) {
  if (node.kids[i].id === id) return {parent: node, index: i};
  const found = parentOf(node.kids[i], id);
  if (found) return found;
 }
 return undefined;
}
export function findNode(node: Node, id: string): Node | undefined {
 if (node.id === id) return node;
 if (node.t === 'split') for (const k of node.kids) {const f = findNode(k, id); if (f) return f;}
 return undefined;
}

export function ratioAspect(ratio: Ratio, photoAspect: number): number {
 if (ratio === 'h32') return 3 / 2;
 if (ratio === 'v32') return 2 / 3;
 if (ratio === 'square') return 1;
 if (ratio === 'mixed') return Math.abs(photoAspect - 1) < .06 ? 1 : photoAspect > 1 ? 3 / 2 : 2 / 3;
 return photoAspect;
}
export function leafAspect(l: Leaf, b: Pick<Block, 'ratio'>, aspectOf: AspectOf): number {
 const a = aspectOf(l.photo);
 return ratioAspect(l.ratio ?? b.ratio, Number.isFinite(a) && a > 0 ? a : 1.5);
}

/** Width as an affine function of height: w = a·h + b. Spacing makes it affine instead of linear. */
interface Affine { a: number; b: number }
function affine(node: Node, aspect: (l: Leaf) => number, gap: number): Affine {
 if (node.t === 'leaf') return {a: aspect(node), b: 0};
 const parts = node.kids.map(k => affine(k, aspect, gap));
 const gaps = (node.kids.length - 1) * gap;
 if (node.dir === 'row') return {a: parts.reduce((s, p) => s + p.a, 0), b: parts.reduce((s, p) => s + p.b, 0) + gaps};
 const inv = parts.reduce((s, p) => s + 1 / p.a, 0);
 const a = 1 / inv;
 return {a, b: a * (parts.reduce((s, p) => s + p.b / p.a, 0) - gaps)};
}

/** Largest natural-aspect rectangle for the tree inside the area, aligned as requested. */
export function naturalRect(node: Node, area: Rect, aspect: (l: Leaf) => number, gap: number, align: HAlign = 'center', valign: VAlign = 'middle'): Rect {
 const f = affine(node, aspect, gap);
 let h = area.h, w = f.a * h + f.b;
 if (w > area.w) {w = area.w; h = (w - f.b) / f.a;}
 w = Math.max(w, 1); h = Math.max(h, 1);
 const x = area.x + (align === 'left' ? 0 : align === 'right' ? area.w - w : (area.w - w) / 2);
 const y = area.y + (valign === 'top' ? 0 : valign === 'bottom' ? area.h - h : (area.h - h) / 2);
 return {x, y, w, h};
}

/** Child sizes along a split's direction when every photo keeps its natural aspect. */
function naturalSizes(node: Split, rect: Rect, aspect: (l: Leaf) => number, gap: number): number[] {
 const parts = node.kids.map(k => affine(k, aspect, gap));
 return node.dir === 'row' ? parts.map(p => Math.max(.01, p.a * rect.h + p.b)) : parts.map(p => Math.max(.01, (rect.w - p.b) / p.a));
}
/** Sets every split's weights to the sizes its children take at their natural aspect. */
function naturalWeights(node: Node, rect: Rect, aspect: (l: Leaf) => number, gap: number) {
 if (node.t === 'leaf') return;
 const sizes = naturalSizes(node, rect, aspect, gap);
 let pos = node.dir === 'row' ? rect.x : rect.y;
 node.kids.forEach((k, i) => {
  naturalWeights(k, node.dir === 'row' ? {x: pos, y: rect.y, w: sizes[i], h: rect.h} : {x: rect.x, y: pos, w: rect.w, h: sizes[i]}, aspect, gap);
  pos += sizes[i] + gap;
 });
 const total = sizes.reduce((s, v) => s + v, 0) || 1;
 node.w = sizes.map(v => v / total * sizes.length);
}
/** Cells at natural aspect without touching stored weights. */
function naturalCells(node: Node, rect: Rect, aspect: (l: Leaf) => number, gap: number, out: {cells: Cell[]; gaps: Gap[]}) {
 if (node.t === 'leaf') {out.cells.push({...rect, leaf: node}); return out;}
 const sizes = naturalSizes(node, rect, aspect, gap);
 let pos = node.dir === 'row' ? rect.x : rect.y;
 node.kids.forEach((k, i) => {
  const r = node.dir === 'row' ? {x: pos, y: rect.y, w: sizes[i], h: rect.h} : {x: rect.x, y: pos, w: rect.w, h: sizes[i]};
  naturalCells(k, r, aspect, gap, out);
  pos += sizes[i];
  if (i < node.kids.length - 1) {
   out.gaps.push(node.dir === 'row' ? {x: pos, y: rect.y, w: gap, h: rect.h, split: node, index: i, dir: 'row'} : {x: rect.x, y: pos, w: rect.w, h: gap, split: node, index: i, dir: 'col'});
   pos += gap;
  }
 });
 return out;
}

export interface Cell extends Rect { leaf: Leaf }
export interface Gap extends Rect { split: Split; index: number; dir: 'row' | 'col' }

/** Cells for the tree filling the rectangle by its weights. */
export function cells(node: Node, rect: Rect, gap: number, out: {cells: Cell[]; gaps: Gap[]} = {cells: [], gaps: []}) {
 if (node.t === 'leaf') {out.cells.push({...rect, leaf: node}); return out;}
 const n = node.kids.length;
 if (node.w.length !== n) node.w = Array(n).fill(1);
 const total = node.w.reduce((s, v) => s + v, 0) || 1;
 const span = (node.dir === 'row' ? rect.w : rect.h) - gap * (n - 1);
 let pos = node.dir === 'row' ? rect.x : rect.y;
 node.kids.forEach((k, i) => {
  const size = Math.max(0, span * node.w[i] / total);
  const r = node.dir === 'row' ? {x: pos, y: rect.y, w: size, h: rect.h} : {x: rect.x, y: pos, w: rect.w, h: size};
  cells(k, r, gap, out);
  pos += size;
  if (i < n - 1) {
   out.gaps.push(node.dir === 'row' ? {x: pos, y: rect.y, w: gap, h: rect.h, split: node, index: i, dir: 'row'} : {x: rect.x, y: pos, w: rect.w, h: gap, split: node, index: i, dir: 'col'});
   pos += gap;
  }
 });
 return out;
}

/** Content rectangle and cells of a block. Fit mode keeps natural aspect, fill mode stretches to the frame. */
export function blockLayout(b: Block, aspectOf: AspectOf): {content: Rect; cells: Cell[]; gaps: Gap[]} {
 const aspect = (l: Leaf) => leafAspect(l, b, aspectOf);
 if (b.fill) {
  const out = cells(b.root, b, b.spacing);
  return {content: {x: b.x, y: b.y, w: b.w, h: b.h}, ...out};
 }
 const content = naturalRect(b.root, b, aspect, b.spacing, b.align, b.valign);
 return {content, ...naturalCells(b.root, content, aspect, b.spacing, {cells: [], gaps: []})};
}

/**
 * Recomputes weights from photo aspects. With shrink, the frame tightens around the photos
 * (aligned within the old frame); otherwise the photos are stretched to fill the frame.
 */
export function rebalance(b: Block, aspectOf: AspectOf, shrink = false) {
 const aspect = (l: Leaf) => leafAspect(l, b, aspectOf);
 const natural = naturalRect(b.root, b, aspect, b.spacing, b.align, b.valign);
 naturalWeights(b.root, natural, aspect, b.spacing);
 if (shrink) {b.x = natural.x; b.y = natural.y; b.w = natural.w; b.h = natural.h;}
}

/** Freezes a fit-mode block into fill mode without moving anything. */
export function freeze(b: Block, aspectOf: AspectOf) {
 if (b.fill) return;
 const aspect = (l: Leaf) => leafAspect(l, b, aspectOf);
 const natural = naturalRect(b.root, b, aspect, b.spacing, b.align, b.valign);
 naturalWeights(b.root, natural, aspect, b.spacing);
 Object.assign(b, {x: natural.x, y: natural.y, w: natural.w, h: natural.h, fill: true});
}

/** Collapses single-child splits and merges nested splits of the same direction. */
export function normalize(node: Node): Node {
 if (node.t === 'leaf') return node;
 const kids: Node[] = [], weights: number[] = [];
 node.kids.forEach((k, i) => {
  const n = normalize(k), w = node.w[i] ?? 1;
  if (n.t === 'split' && n.dir === node.dir) {
   const sum = n.w.reduce((s, v) => s + v, 0) || 1;
   n.kids.forEach((kk, j) => {kids.push(kk); weights.push(w * (n.w[j] ?? 1) / sum);});
  } else {kids.push(n); weights.push(w);}
 });
 if (kids.length === 1) return kids[0];
 node.kids = kids; node.w = weights;
 return node;
}

export type Side = 'left' | 'right' | 'top' | 'bottom';
/** Inserts a leaf next to the target leaf, creating a split when the direction changes. */
export function insertLeaf(b: Block, targetId: string, side: Side, added: Leaf[]) {
 if (!added.length) return;
 const dir = side === 'left' || side === 'right' ? 'row' : 'col';
 const after = side === 'right' || side === 'bottom';
 const target = findNode(b.root, targetId);
 if (!target) return;
 const loc = parentOf(b.root, targetId);
 if (loc && loc.parent.dir === dir) {
  const at = loc.index + (after ? 1 : 0);
  const w = loc.parent.w[loc.index] ?? 1;
  loc.parent.kids.splice(at, 0, ...added);
  loc.parent.w.splice(at, 0, ...added.map(() => w));
 } else {
  const group: Node[] = after ? [target, ...added] : [...added, target];
  const split: Split = {t: 'split', id: uid(), dir, kids: group, w: group.map(() => 1)};
  if (loc) loc.parent.kids[loc.index] = split; else b.root = split;
 }
 b.root = normalize(b.root);
}
/** Adds photos along the block's outer edge. */
export function appendLeaves(b: Block, added: Leaf[], side: Side = 'right') {
 if (!added.length) return;
 const dir = side === 'left' || side === 'right' ? 'row' : 'col';
 const after = side === 'right' || side === 'bottom';
 const root = b.root;
 if (root.t === 'split' && root.dir === dir) {
  if (after) {root.kids.push(...added); root.w.push(...added.map(() => 1));}
  else {root.kids.unshift(...added); root.w.unshift(...added.map(() => 1));}
 } else {
  const group = after ? [root, ...added] : [...added, root];
  b.root = {t: 'split', id: uid(), dir, kids: group, w: group.map(() => 1)};
 }
 b.root = normalize(b.root);
}
/** Removes a leaf. Returns false when the block is left empty. */
export function removeLeaf(b: Block, leafId: string): boolean {
 if (b.root.id === leafId) return false;
 const loc = parentOf(b.root, leafId);
 if (!loc) return true;
 loc.parent.kids.splice(loc.index, 1);
 loc.parent.w.splice(loc.index, 1);
 b.root = normalize(b.root);
 return true;
}
/** Detaches a leaf and returns it, keeping crop settings for a move. */
export function takeLeaf(b: Block, leafId: string): {leaf: Leaf; empty: boolean} | undefined {
 const l = findLeaf(b.root, leafId);
 if (!l) return undefined;
 return {leaf: l, empty: !removeLeaf(b, leafId)};
}
export function swapPhotos(a: Leaf, b: Leaf) {
 [a.photo, b.photo] = [b.photo, a.photo];
 for (const l of [a, b]) {l.cx = l.cy = .5; l.zoom = 1;}
}
export function replacePhoto(l: Leaf, photo: string) { Object.assign(l, {photo, cx: .5, cy: .5, zoom: 1}); }

/** Switches rows to columns and back across the whole tree. */
export function transpose(node: Node) {
 if (node.t === 'leaf') return;
 node.dir = node.dir === 'row' ? 'col' : 'row';
 node.kids.forEach(transpose);
}
/** Mirrors the tree left to right. */
export function mirrorTree(node: Node) {
 if (node.t === 'leaf') return;
 if (node.dir === 'row') {node.kids.reverse(); node.w.reverse();}
 node.kids.forEach(mirrorTree);
}

/** Builds a tree that keeps photo order, alternating direction, for a set of leaves. */
export function chainTree(ls: Leaf[], dir: 'row' | 'col' = 'row'): Node {
 if (ls.length === 1) return ls[0];
 return {t: 'split', id: uid(), dir, kids: ls, w: ls.map(() => 1)};
}
export function leavesFor(ids: string[]): Leaf[] { return ids.map(makeLeaf); }

/** Gap drag: moves the boundary between two siblings by delta millimetres within the split's span. */
export function slideGap(g: {split: Split; index: number}, span: number, delta: number, minSize = 8) {
 const s = g.split, i = g.index, sum = s.w.reduce((a, v) => a + v, 0) || 1;
 const a = s.w[i] / sum * span, c = s.w[i + 1] / sum * span;
 const lo = Math.min(minSize, (a + c) / 2);
 const next = Math.max(lo, Math.min(a + c - lo, a + delta));
 s.w[i] = next / span * sum; s.w[i + 1] = (a + c - next) / span * sum;
}
/** Span along the split direction available to a split's children. */
export function splitSpan(cellsOf: Cell[], split: Split, spacing: number): number {
 const ids = new Set(leaves(split).map(l => l.id));
 const own = cellsOf.filter(c => ids.has(c.leaf.id));
 if (!own.length) return 1;
 const min = split.dir === 'row' ? Math.min(...own.map(c => c.x)) : Math.min(...own.map(c => c.y));
 const max = split.dir === 'row' ? Math.max(...own.map(c => c.x + c.w)) : Math.max(...own.map(c => c.y + c.h));
 return Math.max(1, max - min - spacing * (split.kids.length - 1));
}

export interface Placement { clip: Rect; dest: Rect; scale: number }
/**
 * Where to draw a photo for a cell. scale is millimetres per original pixel, so
 * 25.4 / scale is the effective print resolution.
 */
export function placePhoto(cell: Rect, l: Leaf, pw: number, ph: number, fill: boolean, align: HAlign = 'center', valign: VAlign = 'middle'): Placement {
 const inset = Math.min(1, Math.max(.15, l.inset ?? 1));
 const cw = cell.w * inset, chh = cell.h * inset;
 const area = {x: cell.x + (cell.w - cw) / 2, y: cell.y + (cell.h - chh) / 2, w: cw, h: chh};
 if (fill) {
  const s = Math.max(area.w / pw, area.h / ph) * Math.max(1, l.zoom);
  const dw = pw * s, dh = ph * s;
  return {clip: area, dest: {x: area.x - (dw - area.w) * l.cx, y: area.y - (dh - area.h) * l.cy, w: dw, h: dh}, scale: s};
 }
 const s = Math.min(area.w / pw, area.h / ph);
 const dw = pw * s, dh = ph * s;
 const x = area.x + (align === 'left' ? 0 : align === 'right' ? area.w - dw : (area.w - dw) / 2);
 const y = area.y + (valign === 'top' ? 0 : valign === 'bottom' ? area.h - dh : (area.h - dh) / 2);
 const r = {x, y, w: dw, h: dh};
 return {clip: r, dest: r, scale: s};
}
/** Effective print resolution of a placement in pixels per inch. */
export const effectivePpi = (p: Placement) => 25.4 / p.scale;

export function contains(r: Rect, x: number, y: number, pad = 0) { return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad; }
/** Which edge of a cell a point is near, or 'center' for a swap. */
export function dropSide(r: Rect, x: number, y: number): Side | 'center' {
 const u = (x - r.x) / r.w, v = (y - r.y) / r.h;
 const edge = .26;
 const d = [{s: 'left' as const, d: u}, {s: 'right' as const, d: 1 - u}, {s: 'top' as const, d: v}, {s: 'bottom' as const, d: 1 - v}].sort((a, b) => a.d - b.d)[0];
 return d.d < edge ? d.s : 'center';
}
