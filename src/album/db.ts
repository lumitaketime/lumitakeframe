// IndexedDB storage. Projects are JSON records; images, audio and fonts are blobs keyed
// "<projectId>/<kind>/<id>". User-level data (lab specs, presets, pinned designs) lives in meta.
import type {Project} from './model.ts';

const NAME = 'lumitake-album';
let opening: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
 opening ??= new Promise((resolve, reject) => {
  const req = indexedDB.open(NAME, 1);
  req.onupgradeneeded = () => {
   const db = req.result;
   for (const store of ['projects', 'blobs', 'meta']) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
  };
  req.onsuccess = () => {
   const db = req.result;
   db.onversionchange = () => {db.close(); opening = undefined;};
   resolve(db);
  };
  req.onerror = () => {opening = undefined; reject(req.error);};
  req.onblocked = () => reject(new Error('blocked'));
 });
 return opening;
}
function done<T>(req: IDBRequest<T>): Promise<T> {
 return new Promise((resolve, reject) => {req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);});
}
async function store(name: string, mode: IDBTransactionMode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

export async function listProjects(): Promise<Project[]> { return done((await store('projects')).getAll()) as Promise<Project[]>; }
export async function loadProject(id: string): Promise<Project | undefined> { return done((await store('projects')).get(id)) as Promise<Project | undefined>; }
export async function saveProject(p: Project) { await done((await store('projects', 'readwrite')).put(p, p.id)); }
export async function deleteProject(id: string) {
 await done((await store('projects', 'readwrite')).delete(id));
 await done((await store('blobs', 'readwrite')).delete(IDBKeyRange.bound(id + '/', id + '/\uffff')));
}

export const blobKey = (project: string, kind: 'thumb' | 'proxy' | 'orig' | 'asset', id: string) => `${project}/${kind}/${id}`;
export async function putBlob(key: string, blob: Blob) { await done((await store('blobs', 'readwrite')).put(blob, key)); }
export async function getBlob(key: string): Promise<Blob | undefined> { return done((await store('blobs')).get(key)) as Promise<Blob | undefined>; }
export async function deleteBlob(key: string) { await done((await store('blobs', 'readwrite')).delete(key)); }
export async function blobKeys(prefix: string): Promise<string[]> {
 return (await done((await store('blobs')).getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')))) as string[];
}

export async function getMeta<T>(key: string): Promise<T | undefined> { return done((await store('meta')).get(key)) as Promise<T | undefined>; }
export async function setMeta(key: string, value: unknown) { await done((await store('meta', 'readwrite')).put(value, key)); }

export async function storageInfo(): Promise<{usage: number; quota: number; persisted: boolean} | undefined> {
 if (!navigator.storage?.estimate) return undefined;
 const {usage = 0, quota = 0} = await navigator.storage.estimate();
 const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
 return {usage, quota, persisted};
}
export async function askPersistence(): Promise<boolean> {
 try {return navigator.storage?.persist ? await navigator.storage.persist() : false;} catch {return false;}
}
export async function blobsWithPrefix(prefix: string): Promise<[string, Blob][]> {
 const s = await store('blobs');
 return new Promise((resolve, reject) => {
  const out: [string, Blob][] = [];
  const req = s.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
  req.onsuccess = () => {const c = req.result; if (!c) {resolve(out); return;} out.push([String(c.key), c.value as Blob]); c.continue();};
  req.onerror = () => reject(req.error);
 });
}
