// Files the user drops or picks: which are photos, what dropped folders hold, and the name of
// the folder they came from. Small on purpose: the home screen uses it before the editor loads.

const SUPPORTED = /\.(jpe?g|png|webp|hei[cf]|avif)$/i;
/** A photo the importer reads. Hidden files (".DS_Store", "._IMG_0001.JPG" from external drives) are not. */
export const isPhotoFile = (f: File) => !f.name.startsWith('.') && (/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(f.type) || SUPPORTED.test(f.name));

/** The folder that picked files came from ("2026-10-10 Wedding/IMG_0001.JPG"), or ''. */
export const folderOf = (files: File[]) => files.find(f => f.webkitRelativePath)?.webkitRelativePath.split('/')[0] ?? '';

export interface Drop {
 /** The first dropped folder's name, or ''. */
 folder: string;
 /** Dropped files with the contents of dropped folders, read after the event. */
 files: Promise<File[]>;
 /** Whether the drop holds files at all (and not text or a link). */
 any: boolean;
}

/** Reads a drop. Folders can only be opened while the drop event runs, so call this in the handler. */
export function readDrop(dt: DataTransfer | null): Drop {
 if (!dt) return {folder: '', files: Promise.resolve([]), any: false};
 const plain = [...dt.files];
 const entries = [...dt.items].filter(i => i.kind === 'file').map(i => i.webkitGetAsEntry?.() ?? null);
 const dirs = entries.filter((e): e is FileSystemDirectoryEntry => !!e?.isDirectory);
 const names = new Set(dirs.map(d => d.name));
 // A dropped folder also appears among the files, as an empty file with the folder's name.
 const loose = plain.filter(f => !(names.has(f.name) && !f.type));
 const files = dirs.length ? Promise.all(dirs.map(walk)).then(found => [...loose, ...found.flat()]) : Promise.resolve(loose);
 return {folder: dirs[0]?.name ?? '', files, any: plain.length > 0};
}

/** Every file in a folder and its subfolders, skipping hidden ones. */
async function walk(dir: FileSystemDirectoryEntry): Promise<File[]> {
 const reader = dir.createReader();
 const out: File[] = [];
 for (;;) {
  const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
  if (!batch.length) return out;
  for (const e of batch) {
   if (e.name.startsWith('.')) continue;
   if (e.isDirectory) out.push(...await walk(e as FileSystemDirectoryEntry));
   else out.push(await new Promise<File>((resolve, reject) => (e as FileSystemFileEntry).file(resolve, reject)));
  }
 }
}

/** Whether a drag carries files, so a drop zone shows only for them. */
export const draggingFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
