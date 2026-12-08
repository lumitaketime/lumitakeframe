import {test} from 'node:test';
import assert from 'node:assert/strict';
import {folderOf, isPhotoFile, readDrop} from '../src/album/dropped.ts';

const file = (name: string, type = '', relative = '') => {
 const f = new File(['x'], name, {type});
 if (relative) Object.defineProperty(f, 'webkitRelativePath', {value: relative});
 return f;
};
/** Stand-ins for the browser's file-system entries; folders hand out their contents in batches. */
const fileEntry = (f: File) => ({name: f.name, isFile: true, isDirectory: false, file: (ok: (f: File) => void) => ok(f)});
type Entry = ReturnType<typeof fileEntry> | ReturnType<typeof dirEntry>;
function dirEntry(name: string, children: Entry[], batch = 2) {
 return {name, isFile: false, isDirectory: true, createReader: () => {
  let i = 0;
  return {readEntries: (ok: (b: Entry[]) => void) => {const b = children.slice(i, i + batch); i += batch; ok(b);}};
 }};
}
const transfer = (files: File[], entries: (Entry | null)[]) =>
 ({files, items: entries.map(e => ({kind: 'file', webkitGetAsEntry: () => e}))}) as unknown as DataTransfer;

test('photos are told by type or name; hidden files are not photos', () => {
 assert.equal(isPhotoFile(file('IMG_0001.JPG')), true);
 assert.equal(isPhotoFile(file('IMG_0002.HEIC')), true);
 assert.equal(isPhotoFile(file('scan', 'image/png')), true);
 assert.equal(isPhotoFile(file('notes.txt', 'text/plain')), false);
 assert.equal(isPhotoFile(file('._IMG_0001.JPG', 'image/jpeg')), false);
 assert.equal(isPhotoFile(file('.DS_Store')), false);
});

test('picked files name the folder they came from', () => {
 assert.equal(folderOf([file('a.jpg', '', 'Beach 2026/a.jpg'), file('b.jpg', '', 'Beach 2026/raw/b.jpg')]), 'Beach 2026');
 assert.equal(folderOf([file('a.jpg')]), '');
});

test('a dropped folder is read through, subfolders included, beside loose files', async () => {
 const a = file('A.jpg', 'image/jpeg'), b = file('B.jpg', 'image/jpeg'), c = file('C.heic'), d = file('D.jpg', 'image/jpeg'), loose = file('E.jpg', 'image/jpeg');
 const shoot = dirEntry('Beach 2026', [fileEntry(a), fileEntry(file('.DS_Store')), fileEntry(b), dirEntry('raw', [fileEntry(c)]), dirEntry('.thumbs', [fileEntry(d)])]);
 // The folder also appears among the files, as an empty file without a type.
 const drop = readDrop(transfer([file('Beach 2026'), loose], [shoot, fileEntry(loose)]));
 assert.equal(drop.folder, 'Beach 2026');
 assert.equal(drop.any, true);
 assert.deepEqual((await drop.files).map(f => f.name).sort(), ['A.jpg', 'B.jpg', 'C.heic', 'E.jpg']);
});

test('loose files alone, and drops without files', async () => {
 const a = file('A.jpg', 'image/jpeg');
 const drop = readDrop(transfer([a], [fileEntry(a)]));
 assert.equal(drop.folder, '');
 assert.deepEqual((await drop.files).map(f => f.name), ['A.jpg']);
 assert.equal(readDrop(transfer([], [])).any, false);
 assert.equal(readDrop(null).any, false);
});
