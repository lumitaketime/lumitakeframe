import {test} from 'node:test';
import assert from 'node:assert/strict';
import {autoPath, bend, commits, constrain, curlOf, endOf, shadowAt, spring, type V2} from '../src/album/curl.ts';

const W = 300, H = 400;
const grid = (): V2[] => {
 const out: V2[] = [];
 for (let i = 0; i <= 12; i++) for (let j = 0; j <= 16; j++) out.push({x: W * i / 12, y: H * j / 16});
 return out;
};
const near = (a: number, b: number, eps = .5) => Math.abs(a - b) <= eps;

test('a finger on the grab point leaves the page lying flat', () => {
 const C = {x: W, y: H * .9};
 assert.equal(curlOf(C, C, W, H), undefined);
 for (const P of grid()) assert.deepEqual(bend(P, curlOf(C, C, W, H)), {x: P.x, y: P.y, z: 0, shade: 1});
});

test('the grab point follows the finger', () => {
 for (const C of [{x: W, y: H * .9}, {x: W, y: H * .1}, {x: W, y: H / 2}]) {
  for (const raw of [{x: W * .8, y: C.y - 20}, {x: W * .3, y: C.y}, {x: -W * .4, y: C.y - 60}, {x: 0, y: H * .5}]) {
   const F = constrain(raw, C, H), c = curlOf(C, F, W, H);
   const P = bend(C, c);
   assert.ok(near(P.x, F.x) && near(P.y, F.y), `C ${JSON.stringify(C)} → ${JSON.stringify(P)}, finger ${JSON.stringify(F)}`);
  }
 }
});

test('at the end point the page is mirrored across the spine and lies flat', () => {
 const C = {x: W, y: H * .9}, c = curlOf(C, endOf(C), W, H)!;
 assert.equal(c.r, 0);
 assert.equal(c.progress, 1);
 for (const P of grid()) {
  const b = bend(P, c);
  assert.ok(near(b.x, -P.x, 1e-6) && near(b.y, P.y, 1e-6) && b.z === 0, `${JSON.stringify(P)} → ${JSON.stringify(b)}`);
 }
});

test('the spine never moves, wherever the finger goes', () => {
 const fingers: V2[] = [];
 for (let i = -6; i <= 6; i++) for (let j = -3; j <= 7; j++) fingers.push({x: W * i / 4, y: H * j / 4});
 for (const C of [{x: W, y: H * .9}, {x: W, y: 0}, {x: W, y: H}, {x: W, y: H * .3}]) {
  for (const raw of fingers) {
   const F = constrain(raw, C, H);
   for (const S of [{x: 0, y: 0}, {x: 0, y: H}]) assert.ok(Math.hypot(F.x - S.x, F.y - S.y) <= Math.hypot(C.x - S.x, C.y - S.y) + 1e-6);
   const c = curlOf(C, F, W, H);
   for (let k = 0; k <= 20; k++) {
    const P = {x: 0, y: H * k / 20}, b = bend(P, c);
    assert.ok(near(b.x, 0, 1e-6) && near(b.y, P.y, 1e-6) && near(b.z, 0, 1e-6), `spine point ${P.y} moved for finger ${JSON.stringify(raw)}`);
   }
  }
 }
});

test('the curl lifts the sheet smoothly and never above twice its radius', () => {
 const C = {x: W, y: H * .9};
 for (let t = .05; t < 1; t += .05) {
  const F = constrain(autoPath(C, t, H), C, H), c = curlOf(C, F, W, H);
  assert.ok(c, `no curl at ${t}`);
  assert.ok(c.r <= .12 * W + 1e-9);
  for (const P of grid()) {
   const b = bend(P, c);
   assert.ok(b.z >= -1e-9 && b.z <= 2 * c.r + 1e-9);
   assert.ok(b.shade >= .65 - 1e-9 && b.shade <= 1);
  }
 }
 // Progress runs from 0 to 1 along an automatic turn.
 let last = -1;
 for (let t = 0; t <= 1.0001; t += .1) {
  const p = curlOf(C, constrain(autoPath(C, Math.min(1, t), H), C, H), W, H)?.progress ?? 0;
  assert.ok(p >= last - 1e-9); last = p;
 }
 assert.ok(near(last, 1, 1e-6));
});

test('releasing: half way or a flick turns the page, a flick back returns it', () => {
 const C = {x: W, y: H * .9};
 const at = (x: number) => curlOf(C, {x, y: C.y}, W, H);
 assert.equal(commits(at(W * .2), {x: 0, y: 0}, C), false);
 assert.equal(commits(at(-W * .2), {x: 0, y: 0}, C), true);
 assert.equal(commits(at(W * .6), {x: -900, y: 0}, C), true);
 assert.equal(commits(at(-W * .5), {x: 900, y: 0}, C), false);
 // The spring settles on the target.
 let pos = {x: 0, y: 300}, vel = {x: 0, y: 0}, done = false, steps = 0;
 while (!done && steps++ < 400) ({pos, vel, done} = spring(pos, vel, {x: -W, y: 360}, 1 / 60));
 assert.ok(done && steps < 120, `spring took ${steps} frames`);
 // The shadow on the page below is strongest at the curl and gone further out.
 const c = at(W * .2)!;
 const s0 = shadowAt({x: c.A.x + c.n.x * c.r, y: c.A.y}, c), s1 = shadowAt({x: c.A.x + c.n.x * (c.r * 4 + 40), y: c.A.y}, c);
 assert.ok(s0 > .3 && s1 === 0);
});
