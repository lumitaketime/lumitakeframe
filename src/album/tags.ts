// Rating, favourites, layout roles, groups and custom tags. Keys: 0–5 rating, f favourite,
// c cover, m main image, p panorama, g group, u ungroup.
import type {Photo, Role} from './model.ts';
import {uid} from './model.ts';
import {store} from './store.svelte.ts';
import {t} from './i18n.svelte.ts';

const pick = (ids: string[]): Photo[] => ids.map(id => store.photo(id)).filter((p): p is Photo => !!p);

export function setRating(ids: string[], n: number) {
 const ps = pick(ids);
 const same = ps.every(p => p.rating === n);
 store.edit(() => {for (const p of ps) p.rating = same ? 0 : n;});
}
export function toggleFavorite(ids: string[]) {
 const ps = pick(ids), on = !ps.every(p => p.favorite);
 store.edit(() => {for (const p of ps) p.favorite = on;});
}
export function toggleRole(ids: string[], role: Role) {
 const ps = pick(ids), clear = ps.every(p => p.role === role);
 store.edit(() => {for (const p of ps) {if (clear) delete p.role; else p.role = role;}});
}
export function group(ids: string[]) {
 const ps = pick(ids);
 if (ps.length < 2) {store.notify(t('請先選取兩張以上照片再綁定群組', 'Select two or more photos to group')); return;}
 const id = uid();
 store.edit(() => {for (const p of ps) p.group = id;});
 store.notify(t(`已將 ${ps.length} 張照片綁定在同一跨頁`, `Grouped ${ps.length} photos onto one spread`));
}
export function ungroup(ids: string[]) {
 const ps = pick(ids);
 store.edit(() => {for (const p of ps) delete p.group;});
}
export function addTag(name: string) {
 const p = store.project, n = name.trim();
 if (!p || !n || p.tags.includes(n)) return;
 store.edit(() => {p.tags.push(n);});
}
export function renameTag(old: string, name: string) {
 const p = store.project, n = name.trim();
 if (!p || !n || old === n || p.tags.includes(n)) return;
 store.edit(() => {
  p.tags = p.tags.map(x => x === old ? n : x);
  for (const ph of p.photos) ph.tags = ph.tags.map(x => x === old ? n : x);
 });
}
export function deleteTag(name: string) {
 const p = store.project;
 if (!p) return;
 store.edit(() => {
  p.tags = p.tags.filter(x => x !== name);
  for (const ph of p.photos) ph.tags = ph.tags.filter(x => x !== name);
 });
}
export function toggleTag(ids: string[], name: string) {
 const ps = pick(ids), on = !ps.every(p => p.tags.includes(name));
 store.edit(() => {for (const p of ps) p.tags = on ? [...new Set([...p.tags, name])] : p.tags.filter(x => x !== name);});
}
/** Handles a tagging key for the given photos; returns true when the key was used. */
export function tagKey(e: KeyboardEvent, ids: string[]): boolean {
 if (!ids.length || e.metaKey || e.ctrlKey || e.altKey) return false;
 const k = e.key.toLowerCase();
 if (/^[0-5]$/.test(k)) {setRating(ids, Number(k)); return true;}
 if (k === 'f') {toggleFavorite(ids); return true;}
 if (k === 'c') {toggleRole(ids, 'cover'); return true;}
 if (k === 'm') {toggleRole(ids, 'main'); return true;}
 if (k === 'p') {toggleRole(ids, 'panorama'); return true;}
 if (k === 'g') {group(ids); return true;}
 if (k === 'u') {ungroup(ids); return true;}
 return false;
}
