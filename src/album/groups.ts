// Smart groups for the photo pool: the board can gather photos into labelled heaps by scene (time),
// similar shots, light and colour, orientation, rating, keywords or the recommended pick. The
// grouping suits the set: `chooseGrouping` looks at the photos (days, gaps, bursts, ratings, tags)
// and picks what tells them apart best. Groups are only a starting point on the board: photos can
// be dragged between heaps (`regroup`), heaps renamed or dissolved, and nothing else depends on them.
import type {Photo} from './model.ts';
import {scorePhotos, similarGroups, type PhotoFeatures} from './social.ts';
import {CELL, GAP, PITCH, slotBounds, type Pos} from './pool.ts';

export type GroupBy = 'scene' | 'similar' | 'mood' | 'shape' | 'rating' | 'tag' | 'pick';
export const GROUP_KINDS: GroupBy[] = ['scene', 'similar', 'mood', 'shape', 'rating', 'tag', 'pick'];
export interface PhotoGroup { id: string; name: string; ids: string[] }
export interface GroupContext {
 features: Map<string, PhotoFeatures>;
 aspectOf: (id: string) => number;
 lang: 'zh' | 'en';
 /** The recommended pick (from the local picker), in its order; needed for 'pick'. */
 picked?: string[];
}

export function groupKindName(by: GroupBy, lang: 'zh' | 'en'): string {
 const zh = {scene: '場景（時間）', similar: '相似連拍', mood: '光線色調', shape: '直幅橫幅', rating: '評分', tag: '關鍵字', pick: '推薦精選'};
 const en = {scene: 'Scenes (time)', similar: 'Similar shots', mood: 'Light and colour', shape: 'Orientation', rating: 'Rating', tag: 'Keywords', pick: 'Recommended'};
 return (lang === 'zh' ? zh : en)[by];
}

