// Pointer-based drag and drop for photos, so it works with mouse, pen and touch alike.
export interface DragPayload {
 photos: string[];
 /** Set when a placed photo is being moved. */
 from?: {spread: string; block: string; leaf: string};
 /** Assets (backgrounds, elements, rooms, music) dragged from a well tab. */
 asset?: {id: string; kind: string};
 /** Photos taken from the album's timeline: placing them elsewhere moves them rather than copying. */
 origin?: 'timeline';
}
export interface DropTarget {
 el: () => HTMLElement | undefined;
 over: (x: number, y: number, p: DragPayload) => boolean;
 leave: () => void;
 drop: (x: number, y: number, p: DragPayload) => void;
}
export const drag = $state({active: false, x: 0, y: 0, count: 0, thumb: '', label: ''});
let payload: DragPayload | undefined;
const targets = new Set<DropTarget>();
let current: DropTarget | undefined;

export function dropTarget(t: DropTarget) { targets.add(t); return () => {targets.delete(t); if (current === t) current = undefined;}; }

function targetAt(x: number, y: number): DropTarget | undefined {
 for (const t of targets) {
  const el = t.el();
  if (!el) continue;
  const r = el.getBoundingClientRect();
  if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return t;
 }
 return undefined;
}

/**
 * Arms a drag on pointerdown. With touch, the drag starts after a long press or a mostly
 * vertical move, so horizontal swipes keep scrolling the image well.
 */
/** opts.hold: a mouse held still for a moment picks the photo up too, as a finger does. */
export function armDrag(e: PointerEvent, make: () => DragPayload, look: {thumb?: string; label?: string} = {}, opts: {touchAxis?: 'vertical' | 'horizontal' | 'any'; hold?: boolean} = {}) {
 if (e.button !== 0) return;
 track(e, make, look, opts, false);
}
/** Starts a drag at once from a pointer that is already moving, such as photos dragged off the pool board. */
export function startDrag(e: PointerEvent, make: () => DragPayload, look: {thumb?: string; label?: string} = {}) { track(e, make, look, {}, true); }

function track(e: PointerEvent, make: () => DragPayload, look: {thumb?: string; label?: string}, opts: {touchAxis?: 'vertical' | 'horizontal' | 'any'; hold?: boolean}, now: boolean) {
 const sx = e.clientX, sy = e.clientY, touch = e.pointerType === 'touch', id = e.pointerId;
 let started = false;
 const longPress = touch || opts.hold ? setTimeout(() => start(sx, sy), touch ? 380 : 320) : undefined;
 function start(x: number, y: number) {
  if (started) return;
  started = true;
  payload = make();
  if (!payload.photos.length && !payload.asset) {stop(); return;}
  Object.assign(drag, {active: true, x, y, count: payload.photos.length, thumb: look.thumb ?? '', label: look.label ?? ''});
  document.body.classList.add('dragging-photo');
 }
 function move(ev: PointerEvent) {
  if (ev.pointerId !== id) return;
  if (!started) {
   const dx = ev.clientX - sx, dy = ev.clientY - sy, dist = Math.hypot(dx, dy);
   if (touch) {
    // A swipe along the list's own scrolling direction scrolls; across it, it drags.
    const along = opts.touchAxis === 'horizontal' ? Math.abs(dy) > Math.abs(dx) : Math.abs(dx) > Math.abs(dy);
    if (dist > 10 && opts.touchAxis !== 'any' && along) {stop(); return;}
    if (dist > 12) start(ev.clientX, ev.clientY);
   } else if (dist > 5) start(ev.clientX, ev.clientY);
   if (!started) return;
  }
  ev.preventDefault();
  drag.x = ev.clientX; drag.y = ev.clientY;
  const t = targetAt(ev.clientX, ev.clientY);
  if (t !== current) {current?.leave(); current = t;}
  if (t && payload) t.over(ev.clientX, ev.clientY, payload);
 }
 function up(ev: PointerEvent) {
  if (ev.pointerId !== id) return;
  if (started && payload) {
   const t = targetAt(ev.clientX, ev.clientY);
   current?.leave();
   if (t) t.drop(ev.clientX, ev.clientY, payload);
  }
  stop();
 }
 function cancel(ev: PointerEvent) { if (ev.pointerId === id) {current?.leave(); stop();} }
 function stop() {
  clearTimeout(longPress);
  window.removeEventListener('pointermove', move);
  window.removeEventListener('pointerup', up);
  window.removeEventListener('pointercancel', cancel);
  window.removeEventListener('touchmove', block);
  current = undefined; payload = undefined;
  drag.active = false;
  document.body.classList.remove('dragging-photo');
 }
 // Once a touch drag has started, keep the page from scrolling under the finger.
 function block(ev: TouchEvent) { if (started) ev.preventDefault(); }
 if (now) start(sx, sy);
 window.addEventListener('pointermove', move, {passive: false});
 window.addEventListener('pointerup', up);
 window.addEventListener('pointercancel', cancel);
 window.addEventListener('touchmove', block, {passive: false});
}
