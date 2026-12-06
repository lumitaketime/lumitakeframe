import {importPhotos, relink, storeAllOriginals, hasOriginal} from './images.ts';
import {store} from './store.svelte.ts';
import {addThumb} from './cache.svelte.ts';
import {blobKey, getBlob} from './db.ts';
import {t} from './i18n.svelte.ts';
import type {Photo} from './model.ts';

export const importing = $state({active: false, done: 0, total: 0, cancel: false});
/** Bumped after originals are linked so badges refresh. */
export const links = $state({tick: 0});

export async function importFiles(files: File[]): Promise<Photo[]> {
 const p = store.project;
 if (!p || !files.length || importing.active) return [];
 Object.assign(importing, {active: true, done: 0, total: files.length, cancel: false});
 try {
  const added = await importPhotos(p, files, s => {importing.done = s.done;}, importing);
  for (const ph of added) {
   const thumb = await getBlob(blobKey(p.id, 'thumb', ph.id));
   if (thumb) addThumb(ph.id, thumb);
  }
  store.edit(() => {p.photos.push(...added);});
  const skipped = files.length - added.length;
  store.notify(t(`已匯入 ${added.length} 張照片`, `Imported ${added.length} photos`) + (skipped ? t(`，略過 ${skipped} 個檔案（重複或不支援）`, `, skipped ${skipped} (duplicates or unsupported)`) : ''));
  return added;
 } finally {importing.active = false; links.tick++;}
}

export function relinkFiles(files: File[]) {
 const p = store.project;
 if (!p || !files.length) return;
 const r = relink(p, files);
 if (r.paths.size) store.quiet(() => {for (const ph of p.photos) {const path = r.paths.get(ph.id); if (path) ph.path = path;}});
 links.tick++;
 store.notify(t(`已連結 ${r.matched} 張原檔`, `Linked ${r.matched} originals`) + (r.missing.length ? t(`，仍有 ${r.missing.length} 張找不到`, `; ${r.missing.length} still missing`) : ''));
}
export async function keepOriginals() {
 const p = store.project;
 if (!p) return;
 const n = await storeAllOriginals(p);
 store.edit(() => {p.storeOriginals = true;});
 links.tick++;
 store.notify(t(`已將 ${n} 張原檔存入此裝置`, `Stored ${n} originals on this device`));
}
export function missingOriginals(): number {
 void links.tick;
 return store.project?.photos.filter(p => !hasOriginal(p)).length ?? 0;
}
