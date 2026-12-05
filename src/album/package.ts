// Project package (.lumialbum): a JSON manifest followed by raw blobs, so projects with
// many photos can move between devices without loading everything into memory.
import type {Project} from './model.ts';

const MAGIC = 'LUMIALBUM1';
export interface PackageEntry { key: string; offset: number; size: number; type: string }
export interface PackageManifest { app: 'lumitake-album'; created: number; project: Project; entries: PackageEntry[] }

export function writePackage(project: Project, blobs: {key: string; blob: Blob}[]): Blob {
 let offset = 0;
 const entries = blobs.map(({key, blob}) => {const e = {key, offset, size: blob.size, type: blob.type}; offset += blob.size; return e;});
 const manifest: PackageManifest = {app: 'lumitake-album', created: Date.now(), project, entries};
 const json = new TextEncoder().encode(JSON.stringify(manifest));
 const head = new TextEncoder().encode(MAGIC + String(json.length).padStart(16, '0'));
 return new Blob([head as BlobPart, json as BlobPart, ...blobs.map(b => b.blob)], {type: 'application/octet-stream'});
}

export async function readPackage(file: Blob): Promise<{manifest: PackageManifest; blob: (e: PackageEntry) => Blob}> {
 const head = new TextDecoder().decode(await file.slice(0, 26).arrayBuffer());
 if (!head.startsWith(MAGIC)) throw new Error('package');
 const length = Number(head.slice(10));
 if (!Number.isSafeInteger(length) || length <= 0 || 26 + length > file.size) throw new Error('package');
 const manifest = JSON.parse(new TextDecoder().decode(await file.slice(26, 26 + length).arrayBuffer())) as PackageManifest;
 if (manifest.app !== 'lumitake-album' || !manifest.project || !Array.isArray(manifest.entries)) throw new Error('package');
 const base = 26 + length;
 return {manifest, blob: e => file.slice(base + e.offset, base + e.offset + e.size, e.type)};
}
