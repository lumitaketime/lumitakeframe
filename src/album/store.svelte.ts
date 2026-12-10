// Application state: the open project, what is being edited, selection, undo history,
// autosave and user-level data (lab specs, presets, pinned designs).
import type {Block, Defaults, Design, DesignKind, Item, Leaf, Photo, Project, Show, Spec, Spread, SpreadKind, Wall} from './model.ts';
import {baseDefaults, cloneFresh, project as newProject, spread as newSpread, uid} from './model.ts';
import type {WizardOptions} from './autodesign.ts';
import {leaves} from './layout.ts';
import {ALBUM_PRESETS, copySpec, geometry} from './units.ts';
import * as db from './db.ts';
import {closeCache, openCache} from './cache.svelte.ts';
import {reopening, whenIdle} from './jobs.svelte.ts';
import {findOnDisk, forgetOriginals} from './images.ts';
import {report, timed} from './diagnostics.ts';
import {inApp} from './desktop.ts';

export type Selection =
 | {t: 'block'; id: string}
 | {t: 'leaf'; block: string; leaf: string}
 | {t: 'text'; id: string}
 | {t: 'decor'; id: string}
 | {t: 'print'; id: string}
 | {t: 'slide'; id: string};
export interface Pinned { id: string; name: string; kind: SpreadKind; w: number; h: number; bleed: number; count: number; items: Item[] }
export interface UserData {
 specs: Spec[]; presets: {id: string; name: string; options: WizardOptions; spec?: string}[]; pinned: Pinned[];
 defaults: Defaults; studio: string; logo?: string; showTemplates: {id: string; name: string; show: Partial<Show>}[];
}
const emptyUser = (): UserData => ({specs: [], presets: [], pinned: [], defaults: baseDefaults(), studio: '', showTemplates: []});

export type View = 'planner' | 'designer';
/** Undo history keeps at most this many characters of project JSON, so big projects stay light. */
const HISTORY_CHARS = 60_000_000;
/** Asks the browser once to keep this site's data under storage pressure, when work worth keeping
 *  starts (a new project). Chrome and Edge decide on their own; Firefox asks the user. */
async function keepData() {
 if (inApp()) return; // The Mac app's storage is its own.
 try {
  // Diagnostics show the outcome (Help › Diagnostics › Copy); a refusal is not an error.
  const info = await db.storageInfo();
  if (info && !info.persisted) await db.askPersistence();
 } catch {/* not available */}
}
class Store {
 project = $state<Project | null>(null);
 /** Id of the design, wall or show being edited. */
 currentId = $state('');
 view = $state<View>('planner');
 /** The photo pool board is open in place of the planner or designer. */
 pool = $state(false);
 /** Items shown on the designer canvas instead of the spread's own, while hovering a suggestion. */
 preview = $state.raw<Item[] | null>(null);
 /** Previewed items for several slides at once (a two-slide layout of a post), by slide index. */
 previewAt = $state.raw<Record<number, Item[]> | null>(null);
 /** Bumped right before a layout change that the designer should animate. */
 morphSeq = $state(0);
 /** Something the next editor to open should do first, such as showing the layout sheet of a new blank post. */
 intent = $state<null | 'presets'>(null);
 spreadIndex = $state(0);
 /** Spreads selected in the planner. */
 picked = $state<string[]>([]);
 selection = $state<Selection | null>(null);
 /** Photos selected in the image well and browser. */
 photoSel = $state<string[]>([]);
 showNames = $state(false);
 showWarnings = $state(true);
 showGuides = $state(true);
 theater = $state(false);
 /** A dialog is open, so editor shortcuts stay off. */
 modal = $state(false);
 browser = $state<{open: boolean; photo?: string}>({open: false});
 user = $state<UserData>(emptyUser());
 saving = $state(false);
 savedAt = $state(0);
 /** Why the last save failed ('full' when storage is out of space), until a save succeeds. */
 saveError = $state<'' | 'full' | 'failed'>('');
 /** Edits not yet written to storage. */
 dirty = $state(false);
 message = $state<{text: string; undo?: boolean} | null>(null);
 canUndo = $state(false);
 canRedo = $state(false);
 private past: string[] = [];
 private pastSize = 0;
 private future: string[] = [];
 private last = '';
 private timer: ReturnType<typeof setTimeout> | undefined;
 private retry: ReturnType<typeof setTimeout> | undefined;
 private failures = 0;

