// Writes the photos of an album, card or slideshow in their album order under new numbered
// names, as the original files or converted to JPEG, into a ZIP or straight into a folder.
import type {Photo, Project} from '../model.ts';
import {blobKey, getBlob} from '../db.ts';
import {closeImage, decodeOriginal, originalBlob, scaleTo} from '../images.ts';
import {canvasBlob} from '../../photo.ts';
import {ZipWriter, crc32Blob} from './zip.ts';
import {download} from './exporter.ts';

export interface RenumberOptions {
 /** original: copy each file unchanged (keeps EXIF and quality). jpeg: decode and re-encode. */
 format: 'original' | 'jpeg';
 quality: number;
 /** Long edge for JPEG output; 0 keeps the full size. */
 edge: number;
}
export interface RenumberEntry { photo: Photo; name: string }
export interface Sink { add(name: string, blob: Blob): Promise<void>; finish(): Promise<void> }

/** The file for one photo: its original, or a JPEG made from it, else the screen preview. */
async function fileFor(project: Project, photo: Photo, o: RenumberOptions): Promise<{blob: Blob; fallback: boolean}> {
 if (o.format === 'original') {
  const b = await originalBlob(project, photo);
  if (b) return {blob: b, fallback: false};
  const proxy = await getBlob(blobKey(project.id, 'proxy', photo.id));
  if (!proxy) throw new Error(photo.name);
  return {blob: proxy, fallback: true};
 }
 const {image, original} = await decodeOriginal(project, photo);
 try {
  const k = o.edge ? Math.min(1, o.edge / Math.max(image.width, image.height)) : 1;
  const c = scaleTo(image, Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k)));
  const blob = await canvasBlob(c, 'image/jpeg', o.quality);
  c.width = c.height = 0;
  return {blob, fallback: !original};
 } finally {closeImage(image);}
}

/** ZIP archives downloaded as they fill; split before the 4 GB limit. Files are stored, not recompressed. */
export function zipSink(base: string): Sink {
 let zip = new ZipWriter(), part = 0;
 const save = () => {part++; download(zip.finish(), `${base}${part > 1 ? `_${part}` : ''}.zip`); zip = new ZipWriter();};
 return {
  async add(name, blob) {
   if (zip.count && zip.full(blob.size)) save();
   zip.addPart(name, blob, blob.size, await crc32Blob(blob), blob instanceof File ? new Date(blob.lastModified) : new Date());
  },
  async finish() { if (zip.count) save(); },
 };
}

type Writable = {write(d: BlobPart): Promise<void>; close(): Promise<void>};
type Dir = {getFileHandle(name: string, o: {create: boolean}): Promise<{createWritable(): Promise<Writable>}>};
/** Asks for a folder and writes each file into it as soon as it is ready (Chrome, Edge and the Mac app). */
export async function folderSink(): Promise<Sink | undefined> {
 const pick = (window as unknown as {showDirectoryPicker?: (o: object) => Promise<Dir>}).showDirectoryPicker;
 if (!pick) return undefined;
 let dir: Dir;
 try {dir = await pick({mode: 'readwrite', id: 'lumitake-renumber'});} catch {return undefined;}
 return {
  async add(name, blob) {
   const w = await (await dir.getFileHandle(name, {create: true})).createWritable();
   await w.write(blob); await w.close();
  },
  async finish() { /* Every file is already written. */ },
 };
}

/** Writes every entry to the sink in order; returns the names that used preview images. */
export async function runRenumber(project: Project, entries: RenumberEntry[], o: RenumberOptions, sink: Sink, extra: {name: string; blob: Blob}[],
 progress: (done: number, name: string) => void, cancel: {cancel: boolean}): Promise<{count: number; fallbacks: string[]; failed: string[]}> {
 const fallbacks: string[] = [], failed: string[] = [];
 let count = 0;
 for (const [i, e] of entries.entries()) {
  if (cancel.cancel) break;
  progress(i, e.name);
  try {
   const f = await fileFor(project, e.photo, o);
   // A preview stands in for a missing original; it is always a JPEG.
   const name = f.fallback && o.format === 'original' ? e.name.replace(/\.[^.]+$/, '') + '.jpg' : e.name;
   await sink.add(name, f.blob);
   if (f.fallback) fallbacks.push(e.photo.name);
   count++;
  } catch {failed.push(e.photo.name);}
 }
 if (!cancel.cancel) for (const x of extra) await sink.add(x.name, x.blob);
 await sink.finish();
 progress(entries.length, '');
 return {count, fallbacks, failed};
}
