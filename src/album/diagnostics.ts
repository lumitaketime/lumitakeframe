// Local diagnostics: unexpected errors are kept in a short list on this device, so a problem can
// be described later (Help › Diagnostics › Copy). Nothing here is sent anywhere.

export interface Entry { at: number; kind: 'error' | 'rejection' | 'save'; message: string; stack?: string }

const KEY = 'album-diagnostics', MAX = 40;
/** Version and commit of this build, set by vite.config.mjs. */
export const build = {
 version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
 commit: typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : '',
 date: typeof __APP_DATE__ === 'string' ? __APP_DATE__ : '',
};
export const buildLabel = () => `v${build.version}${build.commit ? ` · ${build.commit}` : ''}`;

export function entries(): Entry[] {
 try {const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : [];} catch {return [];}
}
export function clearEntries() { try {localStorage.removeItem(KEY);} catch {/* nothing kept */} }

/** Messages browsers raise that are not faults of the app. */
const BENIGN = [/ResizeObserver loop/i, /^Script error\.?$/i, /AbortError/i, /The play\(\) request was interrupted/i];
export const isBenign = (message: string) => BENIGN.some(r => r.test(message));

function describe(error: unknown): {message: string; stack?: string} {
 if (error instanceof Error) return {message: `${error.name}: ${error.message}`, stack: error.stack?.split('\n').slice(0, 6).join('\n')};
 if (typeof error === 'string') return {message: error};
 try {return {message: JSON.stringify(error).slice(0, 300)};} catch {return {message: String(error)};}
}

/** Records an error; returns false when it was a benign browser message and nothing was kept. */
export function report(error: unknown, kind: Entry['kind'] = 'error'): boolean {
 const d = describe(error);
 if (isBenign(d.message)) return false;
 console.error(`[${kind}]`, error);
 const list = entries();
 const last = list[list.length - 1];
 // The same error over and over (in an animation frame, say) is kept once.
 if (last && last.message === d.message && Date.now() - last.at < 10_000) return true;
 list.push({at: Date.now(), kind, ...d});
 try {localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));} catch {/* storage full: the console still has it */}
 return true;
}

/** Catches errors nothing else handled. `onError` runs at most once a minute, for a short notice. */
export function catchErrors(onError: () => void): () => void {
 let told = 0;
 const tell = () => {if (Date.now() - told > 60_000) {told = Date.now(); onError();}};
 const fromOtherSite = (e: ErrorEvent) => !!e.filename && !e.filename.startsWith(location.origin);
 const error = (e: ErrorEvent) => {if (!fromOtherSite(e) && report(e.error ?? e.message, 'error')) tell();};
 const rejection = (e: PromiseRejectionEvent) => {if (report(e.reason, 'rejection')) tell();};
 addEventListener('error', error);
 addEventListener('unhandledrejection', rejection);
 return () => {removeEventListener('error', error); removeEventListener('unhandledrejection', rejection);};
}

/** The slowest of each timed step this session, in ms. */
const slowest = new Map<string, number>();
/** Records how long a step took since `start` (performance.now()): as a User Timing entry for
 *  DevTools › Performance (the timeline keeps the latest), and as this session's slowest. */
export function timed(name: string, start: number) {
 const ms = performance.now() - start;
 if (ms > (slowest.get(name) ?? -1)) slowest.set(name, ms);
 try {performance.clearMeasures(name); performance.measure(name, {start});} catch {/* older browsers */}
}
/** "undo step 31.9 ms, save copy 65.4 ms" for the steps timed so far. */
export function slowestTimings(): string {
 return [...slowest].map(([name, ms]) => `${name.replace(/^album:/, '').replace(/-/g, ' ')} ${ms.toFixed(1)} ms`).join(', ');
}

/** Plain-text report for copying: build, browser, storage, the slowest edits and the kept errors.
 *  No photos or names. */
export async function summary(): Promise<string> {
 const lines = [`Lumitake Album ${buildLabel()}${build.date ? ` (${build.date})` : ''}`, `Browser: ${navigator.userAgent}`, `Screen: ${screen.width}×${screen.height} @${devicePixelRatio}`];
 try {
  const e = await navigator.storage?.estimate?.(), p = await navigator.storage?.persisted?.();
  if (e) lines.push(`Storage: ${Math.round((e.usage ?? 0) / 1e6)} MB of ${Math.round((e.quota ?? 0) / 1e6)} MB, ${p ? 'persistent' : 'not persistent'}`);
 } catch {/* not available */}
 const timings = slowestTimings();
 if (timings) lines.push(`Slowest this session: ${timings}`);
 const list = entries();
 lines.push('', list.length ? `Errors (${list.length}):` : 'No errors recorded.');
 for (const x of list) lines.push(`${new Date(x.at).toISOString()} [${x.kind}] ${x.message}${x.stack ? '\n  ' + x.stack.replace(/\n/g, '\n  ') : ''}`);
 return lines.join('\n');
}
