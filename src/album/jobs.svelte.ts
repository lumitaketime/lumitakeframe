// Exports that keep running while you do something else: the home screen, the workspace's header,
// the window title and the Mac app's Dock all show how far they are, and each can be cancelled.
// A project left while one of its exports runs keeps its images in memory until the export ends.
import {t} from './i18n.svelte.ts';
import {store} from './store.svelte.ts';
import {desktop} from './desktop.ts';

export type JobKind = 'export' | 'video' | 'photos';
export interface Job {
 id: string;
 kind: JobKind;
 /** The project and the design or show it exports. */
 project: string;
 target: string;
 title: string;
 /** What it is doing now, e.g. "3/12 · Spread 3". */
 label: string;
 done: number;
 total: number;
 started: number;
}

export const jobs = $state<{list: Job[]}>({list: []});
const cancels = new Map<string, {cancel: boolean}>();
let next = 0;
/** Work to do once a project's exports end: freeing the images of a project that was left. */
let after: {project: string; run: () => void} | null = null;

export const fraction = (j: Job) => j.total > 0 ? Math.min(1, Math.max(0, j.done / j.total)) : 0;
/** All running exports together, 0–1, or -1 when none runs. */
export function overall(): number {
 if (!jobs.list.length) return -1;
 return jobs.list.reduce((s, j) => s + fraction(j), 0) / jobs.list.length;
}
/** Seconds left, once enough has been done to tell. */
export function remaining(j: Job, now = Date.now()): number | undefined {
 const f = fraction(j), spent = (now - j.started) / 1000;
 if (f < .03 || spent < 2) return undefined;
 return spent * (1 - f) / f;
}
export const jobFor = (target: string, kind?: JobKind) => jobs.list.find(j => j.target === target && (!kind || j.kind === kind));
export const busy = (project: string) => jobs.list.some(j => j.project === project);
export function cancelJob(id: string) { const c = cancels.get(id); if (c) c.cancel = true; }
export function cancelProject(project: string) { for (const j of jobs.list) if (j.project === project) cancelJob(j.id); }

/** Runs an export as a job. `progress` takes what was done of how much, and what it is doing. */
export async function track<T>(info: {kind: JobKind; project: string; target: string; title: string}, work: (progress: (done: number, total: number, label?: string) => void, cancel: {cancel: boolean}) => Promise<T>): Promise<T> {
 const id = `job${++next}`, cancel = {cancel: false};
 cancels.set(id, cancel);
 jobs.list.push({...info, id, label: '', done: 0, total: 1, started: Date.now()});
 const job = jobs.list[jobs.list.length - 1];
 try {
  return await work((done, total, label) => {job.done = done; job.total = total; if (label !== undefined) job.label = label;}, cancel);
 } finally {
  cancels.delete(id);
  const i = jobs.list.findIndex(j => j.id === id);
  if (i >= 0) jobs.list.splice(i, 1);
  if (after && !busy(after.project)) {const a = after; after = null; a.run();}
 }
}

/** Frees a project's resources now, or once its running exports end. */
export function whenIdle(project: string, run: () => void) {
 if (after) {const a = after; after = null; a.run();}
 if (busy(project)) after = {project, run}; else run();
}
/** Opening a project: one reopened keeps what was kept for its exports; another one's is freed first. */
export function reopening(project: string) {
 if (!after) return;
 const a = after; after = null;
 if (a.project !== project) {cancelProject(a.project); a.run();}
}

/** What a job is doing, in words. */
export function jobLabel(j: Job): string {
 const pct = `${Math.round(fraction(j) * 100)}%`;
 if (j.kind === 'video') {
  if (j.label === 'prepare') return t('準備中', 'Preparing');
  if (j.label === 'audio') return t('編碼音樂', 'Encoding audio');
  if (j.label === 'record') return t(`即時錄製 ${pct}`, `Recording ${pct}`);
  return t(`影格 ${j.done}/${j.total} · ${pct}`, `Frame ${j.done}/${j.total} · ${pct}`);
 }
 return `${j.done}/${j.total}${j.label ? ' · ' + j.label : ''}`;
}
/** "About 2 min left". */
export function leftLabel(j: Job, now = Date.now()): string {
 const s = remaining(j, now);
 if (s === undefined) return '';
 if (s < 60) return t('不到 1 分鐘', 'Under a minute');
 const m = Math.round(s / 60);
 return t(`約剩 ${m} 分鐘`, `About ${m} min left`);
}
/** An export ended: say so, and in the Mac app bounce the Dock if the app is in the background. */
export function finished(message: string) {
 store.notify(message);
 desktop?.attention?.();
}