 get design(): Design | undefined { return this.project?.designs.find(d => d.id === this.currentId); }
 get wall(): Wall | undefined { return this.project?.walls.find(w => w.id === this.currentId); }
 get show(): Show | undefined { return this.project?.shows.find(s => s.id === this.currentId); }
 get spread(): Spread | undefined {
  const d = this.design;
  if (!d) return undefined;
  if (this.spreadIndex === -1) return d.cover;
  return d.spreads[Math.min(this.spreadIndex, d.spreads.length - 1)];
 }
 /** Photos by id, rebuilt only when photos are added, removed or replaced (not when one is edited). */
 #byId = $derived.by(() => {
  const m = new Map<string, Photo>();
  for (const p of this.project?.photos ?? []) if (!m.has(p.id)) m.set(p.id, p);
  return m;
 });
 photo(id: string): Photo | undefined { return this.#byId.get(id); }
 aspectOf = (id: string) => {const p = this.photo(id); return p ? p.width / p.height : 1.5;};
 sizeOf = (id: string) => {const p = this.photo(id); return p ? {w: p.width, h: p.height} : {w: 3, h: 2};};

 async loadUser() {
  const saved = await db.getMeta<UserData>('user').catch(() => undefined);
  this.user = {...emptyUser(), ...(saved ?? {})};
 }
 async saveUser() { await db.setMeta('user', $state.snapshot(this.user)); }

 async open(id: string) {
  const p = await db.loadProject(id);
  if (!p) return;
  reopening(p.id);
  await openCache(p.id);
  await findOnDisk(p);
  this.project = p;
  this.currentId = p.designs[0]?.id ?? p.walls[0]?.id ?? p.shows[0]?.id ?? '';
  // A post opens on its strip, where it is edited; albums open on the spread overview.
  const first = p.designs.find(d => d.id === this.currentId);
  this.view = first?.kind === 'social' && first.spreads.length ? 'designer' : 'planner';
  this.pool = false; this.spreadIndex = 0; this.selection = null; this.picked = []; this.photoSel = [];
  this.past = []; this.pastSize = 0; this.future = []; this.last = JSON.stringify(p); this.sync();
 }
 async create(name: string, storeOriginals: boolean): Promise<string> {
  const p = newProject(name);
  p.storeOriginals = storeOriginals;
  await db.saveProject(p);
  void keepData();
  return p.id;
 }
 async close() {
  await this.flush();
  const id = this.project?.id;
  this.project = null; this.currentId = ''; this.selection = null; this.theater = false;
  // An undo offer belongs to the project just closed.
  if (this.message?.undo) this.message = null;
  // An export still running keeps reading this project's images and originals until it ends.
  if (id) whenIdle(id, () => {closeCache(); forgetOriginals();});
 }

 private sync() { this.canUndo = this.past.length > 0; this.canRedo = this.future.length > 0; }
 /** Records the current state as one undoable step and schedules a save. */
 commit() {
  if (!this.project) return;
  this.project.updated = Date.now();
  const start = performance.now();
  const now = JSON.stringify(this.project);
  timed('album:undo-step', start);
  if (now === this.last) return;
  this.past.push(this.last); this.pastSize += this.last.length;
  while (this.past.length > 1 && (this.past.length > 120 || this.pastSize > HISTORY_CHARS)) this.pastSize -= this.past.shift()!.length;
  this.future = []; this.last = now; this.sync();
  this.schedule();
 }
 /** Applies a change that is saved but not undoable on its own, such as placing new photos on the pool board. */
 quiet(fn: () => void) {
  fn();
  if (!this.project) return;
  this.last = JSON.stringify(this.project);
  this.schedule();
 }
 /** Applies a change and commits it. */
 edit(fn: () => void) { fn(); this.commit(); }
 undo() {
  const prev = this.past.pop();
  if (!prev || !this.project) return;
  this.pastSize -= prev.length;
  this.future.push(this.last); this.restore(prev);
 }
 redo() {
  const next = this.future.pop();
  if (!next || !this.project) return;
  this.past.push(this.last); this.pastSize += this.last.length; this.restore(next);
 }
 private restore(json: string) {
  this.last = json;
  this.project = JSON.parse(json);
  this.validate(); this.sync(); this.schedule();
 }
 /** Drops a selection that no longer exists. */
 validate() {
  const p = this.project;
  if (!p) return;
  if (!p.designs.some(d => d.id === this.currentId) && !p.walls.some(w => w.id === this.currentId) && !p.shows.some(s => s.id === this.currentId)) this.currentId = p.designs[0]?.id ?? p.walls[0]?.id ?? p.shows[0]?.id ?? '';
  const d = this.design;
  if (d && this.spreadIndex >= d.spreads.length) this.spreadIndex = Math.max(0, d.spreads.length - 1);
  if (d && this.spreadIndex === -1 && !d.cover) this.spreadIndex = 0;
  const s = this.selection;
  if (!s) return;
  if (s.t === 'print') {if (!this.wall?.prints.some(x => x.id === s.id)) this.selection = null; return;}
  if (s.t === 'slide') {if (!this.show?.slides.some(x => x.id === s.id)) this.selection = null; return;}
  const items = this.spread?.items ?? [];
  if (s.t === 'leaf') {
   const b = items.find(i => i.id === s.block);
   if (!b || b.t !== 'block' || !leaves(b.root).some(l => l.id === s.leaf)) this.selection = null;
  } else if (!items.some(i => i.id === s.id)) this.selection = null;
 }
 private schedule() {
  this.dirty = true;
  clearTimeout(this.timer);
  this.timer = setTimeout(() => void this.flush(), 700);
 }
 /** Writes the project now. A failed save stays marked (see saveError) and is retried, sooner
  *  after the first failure and then less often, until one succeeds. */
 async flush() {
  clearTimeout(this.timer); clearTimeout(this.retry);
  if (!this.project) return;
  this.saving = true;
  this.dirty = false;
  try {
   const start = performance.now();
   const writing = db.saveProject($state.snapshot(this.project) as Project);
   timed('album:save-copy', start); // the part that holds the page: snapshot and IndexedDB's own copy
   await writing;
   timed('album:save', start);
   this.savedAt = Date.now();
   if (this.saveError) this.notify('已重新儲存 · Saved again');
   this.saveError = ''; this.failures = 0;
  } catch (e) {
   this.dirty = true;
   this.failures++;
   const full = (e as {name?: string})?.name === 'QuotaExceededError' || /quota|space/i.test(String((e as {message?: string})?.message ?? ''));
   this.saveError = full ? 'full' : 'failed';
   report(e, 'save');
   if (this.failures === 1) this.notify(full ? '儲存失敗：裝置空間不足。請清出空間或匯出備份，會自動重試 · Saving failed: storage is full. Free some space or export a backup; it will retry.' : '儲存失敗，會自動重試 · Saving failed; it will retry.');
   this.retry = setTimeout(() => void this.flush(), Math.min(60_000, 5_000 * 2 ** (this.failures - 1)));
  } finally {this.saving = false;}
 }
 notify(text: string, undo = false) {
  this.message = {text, undo};
  const current = this.message;
  setTimeout(() => {if (this.message === current) this.message = null;}, undo ? 8000 : 4500);
 }

 // Selection helpers.
 item(id: string): Item | undefined { return this.spread?.items.find(i => i.id === id); }
 get selectedBlock(): Block | undefined {
  const s = this.selection;
  if (!s) return undefined;
  const id = s.t === 'leaf' ? s.block : s.t === 'block' ? s.id : '';
  const it = id ? this.item(id) : undefined;
  return it?.t === 'block' ? it : undefined;
 }
 get selectedLeaf(): Leaf | undefined {
  const s = this.selection;
  if (s?.t !== 'leaf') return undefined;
  const b = this.selectedBlock;
  return b ? leaves(b.root).find(l => l.id === s.leaf) : undefined;
 }
 /** How many times each photo is placed in the current design. */
 get usage(): Map<string, number> {
  const out = new Map<string, number>();
  const d = this.design;
  const count = (s?: Spread) => {for (const it of s?.items ?? []) if (it.t === 'block') for (const l of leaves(it.root)) out.set(l.photo, (out.get(l.photo) ?? 0) + 1);};
  if (d) {d.spreads.forEach(count); count(d.cover);}
  const w = this.wall;
  if (w) for (const p of w.prints) if (p.content) out.set(p.content.photo, (out.get(p.content.photo) ?? 0) + 1);
  const sh = this.show;
  if (sh) for (const s of sh.slides) if (s.t === 'photo') out.set(s.photo, (out.get(s.photo) ?? 0) + 1);
  return out;
 }

 // Designs.
 addDesign(kind: DesignKind, name: string, spec: Spec, spreads: Spread[]): Design {
  const d: Design = {id: uid(), kind, name, spec: copySpec(spec), spreads, created: Date.now()};
  this.project!.designs.push(d);
  this.currentId = d.id; this.view = 'planner'; this.spreadIndex = 0; this.selection = null;
  return d;
 }
 duplicateDesign(id: string, name?: string, revision = false): Design | undefined {
  const p = this.project, src = p?.designs.find(d => d.id === id);
  if (!p || !src) return undefined;
  const copy = cloneFresh($state.snapshot(src) as Design);
  copy.created = Date.now();
  if (revision) {
   const n = Math.max(0, ...p.designs.map(d => d.name === src.name || d.name.startsWith(baseName(src.name) + ' — Revision') ? d.revision ?? 0 : 0)) + 1;
   copy.revision = n; copy.name = `${baseName(src.name)} — Revision ${n}`;
  } else copy.name = name ?? `${src.name} - Copy`;
  p.designs.splice(p.designs.indexOf(src) + 1, 0, copy);
  this.currentId = copy.id; this.selection = null;
  return copy;
 }
 removeSubproject(id: string) {
  const p = this.project!;
  p.designs = p.designs.filter(d => d.id !== id);
  p.walls = p.walls.filter(w => w.id !== id);
  p.shows = p.shows.filter(s => s.id !== id);
  for (const sh of p.shows) sh.slides = sh.slides.filter(s => !(s.t === 'spread' && s.design === id) && !(s.t === 'wall' && s.wall === id));
  this.validate();
 }
 addSpread(at: number, kind: SpreadKind = 'spread') {
  const d = this.design!;
  const s = newSpread(kind);
  if (d.kind !== 'card' && d.spreads.length) s.bg = {...d.spreads[Math.max(0, Math.min(at - 1, d.spreads.length - 1))].bg};
  d.spreads.splice(at, 0, s);
  return s;
 }
 /** Number of pages, for the label in the top bar. */
 pages(d: Design) { return d.spreads.reduce((n, s) => n + (s.kind === 'single' ? 1 : 2), 0); }
 spreadSize(d: Design, s: Spread) { return geometry(d.spec, s.kind); }

 /** Saves the current spread as a reusable pinned design. */
 pin(name: string) {
  const d = this.design, s = this.spread;
  if (!d || !s) return;
  const g = geometry(d.spec, s.kind);
  const items = cloneFresh($state.snapshot(s.items) as Item[]);
  let count = 0;
  for (const it of items) if (it.t === 'block') for (const l of leaves(it.root)) {l.photo = ''; count++;}
  this.user.pinned.push({id: uid(), name, kind: s.kind, w: g.w, h: g.h, bleed: g.bleed, count, items});
  void this.saveUser();
 }
 allSpecs(): Spec[] { return [...this.user.specs, ...ALBUM_PRESETS]; }
}
const baseName = (n: string) => n.replace(/\s+—\s+Revision\s+\d+$/, '');

export const store = new Store();
