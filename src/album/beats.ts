import type {Asset, Show} from './model.ts';
// Beat tracking for slideshow music: spectral-flux onsets, tempo from a weighted
// autocorrelation, then dynamic programming for beat positions.

function fft(re: Float64Array, im: Float64Array) {
 const n = re.length;
 for (let i = 1, j = 0; i < n; i++) {
  let bit = n >> 1;
  for (; j & bit; bit >>= 1) j ^= bit;
  j ^= bit;
  if (i < j) {[re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]];}
 }
 for (let len = 2; len <= n; len <<= 1) {
  const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
  for (let i = 0; i < n; i += len) {
   let cr = 1, ci = 0;
   for (let j = 0; j < len / 2; j++) {
    const a = i + j, b = a + len / 2;
    const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
    re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
   }
  }
 }
}

export const HOP = 256, WIN = 1024;
/** Onset strength per frame. */
export function onsets(samples: Float32Array): Float64Array {
 const frames = Math.max(0, Math.floor((samples.length - WIN) / HOP) + 1);
 const out = new Float64Array(frames);
 const re = new Float64Array(WIN), im = new Float64Array(WIN), prev = new Float64Array(WIN / 2);
 const hann = new Float64Array(WIN).map((_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (WIN - 1)));
 for (let f = 0; f < frames; f++) {
  const o = f * HOP;
  for (let i = 0; i < WIN; i++) {re[i] = samples[o + i] * hann[i]; im[i] = 0;}
  fft(re, im);
  let flux = 0;
  for (let b = 1; b < WIN / 2; b++) {
   const mag = Math.log1p(1000 * Math.hypot(re[b], im[b]));
   const d = mag - prev[b];
   if (d > 0 && f > 0) flux += d;
   prev[b] = mag;
  }
  out[f] = flux;
 }
 // Remove the slowly varying level and keep peaks.
 const w = 16, smooth = new Float64Array(frames);
 let sum = 0;
 for (let i = 0; i < frames; i++) {
  sum += out[i]; if (i >= w * 2 + 1) sum -= out[i - w * 2 - 1];
  smooth[Math.max(0, i - w)] = sum / Math.min(i + 1, w * 2 + 1);
 }
 let sq = 0;
 for (let i = 0; i < frames; i++) {out[i] = Math.max(0, out[i] - smooth[i]); sq += out[i] * out[i];}
 const sd = Math.sqrt(sq / Math.max(1, frames)) || 1;
 for (let i = 0; i < frames; i++) out[i] /= sd;
 return out;
}

/** Beat period in frames from a tempo-weighted autocorrelation. */
export function tempo(env: Float64Array, fps: number): number {
 let best = 0, bestLag = fps / 2;
 const lo = Math.floor(fps * 60 / 200), hi = Math.ceil(fps * 60 / 55);
 const scores: number[] = [];
 for (let lag = lo; lag <= hi; lag++) {
  let s = 0;
  for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
  s /= env.length - lag;
  const bpm = 60 * fps / lag;
  const weight = Math.exp(-.5 * (Math.log2(bpm / 120) / .9) ** 2);
  scores[lag] = s * weight;
  if (scores[lag] > best) {best = scores[lag]; bestLag = lag;}
 }
 const a = scores[bestLag - 1] ?? 0, b = scores[bestLag], c = scores[bestLag + 1] ?? 0;
 const denom = a - 2 * b + c;
 return denom ? bestLag + .5 * (a - c) / denom : bestLag;
}

/** Beat frame indexes, following Ellis' dynamic programming tracker. */
export function track(env: Float64Array, period: number, tightness = 100): number[] {
 const n = env.length;
 if (!n) return [];
 const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
 for (let t = 0; t < n; t++) {
  let best = -Infinity, arg = -1;
  const from = Math.max(0, Math.round(t - 2 * period)), to = Math.min(t - 1, Math.round(t - period / 2));
  for (let tau = from; tau <= to; tau++) {
   const v = score[tau] - tightness * Math.log((t - tau) / period) ** 2;
   if (v > best) {best = v; arg = tau;}
  }
  score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
  back[t] = best > 0 ? arg : -1;
 }
 let end = n - 1, top = -Infinity;
 for (let t = Math.max(0, n - Math.ceil(period)); t < n; t++) if (score[t] > top) {top = score[t]; end = t;}
 const beats: number[] = [];
 for (let t = end; t >= 0; t = back[t]) {beats.unshift(t); if (back[t] < 0) break;}
 // Extend to the start of the song at the tracked period.
 while (beats.length && beats[0] - period > 0) beats.unshift(Math.round(beats[0] - period));
 return beats;
}

