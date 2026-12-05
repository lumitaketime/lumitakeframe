import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeTimes, trackBeats} from '../src/album/beats.ts';

function clicks(bpm: number, seconds: number, sr: number, offset: number) {
 const out = new Float32Array(Math.round(seconds * sr));
 let seed = 7;
 const noise = () => {seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1;};
 for (let t = offset; t < seconds; t += 60 / bpm) {
  const start = Math.round(t * sr);
  for (let i = 0; i < sr * .03 && start + i < out.length; i++) out[start + i] += noise() * Math.exp(-i / (sr * .006));
 }
 for (let i = 0; i < out.length; i++) out[i] += noise() * .01;
 return out;
}

test('finds tempo and beat positions of a click track', () => {
 for (const bpm of [96, 120, 140]) {
  const sr = 11025, offset = .25;
  const {bpm: found, beats} = trackBeats(clicks(bpm, 24, sr, offset), sr);
  assert.ok(Math.abs(found - bpm) < 2, `tempo ${found} for ${bpm}`);
  const period = 60 / bpm;
  const inner = beats.filter(b => b > 2 && b < 22);
  assert.ok(inner.length > 10);
  for (const b of inner) {
   const phase = ((b - offset) / period) % 1;
   const err = Math.min(phase, 1 - phase) * period;
   assert.ok(err < .035, `beat ${b.toFixed(3)} off by ${err.toFixed(3)}s at ${bpm} bpm`);
  }
 }
});

test('beat patterns and speed select change times', () => {
 const beats = [0, 1, 2, 3, 4, 5, 6, 7];
 assert.deepEqual(changeTimes(beats, 'all', 1), beats);
 assert.deepEqual(changeTimes(beats, 'b13', 1), [0, 2, 4, 6]);
 assert.deepEqual(changeTimes(beats, 'b24', 1), [1, 3, 5, 7]);
 assert.deepEqual(changeTimes(beats, 'skip4', 1), [0, 1, 2, 4, 5, 6]);
 assert.deepEqual(changeTimes(beats, 'skip1', 1), [1, 2, 3, 5, 6, 7]);
 assert.deepEqual(changeTimes(beats, 'b12', 1), [0, 1, 4, 5]);
 assert.deepEqual(changeTimes(beats, 'all', .25), [0, 4]);
 assert.deepEqual(changeTimes(beats, 'all', .5), [0, 2, 4, 6]);
});

test('beat timeline holds the first slide for a full interval and fits the music', async () => {
 const {timeline, slideAt} = await import('../src/album/beats.ts');
 const {show} = await import('../src/album/model.ts');
 const s = show('Test');
 s.mode = 'beat'; s.pattern = 'all'; s.speed = .5;
 s.slides = Array.from({length: 6}, (_, i) => ({id: `s${i}`, t: 'photo' as const, photo: `p${i}`}));
 const beats = Array.from({length: 39}, (_, i) => .5 + i * .5);
 const tl = timeline(s, [{id: 'm', kind: 'audio', name: 'click.wav', duration: 20, beats} as never]);
 assert.deepEqual(tl.starts, [0, 1.5, 2.5, 3.5, 4.5, 5.5]);
 assert.equal(tl.total, 6.5);
 assert.equal(slideAt(tl, 1.4), 0);
 assert.equal(slideAt(tl, 1.5), 1);
 s.mode = 'timed'; s.duration = 4;
 assert.deepEqual(timeline(s, []).starts, [0, 4, 8, 12, 16, 20]);
});
