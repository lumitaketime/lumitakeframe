// Imported backgrounds, transparent elements, room photos, music and fonts.
import type {Asset, AssetKind} from './model.ts';
import {uid} from './model.ts';
import {blobKey, getBlob, putBlob} from './db.ts';
import {addAsset} from './cache.svelte.ts';
import {store} from './store.svelte.ts';
import {decodePhoto} from '../photo.ts';
import {fontFamilyFromName, registerFont} from './fonts.ts';
import {analyseAudio} from './beats.ts';

export const ACCEPT: Record<AssetKind, string> = {
 background: 'image/jpeg,image/png,image/webp', decor: 'image/png,image/webp,image/svg+xml', room: 'image/jpeg,image/png,image/webp,image/heic,.heic',
 audio: 'audio/*,.mp3,.m4a,.aac,.wav', font: '.ttf,.otf,.woff,.woff2,font/*', template: 'image/jpeg,image/png',
};

export async function importAsset(kind: AssetKind, file: File): Promise<Asset | undefined> {
 const p = store.project;
 if (!p) return undefined;
 const asset: Asset = {id: uid(), kind, name: file.name, type: file.type};
 let blob: Blob = file;
 if (kind === 'font') {
  const family = fontFamilyFromName(file.name);
  if (!await registerFont(family, await file.arrayBuffer())) return undefined;
  asset.family = family;
 } else if (kind === 'audio') {
  const info = await analyseAudio(file).catch(() => undefined);
  if (!info) return undefined;
  Object.assign(asset, {duration: info.duration, beats: info.beats, bpm: info.bpm});
 } else {
  const img = await decodePhoto(file).catch(() => undefined);
  if (!img) return undefined;
  asset.width = img.width; asset.height = img.height;
  if (kind === 'room' && file.type !== 'image/jpeg') {
   // Store room photos as JPEG so every browser can show them later.
   const c = document.createElement('canvas');
   const s = Math.min(1, 4000 / Math.max(img.width, img.height));
   c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
   c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
   blob = await new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('room')), 'image/jpeg', .9));
   asset.width = c.width; asset.height = c.height; asset.type = 'image/jpeg';
   c.width = c.height = 0;
  }
  if (kind === 'room') asset.scale = asset.width! / 400;
 }
 await putBlob(blobKey(p.id, 'asset', asset.id), blob);
 addAsset(asset.id, blob);
 p.assets.push(asset);
 return asset;
}

/** Registers a project's imported fonts with the document when it opens. */
export async function loadProjectFonts() {
 const p = store.project;
 if (!p) return;
 for (const a of p.assets.filter(x => x.kind === 'font' && x.family)) {
  const blob = await getBlob(blobKey(p.id, 'asset', a.id));
  if (blob) await registerFont(a.family!, await blob.arrayBuffer());
 }
}
export function pickFiles(accept: string, multiple = true, folder = false): Promise<File[]> {
 return new Promise(resolve => {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = accept; input.multiple = multiple;
  if (folder) (input as HTMLInputElement & {webkitdirectory: boolean}).webkitdirectory = true;
  input.onchange = () => resolve([...(input.files ?? [])]);
  input.oncancel = () => resolve([]);
  input.click();
 });
}