const timeOf = (p: Photo) => p.taken ?? p.modified;
const byTime = (a: Photo, b: Photo) => timeOf(a) - timeOf(b) || a.name.localeCompare(b.name, undefined, {numeric: true});
const pad = (n: number) => String(n).padStart(2, '0');
const clock = (t: number) => {const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`;};
const dayKey = (t: number) => {const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;};
function dayName(t: number, lang: 'zh' | 'en') {
 const d = new Date(t);
 return lang === 'zh' ? `${d.getMonth() + 1}/${d.getDate()}（${'日一二三四五六'[d.getDay()]}）` : d.toLocaleDateString('en', {month: 'short', day: 'numeric', weekday: 'short'});
}
const span = (a: number, b: number) => clock(a) === clock(b) ? clock(a) : `${clock(a)}–${clock(b)}`;

/** Scenes: cut where the day changes and at the largest pauses in shooting. */
export function sceneGroups(photos: Photo[], lang: 'zh' | 'en'): PhotoGroup[] {
 const timed = photos.filter(p => p.taken !== undefined).sort(byTime), loose = photos.filter(p => p.taken === undefined);
 const out: PhotoGroup[] = [];
 if (timed.length) {
  const gaps = timed.slice(1).map((p, i) => p.taken! - timed[i].taken!);
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  const cuts = new Set<number>();
  gaps.forEach((_, i) => {if (dayKey(timed[i].taken!) !== dayKey(timed[i + 1].taken!)) cuts.add(i);});
  const most = Math.max(2, Math.min(18, Math.round(Math.sqrt(timed.length) * 1.2)));
  const pauses = gaps.map((g, i) => ({g, i})).filter(x => !cuts.has(x.i) && x.g >= Math.max(10 * 60e3, 5 * median)).sort((a, b) => b.g - a.g);
  for (const x of pauses) {if (cuts.size >= most - 1) break; cuts.add(x.i);}
  let runs: Photo[][] = [[timed[0]]];
  timed.slice(1).forEach((p, i) => {if (cuts.has(i)) runs.push([p]); else runs[runs.length - 1].push(p);});
  // A lone photo joins the nearer neighbour on the same day.
  for (let k = 0; k < runs.length; k++) {
   if (runs.length < 2 || runs[k].length > 1) continue;
   const p = runs[k][0], prev = runs[k - 1], next = runs[k + 1];
   const before = prev && dayKey(prev[prev.length - 1].taken!) === dayKey(p.taken!) ? p.taken! - prev[prev.length - 1].taken! : Infinity;
   const after = next && dayKey(next[0].taken!) === dayKey(p.taken!) ? next[0].taken! - p.taken! : Infinity;
   if (before === Infinity && after === Infinity) continue;
   if (before <= after) prev.push(p); else next.unshift(p);
   runs[k] = [];
  }
  runs = runs.filter(r => r.length);
  const days = new Set(timed.map(p => dayKey(p.taken!))).size;
  const perDay = new Map<string, number>();
  for (const r of runs) perDay.set(dayKey(r[0].taken!), (perDay.get(dayKey(r[0].taken!)) ?? 0) + 1);
  runs.forEach((r, k) => {
   const a = r[0].taken!, b = r[r.length - 1].taken!;
   const name = days > 1 ? (perDay.get(dayKey(a))! > 1 ? `${dayName(a, lang)} ${span(a, b)}` : dayName(a, lang)) : span(a, b);
   out.push({id: `scene-${k}`, name, ids: r.map(p => p.id)});
  });
 }
 if (loose.length) out.push({id: 'scene-none', name: lang === 'zh' ? '沒有拍攝時間' : 'No capture time', ids: loose.sort(byTime).map(p => p.id)});
 return out;
}

/** Bursts and near-duplicates together, the best of each first; single shots in one heap. */
export function similarHeaps(photos: Photo[], features: Map<string, PhotoFeatures>, lang: 'zh' | 'en'): PhotoGroup[] {
 const ordered = photos.slice().sort(byTime), score = scorePhotos(ordered, features);
 const runs = similarGroups(ordered, features);
 const out: PhotoGroup[] = [];
 runs.filter(r => r.length > 1).forEach((r, k) => {
  const ids = r.slice().sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0)).map(p => p.id);
  const when = r[0].taken !== undefined ? clock(r[0].taken) + ' · ' : '';
  out.push({id: `similar-${k}`, name: when + (lang === 'zh' ? `相似 ${r.length} 張` : `${r.length} similar`), ids});
 });
 const single = runs.filter(r => r.length === 1).flat();
 if (single.length) out.push({id: 'similar-single', name: lang === 'zh' ? '單張' : 'Single shots', ids: single.map(p => p.id)});
 return out;
}

/** Share of the photos that are part of a burst or a near-duplicate pair. */
export function burstShare(photos: Photo[], features: Map<string, PhotoFeatures>): number {
 if (!photos.length) return 0;
 const runs = similarGroups(photos.slice().sort(byTime), features);
 return runs.filter(r => r.length > 1).reduce((n, r) => n + r.length, 0) / photos.length;
}

/**
 * Light and colour: k-means on brightness, warmth and colourfulness, each measured against the
 * spread of this set, so a set that is all warm still splits into its warmer and cooler parts.
 * Each heap is named by what sets it apart.
 */
export function moodGroups(photos: Photo[], features: Map<string, PhotoFeatures>, lang: 'zh' | 'en'): PhotoGroup[] {
 const have = photos.filter(p => features.has(p.id)).sort(byTime), none = photos.filter(p => !features.has(p.id));
 const out: PhotoGroup[] = [];
 if (have.length) {
  const raw = have.map(p => {const f = features.get(p.id)!; return [f.light, f.warm ?? 0, Math.min(1.5, f.color)];});
  const mean = [0, 1, 2].map(d => raw.reduce((a, v) => a + v[d], 0) / raw.length);
  const sd = [0, 1, 2].map(d => Math.sqrt(raw.reduce((a, v) => a + (v[d] - mean[d]) ** 2, 0) / raw.length));
  // Differences too small to see do not count.
  const floor = [.04, .02, .05];
  const z = raw.map(v => v.map((x, d) => sd[d] > floor[d] ? (x - mean[d]) / sd[d] : 0));
  const k = Math.max(1, Math.min(6, have.length, Math.round(Math.sqrt(have.length / 4)) + 1));
  const dist = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // Farthest-point start, so the result is the same every time.
  const centres: number[][] = [z.reduce((best, v) => dist(v, [0, 0, 0]) > dist(best, [0, 0, 0]) ? v : best, z[0])];
  while (centres.length < k) centres.push(z.reduce((best, v) => Math.min(...centres.map(c => dist(v, c))) > Math.min(...centres.map(c => dist(best, c))) ? v : best, z[0]));
  let label = z.map(() => 0);
  for (let it = 0; it < 16; it++) {
   label = z.map(v => centres.reduce((bi, c, i) => dist(v, c) < dist(v, centres[bi]) ? i : bi, 0));
   for (let i = 0; i < centres.length; i++) {
    const m = z.filter((_, j) => label[j] === i);
    if (m.length) centres[i] = [0, 1, 2].map(d => m.reduce((a, v) => a + v[d], 0) / m.length);
   }
  }
  // Strong and mild words, so heaps that lean the same way but not as far read differently.
  const words = lang === 'zh'
   ? {bright: ['明亮', '偏亮'], dark: ['暗調', '偏暗'], warm: ['暖色', '偏暖'], cool: ['冷色', '偏冷'], vivid: ['鮮豔', '偏鮮豔'], soft: ['柔和', '偏柔和'], mono: '黑白', muted: '低彩度', even: '自然光'}
   : {bright: ['Bright', 'Brighter'], dark: ['Dark', 'Darker'], warm: ['Warm', 'Warmer'], cool: ['Cool', 'Cooler'], vivid: ['Vivid', 'More vivid'], soft: ['Soft', 'Softer'], mono: 'Black & white', muted: 'Muted', even: 'Natural'};
  const word = (pair: string[], z: number) => Math.abs(z) >= 1 ? pair[0] : pair[1];
  const heaps = centres.map((c, i) => {
   const idx = label.map((l, j) => l === i ? j : -1).filter(j => j >= 0);
   const absColor = idx.reduce((a, j) => a + raw[j][2], 0) / Math.max(1, idx.length);
   const light = idx.reduce((a, j) => a + raw[j][0], 0) / Math.max(1, idx.length);
   // [strength, reading order, word]; the two strongest are named, light before warmth before colour.
   const traits: [number, number, string][] = [];
   if (absColor < .06) traits.push([9, 0, words.mono]); else if (absColor < .14) traits.push([2, 3, words.muted]);
   if (c[0] > .55) traits.push([c[0], 1, word(words.bright, c[0])]); else if (c[0] < -.55) traits.push([-c[0], 1, word(words.dark, c[0])]);
   if (absColor >= .06) {if (c[1] > .55) traits.push([c[1], 2, word(words.warm, c[1])]); else if (c[1] < -.55) traits.push([-c[1], 2, word(words.cool, c[1])]);}
   if (absColor >= .14) {if (c[2] > .55) traits.push([c[2], 3, word(words.vivid, c[2])]); else if (c[2] < -.55) traits.push([-c[2], 3, word(words.soft, c[2])]);}
   const name = traits.sort((a, b) => b[0] - a[0]).slice(0, 2).sort((a, b) => a[1] - b[1]).map(t => t[2]).join(lang === 'zh' ? '・' : ', ') || words.even;
   return {name, light, ids: idx.map(j => have[j].id)};
  }).filter(h => h.ids.length).sort((a, b) => b.light - a.light);
  const seen = new Map<string, number>();
  heaps.forEach((h, i) => {
   const n = (seen.get(h.name) ?? 0) + 1; seen.set(h.name, n);
   out.push({id: `mood-${i}`, name: n > 1 ? `${h.name} ${n}` : h.name, ids: h.ids});
  });
 }
 if (none.length) out.push({id: 'mood-none', name: lang === 'zh' ? '尚未分析' : 'Not analysed yet', ids: none.map(p => p.id)});
 return out;
}

export function shapeGroups(photos: Photo[], aspectOf: (id: string) => number, lang: 'zh' | 'en'): PhotoGroup[] {
 const kinds: [string, string, string, (a: number) => boolean][] = [
  ['wide', '橫幅', 'Landscape', a => a >= 1.15 && a < 2], ['tall', '直幅', 'Portrait', a => a < .87],
  ['square', '方形', 'Square', a => a >= .87 && a < 1.15], ['pano', '全景', 'Panorama', a => a >= 2]];
 const sorted = photos.slice().sort(byTime);
 return kinds.map(([id, zh, en, test]) => ({id: `shape-${id}`, name: lang === 'zh' ? zh : en, ids: sorted.filter(p => test(aspectOf(p.id) || p.width / p.height)).map(p => p.id)})).filter(g => g.ids.length);
}

export function ratingGroups(photos: Photo[], lang: 'zh' | 'en'): PhotoGroup[] {
 const sorted = photos.slice().sort(byTime);
 const out: PhotoGroup[] = [];
 const fav = sorted.filter(p => p.favorite);
 if (fav.length) out.push({id: 'rating-fav', name: lang === 'zh' ? '♥ 最愛' : '♥ Favourites', ids: fav.map(p => p.id)});
 for (let r = 5; r >= 1; r--) {
  const ids = sorted.filter(p => !p.favorite && p.rating === r).map(p => p.id);
  if (ids.length) out.push({id: `rating-${r}`, name: '★'.repeat(r), ids});
 }
 const none = sorted.filter(p => !p.favorite && !p.rating);
 if (none.length) out.push({id: 'rating-0', name: lang === 'zh' ? '未評分' : 'Not rated', ids: none.map(p => p.id)});
 return out;
}

/** Keywords and tags: each photo goes with its most common keyword shared by at least two photos. */
export function tagGroups(photos: Photo[], lang: 'zh' | 'en'): PhotoGroup[] {
 const words = (p: Photo) => [...new Set([...p.tags, ...p.keywords].map(w => w.trim()).filter(Boolean))];
 const count = new Map<string, number>();
 for (const p of photos) for (const w of words(p)) count.set(w, (count.get(w) ?? 0) + 1);
 const heaps = new Map<string, string[]>(), rest: string[] = [];
 for (const p of photos.slice().sort(byTime)) {
  const w = words(p).filter(x => (count.get(x) ?? 0) >= 2).sort((a, b) => count.get(b)! - count.get(a)! || a.localeCompare(b))[0];
  if (w) heaps.set(w, [...(heaps.get(w) ?? []), p.id]); else rest.push(p.id);
 }
 const out = [...heaps].sort((a, b) => b[1].length - a[1].length).map(([w, ids], i) => ({id: `tag-${i}`, name: w, ids}));
 if (rest.length) out.push({id: 'tag-none', name: lang === 'zh' ? '沒有關鍵字' : 'No keywords', ids: rest});
 return out;
}

/** The recommended pick, the rest worth a look, and what can be skipped (repeats, blur, bad exposure). */
export function pickGroups(photos: Photo[], features: Map<string, PhotoFeatures>, picked: string[], lang: 'zh' | 'en'): PhotoGroup[] {
 const chosen = new Set(picked), score = scorePhotos(photos, features);
 const ordered = photos.slice().sort(byTime);
 const repeat = new Set<string>();
 for (const r of similarGroups(ordered, features)) {
  if (r.length < 2) continue;
  const best = r.reduce((a, b) => (score.get(b.id) ?? 0) > (score.get(a.id) ?? 0) ? b : a);
  for (const p of r) if (p !== best) repeat.add(p.id);
 }
 const sharp = photos.map(p => features.get(p.id)?.sharp).filter((v): v is number => v !== undefined);
 const mean = sharp.reduce((a, b) => a + b, 0) / Math.max(1, sharp.length);
 const sd = Math.sqrt(sharp.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, sharp.length)) || 1;
 const weak = (p: Photo) => {
  const f = features.get(p.id);
  return !!f && !p.favorite && p.rating < 3 && ((f.sharp - mean) / sd < -1.4 || f.light < .1 || f.light > .93);
 };
 const rest = ordered.filter(p => !chosen.has(p.id));
 const skip = rest.filter(p => repeat.has(p.id) || weak(p)), keep = rest.filter(p => !skip.includes(p));
 const out: PhotoGroup[] = [];
 const pickedIds = picked.filter(id => photos.some(p => p.id === id));
 if (pickedIds.length) out.push({id: 'pick-yes', name: lang === 'zh' ? '推薦' : 'Recommended', ids: pickedIds});
 if (keep.length) out.push({id: 'pick-maybe', name: lang === 'zh' ? '備選' : 'Also good', ids: keep.sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0)).map(p => p.id)});
 if (skip.length) out.push({id: 'pick-skip', name: lang === 'zh' ? '可略過（重複、模糊或曝光）' : 'Can skip (repeats, blur, exposure)', ids: skip.map(p => p.id)});
 return out;
}

export function groupPhotos(photos: Photo[], by: GroupBy, c: GroupContext): PhotoGroup[] {
 switch (by) {
  case 'scene': return sceneGroups(photos, c.lang);
  case 'similar': return similarHeaps(photos, c.features, c.lang);
  case 'mood': return moodGroups(photos, c.features, c.lang);
  case 'shape': return shapeGroups(photos, c.aspectOf, c.lang);
  case 'rating': return ratingGroups(photos, c.lang);
  case 'tag': return tagGroups(photos, c.lang);
  case 'pick': return pickGroups(photos, c.features, c.picked ?? [], c.lang);
 }
}

/** Which groupings say something about this set (a single heap says nothing). */
export function usefulKinds(photos: Photo[], c: GroupContext): GroupBy[] {
 return GROUP_KINDS.filter(by => {
  if (by === 'pick') return photos.length >= 6 && !!c.picked?.length;
  if (by === 'mood' || by === 'similar') if (photos.filter(p => c.features.has(p.id)).length < photos.length * .5) return false;
  const g = groupPhotos(photos, by, c);
  return g.length >= 2 && g.length <= Math.max(3, photos.length / 1.5);
 });
}

/** The grouping that tells this set apart best, and why. */
export function chooseGrouping(photos: Photo[], c: GroupContext): {by: GroupBy; why: string} {
 const zh = c.lang === 'zh', n = photos.length;
 const timed = photos.filter(p => p.taken !== undefined);
 const days = new Set(timed.map(p => dayKey(p.taken!))).size;
 if (timed.length >= n * .6 && days >= 2) return {by: 'scene', why: zh ? `照片跨 ${days} 天，依日期和時段分開` : `The photos span ${days} days: grouped by day and time`};
 const analysed = photos.filter(p => c.features.has(p.id)).length >= n * .5;
 const bursts = analysed ? burstShare(photos, c.features) : 0;
 // Only while the heaps stay few enough to take in at a glance.
 if (bursts >= .4 && similarHeaps(photos, c.features, c.lang).length <= Math.max(12, n / 10)) return {by: 'similar', why: zh ? `${Math.round(bursts * 100)}% 是連拍或相似照：放在一起，方便每組挑一張` : `${Math.round(bursts * 100)}% are bursts or near-repeats: together, so you can keep one of each`};
 if (timed.length >= n * .6) {
  const scenes = sceneGroups(photos, c.lang);
  if (scenes.length >= 3 && n / scenes.length >= 3) return {by: 'scene', why: zh ? `拍攝時間有 ${scenes.length} 段明顯的停頓，依場景分開` : `Shooting pauses ${scenes.length - 1} times: grouped by scene`};
 }
 const rated = photos.filter(p => p.rating || p.favorite);
 if (rated.length >= n * .3 && new Set(rated.map(p => p.favorite ? 6 : p.rating)).size >= 2) return {by: 'rating', why: zh ? '大多已評分，依評分分開' : 'Most photos are rated: grouped by rating'};
 if (photos.filter(p => p.tags.length || p.keywords.length).length >= n * .4) return {by: 'tag', why: zh ? '照片帶有關鍵字，依關鍵字分開' : 'The photos carry keywords: grouped by keyword'};
 if (analysed) return {by: 'mood', why: zh ? '依光線和色調分開，同一種氛圍放在一起' : 'Grouped by light and colour, so each mood sits together'};
 return {by: 'shape', why: zh ? '依直幅、橫幅分開' : 'Grouped by orientation'};
}

/** Board units left above each heap for its title. */
export const HEAD = 64;

/** Heaps laid out like shelves: each a small grid, side by side while they fit in `cols` slots. */
export function layoutGroups(groups: string[][], cols: number, origin: Pos = [CELL / 2, CELL / 2]): Map<string, Pos> {
 const out = new Map<string, Pos>(), width = Math.max(2, Math.floor(cols));
 let col = 0, top = 0, shelf = 0;
 for (const ids of groups) {
  if (!ids.length) continue;
  const c = Math.max(1, Math.min(width, Math.ceil(Math.sqrt(ids.length * 1.8))));
  const rows = Math.ceil(ids.length / c);
  if (col > 0 && col + c > width) {col = 0; top += shelf + GAP * 2; shelf = 0;}
  ids.forEach((id, i) => out.set(id, [origin[0] + (col + i % c) * PITCH, origin[1] + top + HEAD + Math.floor(i / c) * PITCH]));
  col += c + 1;
  shelf = Math.max(shelf, HEAD + rows * PITCH);
 }
 return out;
}

/** Where a heap's title goes: above the top-left of its photos (board units), or nothing once it is empty. */
export function titleAt(pos: Record<string, Pos>, ids: string[]): Pos | undefined {
 const b = slotBounds(pos, ids);
 return b ? [b.x, b.y - 18] : undefined;
}

/**
 * After photos were dragged: a photo dropped on another heap joins it; one dropped back on its
 * own heap stays; one dropped away from every heap leaves its heap. A heap moved as a whole
 * stays together, unless it was dropped on another heap, which it then joins. Empty heaps disappear.
 */
export function regroup(groups: PhotoGroup[], pos: Record<string, Pos>, moved: string[]): PhotoGroup[] {
 const mv = new Set(moved);
 const whole = new Set(groups.filter(g => g.ids.length && g.ids.every(id => mv.has(id))).map(g => g.id));
 const next = groups.map(g => ({...g, ids: whole.has(g.id) ? g.ids.slice() : g.ids.filter(id => !mv.has(id))}));
 const area = new Map(next.map(g => [g.id, whole.has(g.id) ? undefined : slotBounds(pos, g.ids)]));
 const landing = (p: Pos) => next.find(g => {
  const b = area.get(g.id);
  return b && p[0] >= b.x - GAP && p[0] <= b.x + b.w + GAP && p[1] >= b.y - HEAD && p[1] <= b.y + b.h + GAP;
 });
 for (const g of next) {
  if (!whole.has(g.id)) continue;
  const at = g.ids.map(id => pos[id]).filter(Boolean);
  if (!at.length) continue;
  const into = landing([at.reduce((a, p) => a + p[0], 0) / at.length, at.reduce((a, p) => a + p[1], 0) / at.length]);
  if (into) {into.ids.push(...g.ids); g.ids = [];}
 }
 const owner = new Map<string, string>();
 for (const g of groups) for (const id of g.ids) owner.set(id, g.id);
 for (const id of moved) {
  const o = owner.get(id), p = pos[id];
  if (!p || (o && whole.has(o))) continue;
  landing(p)?.ids.push(id);
 }
 return next.filter(g => g.ids.length);
}
