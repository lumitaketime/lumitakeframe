import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JpegEncoder, tagJpeg} from '../src/album/export/jpeg.ts';
import {srgbProfile} from '../src/album/export/icc.ts';
import {ZipWriter, crc32, readStoredZip} from '../src/album/export/zip.ts';
import {PdfWriter} from '../src/album/export/pdf.ts';
import {readPackage, writePackage} from '../src/album/package.ts';
import {project} from '../src/album/model.ts';

function concat(parts: Uint8Array[]): Uint8Array {
 const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
 let o = 0; for (const p of parts) {out.set(p, o); o += p.length;}
 return out;
}
function segments(jpeg: Uint8Array): {marker: number; at: number}[] {
 const out: {marker: number; at: number}[] = [];
 let p = 2;
 while (p < jpeg.length && jpeg[p] === 0xFF) {
  const m = jpeg[p + 1]; out.push({marker: m, at: p});
  if (m === 0xDA) break;
  p += 2 + ((jpeg[p + 2] << 8) | jpeg[p + 3]);
 }
 return out;
}
const markers = (jpeg: Uint8Array) => segments(jpeg).map(s => s.marker);
function gradient(w: number, h: number) {
 const px = new Uint8ClampedArray(w * h * 4);
 for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {const i = (y * w + x) * 4; px[i] = x * 255 / w; px[i + 1] = y * 255 / h; px[i + 2] = 128; px[i + 3] = 255;}
 return px;
}

test('strip JPEG encoder writes a complete baseline file with print density and ICC', () => {
 const w = 37, h = 21, px = gradient(w, h);
 const enc = new JpegEncoder(w, h, {quality: 90, dpi: 300, icc: srgbProfile()});
 enc.write(px.subarray(0, w * 4 * 5), 5);
 enc.write(px.subarray(w * 4 * 5), h - 5);
 assert.equal(enc.remaining, 0);
 const jpeg = concat(enc.finish());
 assert.deepEqual([jpeg[0], jpeg[1]], [0xFF, 0xD8]);
 assert.deepEqual([jpeg[jpeg.length - 2], jpeg[jpeg.length - 1]], [0xFF, 0xD9]);
 assert.deepEqual(markers(jpeg), [0xE0, 0xE2, 0xDB, 0xC0, 0xC4, 0xDA]);
 assert.equal((jpeg[14] << 8) | jpeg[15], 300);
 const sof = segments(jpeg).find(s => s.marker === 0xC0)!.at;
 assert.equal((jpeg[sof + 5] << 8) | jpeg[sof + 6], h);
 assert.equal((jpeg[sof + 7] << 8) | jpeg[sof + 8], w);
 assert.throws(() => new JpegEncoder(0, 10));
 const unfinished = new JpegEncoder(8, 8);
 assert.throws(() => unfinished.finish());
});

test('tagging a browser JPEG replaces density and adds the profile', () => {
 const enc = new JpegEncoder(8, 8, {dpi: 72});
 enc.write(gradient(8, 8), 8);
 const plain = concat(enc.finish());
 const tagged = tagJpeg(plain, 300, srgbProfile());
 assert.deepEqual(markers(tagged), [0xE0, 0xE2, 0xDB, 0xC0, 0xC4, 0xDA]);
 assert.equal((tagged[14] << 8) | tagged[15], 300);
 assert.equal(tagged.length - plain.length, srgbProfile().length + 18);
});

test('sRGB profile header is consistent', () => {
 const icc = srgbProfile();
 const v = new DataView(icc.buffer, icc.byteOffset);
 assert.equal(v.getUint32(0), icc.length);
 assert.equal(new TextDecoder().decode(icc.subarray(36, 40)), 'acsp');
 const count = v.getUint32(128);
 assert.equal(count, 9);
 for (let i = 0; i < count; i++) {
  const off = v.getUint32(132 + i * 12 + 4), size = v.getUint32(132 + i * 12 + 8);
  assert.ok(off % 4 === 0 && off + size <= icc.length);
 }
});

test('zip stores files with correct checksums', async () => {
 assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
 const zip = new ZipWriter();
 zip.add('相簿/第 1 頁.txt', new TextEncoder().encode('hello'));
 zip.add('b.bin', new Uint8Array([1, 2, 3]));
 const blob = zip.finish();
 const files = await readStoredZip(blob);
 assert.deepEqual(files.map(f => f.name), ['相簿/第 1 頁.txt', 'b.bin']);
 assert.equal(new TextDecoder().decode(files[0].data), 'hello');
});

test('pdf has one page per image and a valid cross-reference table', async () => {
 const enc = new JpegEncoder(8, 8);
 enc.write(gradient(8, 8), 8);
 const jpeg = concat(enc.finish());
 const pdf = new PdfWriter('婚禮相簿');
 pdf.addPage({jpeg, width: 8, height: 8, mmW: 606, mmH: 306});
 pdf.addPage({jpeg, width: 8, height: 8, mmW: 303, mmH: 306});
 const text = Buffer.from(await pdf.finish().arrayBuffer()).toString('latin1');
 assert.match(text, /\/Count 2/);
 assert.match(text, /\/MediaBox \[0 0 1717\.795 867\.402\]/);
 const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
 assert.equal(text.slice(xref, xref + 4), 'xref');
 const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map(m => Number(m[1]));
 for (const [i, off] of offsets.entries()) assert.equal(text.slice(off, off + String(i + 1).length + 6), `${i + 1} 0 obj`);
});

test('project package round trips manifest and blobs', async () => {
 const p = project('測試');
 const file = writePackage(p, [{key: 'thumb:a', blob: new Blob(['abc'], {type: 'image/jpeg'})}, {key: 'proxy:a', blob: new Blob(['defg'])}]);
 const {manifest, blob} = await readPackage(file);
 assert.equal(manifest.project.name, '測試');
 assert.equal(await blob(manifest.entries[1]).text(), 'defg');
 assert.equal(blob(manifest.entries[0]).type, 'image/jpeg');
 await assert.rejects(readPackage(new Blob(['nope'])));
});