/** Flux peaks when a hit is well inside the Hann window; .72 of the window was measured on click tracks. */
export function trackBeats(samples: Float32Array, sampleRate: number): {bpm: number; beats: number[]} {
 const env = onsets(samples), fps = sampleRate / HOP;
 if (env.length < 8) return {bpm: 120, beats: []};
 const period = tempo(env, fps);
 const frames = track(env, period);
 return {bpm: Math.round(60 * fps / period * 10) / 10, beats: frames.map(f => Math.max(0, (f * HOP + WIN * .72) / sampleRate))};
}

/** Decodes an audio file and finds its beats. */
export async function analyseAudio(file: Blob): Promise<{duration: number; bpm: number; beats: number[]}> {
 const Ctx = (globalThis as unknown as {OfflineAudioContext: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext});
 const ctx = new (Ctx.OfflineAudioContext ?? Ctx.webkitOfflineAudioContext!)(1, 1, 44100);
 const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
 const factor = Math.max(1, Math.round(buffer.sampleRate / 11025));
 const len = Math.floor(buffer.length / factor), mono = new Float32Array(len);
 for (let c = 0; c < buffer.numberOfChannels; c++) {
  const data = buffer.getChannelData(c);
  for (let i = 0; i < len; i++) {
   let s = 0;
   for (let j = 0; j < factor; j++) s += data[i * factor + j];
   mono[i] += s / factor / buffer.numberOfChannels;
  }
 }
 const {bpm, beats} = trackBeats(mono, buffer.sampleRate / factor);
 return {duration: buffer.duration, bpm, beats: beats.map(b => Math.round(b * 1000) / 1000)};
}

export type Pattern = 'all' | 'skip4' | 'b13' | 'b24' | 'b12' | 'skip1';
/** Beat times on which slides change, for a pattern and a speed (1, .5, .33, .25). */
export function changeTimes(beats: number[], pattern: Pattern, speed: number): number[] {
 const keep = beats.filter((_, i) => {
  const n = i % 4;
  if (pattern === 'skip4') return n !== 3;
  if (pattern === 'b13') return n === 0 || n === 2;
  if (pattern === 'b24') return n === 1 || n === 3;
  if (pattern === 'b12') return n === 0 || n === 1;
  if (pattern === 'skip1') return n !== 0;
  return true;
 });
 const every = Math.max(1, Math.round(1 / speed));
 return keep.filter((_, i) => i % every === 0);
}

/** Slide start times: on musical changes in beat mode, otherwise evenly spaced. */
export interface Timeline { starts: number[]; total: number; music: number }
/** Start time of every slide and the show length, in seconds. */
export function timeline(show: Show, music: Asset[]): Timeline {
 const n = show.slides.length;
 const musicLength = music.reduce((s, a) => s + (a.duration ?? 0), 0);
 if (!n) return {starts: [], total: 0, music: musicLength};
 if (show.mode === 'beat' && music.length) {
  let offset = 0;
  const beats: number[] = [];
  for (const a of music) {for (const b of a.beats ?? []) beats.push(b + offset); offset += a.duration ?? 0;}
  const raw = changeTimes(beats, show.pattern, show.speed);
  // The first slide holds for most of one normal interval, not just up to the first detected beat.
  const gaps = raw.slice(1).map((t, i) => t - raw[i]).sort((a, b) => a - b);
  const gap = gaps.length ? gaps[gaps.length >> 1] : show.duration;
  const changes = raw.filter(t => t >= Math.max(.4, gap * .75));
  const starts = [0];
  for (let i = 1; i < n; i++) starts.push(changes[i - 1] ?? starts[i - 1] + show.duration);
  const total = changes[n - 1] ?? starts[n - 1] + show.duration;
  return {starts, total: Math.min(total, musicLength || total), music: musicLength};
 }
 const each = show.match && musicLength ? musicLength / n : show.duration;
 return {starts: Array.from({length: n}, (_, i) => i * each), total: n * each, music: musicLength};
}
export function slideAt(tl: Timeline, t: number): number {
 let i = 0;
 while (i + 1 < tl.starts.length && tl.starts[i + 1] <= t) i++;
 return i;
}
