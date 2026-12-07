// Page curl geometry for turning album spreads, after the cylinder model of the PageTurnKit notes:
// the sheet rolls round a cylinder of radius r along a straight axis and lies flat, face down, once
// it has gone half way round. The same formulas run in the vertex shader (curlgl.ts); this copy is
// for tests and for the hit and spring logic.
//
// Page coordinates: x is the distance from the spine (0..W; negative on the other side of it),
// y the distance from the top (0..H), z the height above the book.

export interface V2 { x: number; y: number }
const sub = (a: V2, b: V2): V2 => ({x: a.x - b.x, y: a.y - b.y});
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
const len = (a: V2) => Math.hypot(a.x, a.y);

export interface CurlSettings {
 /** Largest curl radius, as a share of the page width. */
 maxRadius: number;
 /** Near the start and the end the radius shrinks over this share of the page width. */
 ramp: number;
 minShade: number; shadowOpacity: number;
}
export const CURL: CurlSettings = {maxRadius: .12, ramp: .25, minShade: .65, shadowOpacity: .35};

/** The point the grab point C reaches when the page has turned: its mirror across the spine. */
export const endOf = (C: V2): V2 => ({x: -C.x, y: C.y});

/** Keeps the sheet attached at the spine: F may not be further from either end of the spine than C is. */
export function constrain(F: V2, C: V2, H: number): V2 {
 const ends = [{x: 0, y: 0}, {x: 0, y: H}];
 const ok = (p: V2) => ends.every(S => len(sub(p, S)) <= len(sub(C, S)) + 1e-6);
 if (ok(F)) return {...F};
 // The nearest point of the lens both circles enclose: on one circle, or else a corner where they meet (C or its mirror).
 for (const S of ends) {
  const max = len(sub(C, S)), d = sub(F, S), l = len(d) || 1;
  const p = {x: S.x + d.x * max / l, y: S.y + d.y * max / l};
  if (ok(p)) return p;
 }
 const E = endOf(C);
 return len(sub(F, C)) <= len(sub(F, E)) ? {...C} : E;
}

export interface Curl {
 /** Unit direction from the curl axis towards the free end of the sheet. */
 n: V2;
 /** A point on the axis. */
 A: V2;
 r: number;
 /** 0 lying flat, 1 turned over. */
 progress: number;
}
/** The curl for grab point C dragged to F on a page W × H; undefined while the sheet lies flat. */
export function curlOf(C: V2, F: V2, W: number, H: number, s: CurlSettings = CURL): Curl | undefined {
 const D = sub(C, F), dl = len(D);
 if (dl < 1e-3) return undefined;
 const n = {x: D.x / dl, y: D.y / dl};
 const Cend = endOf(C), span = len(sub(C, Cend)) || 1;
 const e = {x: (C.x - Cend.x) / span, y: (C.y - Cend.y) / span};
 const progress = Math.max(0, Math.min(1, dot(D, e) / span));
 const rMax = s.maxRadius * W, ramp = Math.max(1e-6, s.ramp * W);
 let r = rMax * Math.min(1, len(sub(F, C)) / ramp, len(sub(F, Cend)) / ramp);
 r = Math.min(r, dl / Math.PI);
 // The axis must not cross the spine at either end.
 for (const S of [{x: 0, y: 0}, {x: 0, y: H}]) r = Math.min(r, (2 * dot(sub(C, S), n) - dl) / Math.PI);
 r = Math.max(0, r);
 const dC = (dl + Math.PI * r) / 2;
 return {n, A: {x: C.x - n.x * dC, y: C.y - n.y * dC}, r, progress};
}

export interface Bent { x: number; y: number; z: number; shade: number }
/** Where a point of the sheet goes under a curl, and how bright it is there. */
export function bend(P: V2, c: Curl | undefined, s: CurlSettings = CURL): Bent {
 if (!c) return {x: P.x, y: P.y, z: 0, shade: 1};
 const d = dot(sub(P, c.A), c.n), {n, r} = c;
 if (d <= 0) return {x: P.x, y: P.y, z: 0, shade: 1};
 if (d < Math.PI * r) {
  const phi = d / r, k = r * Math.sin(phi) - d;
  return {x: P.x + n.x * k, y: P.y + n.y * k, z: r * (1 - Math.cos(phi)), shade: s.minShade + (1 - s.minShade) * Math.abs(Math.cos(phi))};
 }
 const k = -d - (d - Math.PI * r);
 return {x: P.x + n.x * k, y: P.y + n.y * k, z: 2 * r, shade: 1};
}

/** Darkening the curled sheet casts on the page below, at a point Q of that page. */
export function shadowAt(Q: V2, c: Curl | undefined, s: CurlSettings = CURL): number {
 if (!c) return 0;
 const d = dot(sub(Q, c.A), c.n), w = Math.max(1.5 * c.r, 12);
 const t = Math.min(1, Math.max(0, (d - c.r) / w));
 return s.shadowOpacity * (1 - t * t * (3 - 2 * t));
}

/** One step of a critically damped spring (response in seconds), split into small steps. */
export function spring(pos: V2, vel: V2, target: V2, dt: number, response = .35): {pos: V2; vel: V2; done: boolean} {
 const k = (2 * Math.PI / response) ** 2, c = 2 * Math.sqrt(k);
 let p = {...pos}, v = {...vel};
 const steps = Math.max(1, Math.ceil(dt / (1 / 480)));
 const h = dt / steps;
 for (let i = 0; i < steps; i++) {
  const ax = -k * (p.x - target.x) - c * v.x, ay = -k * (p.y - target.y) - c * v.y;
  v = {x: v.x + ax * h, y: v.y + ay * h};
  p = {x: p.x + v.x * h, y: p.y + v.y * h};
 }
 return {pos: p, vel: v, done: len(sub(p, target)) < .5 && len(v) < 5};
}

/** Should a released page turn over? Past half way or flicked towards the end; flicked back, never. */
export function commits(c: Curl | undefined, vel: V2, C: V2, flick = 600): boolean {
 const toEnd = -vel.x * Math.sign(C.x || 1);
 if (toEnd < -flick) return false;
 return (c?.progress ?? 0) > .5 || toEnd > flick;
}

/** The finger position of an automatic turn at time t (0..1): eased across, the corner lifting on the way. */
export function autoPath(C: V2, t: number, H: number, lift = .1): V2 {
 const e = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
 const end = endOf(C);
 return {x: C.x + (end.x - C.x) * e, y: C.y + (end.y - C.y) * e - Math.sin(Math.PI * e) * lift * H};
}
