// Uncompressed ZIP writer. Exported JPEG and PDF files are already compressed, so storing
// them keeps memory and time low. Archives are split before the 4 GB ZIP limit.

const TABLE = (() => {
 const t = new Uint32Array(256);
 for (let n = 0; n < 256; n++) {let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0;}
 return t;
})();
export function crc32(data: Uint8Array, crc = 0): number {
 let c = ~crc >>> 0;
 for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
 return ~c >>> 0;
}

/** CRC-32 of a Blob, read in slices so large files never sit in memory whole. */
export async function crc32Blob(blob: Blob, slice = 8 << 20): Promise<number> {
 let c = 0;
 for (let at = 0; at < blob.size; at += slice) c = crc32(new Uint8Array(await blob.slice(at, at + slice).arrayBuffer()), c);
 return c;
}

interface Entry { name: Uint8Array; crc: number; size: number; offset: number; time: number; date: number }
const LIMIT = 0xFFFFFFFF - (1 << 26);

export class ZipWriter {
 private parts: BlobPart[] = [];
 private entries: Entry[] = [];
 private offset = 0;
 /** True when adding size more bytes would pass the archive limit. */
 full(size: number) { return this.offset + size + 1024 > LIMIT; }
 get count() { return this.entries.length; }
 add(path: string, data: Uint8Array, when = new Date()) { this.addPart(path, data as BlobPart, data.length, crc32(data), when); }
 /** Adds a file whose checksum is already known; a Blob part stays on disk until the archive is saved. */
 addPart(path: string, part: BlobPart, size: number, crc: number, when = new Date()) {
  const name = new TextEncoder().encode(path);
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const head = new DataView(new ArrayBuffer(30));
  head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, 0, true);
  head.setUint16(10, time, true); head.setUint16(12, date, true); head.setUint32(14, crc, true);
  head.setUint32(18, size, true); head.setUint32(22, size, true); head.setUint16(26, name.length, true); head.setUint16(28, 0, true);
  this.entries.push({name, crc, size, offset: this.offset, time, date});
  this.parts.push(head.buffer, name as BlobPart, part);
  this.offset += 30 + name.length + size;
 }
 finish(): Blob {
  const start = this.offset;
  let size = 0;
  for (const e of this.entries) {
   const c = new DataView(new ArrayBuffer(46));
   c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
   c.setUint16(12, e.time, true); c.setUint16(14, e.date, true); c.setUint32(16, e.crc, true); c.setUint32(20, e.size, true); c.setUint32(24, e.size, true);
   c.setUint16(28, e.name.length, true); c.setUint32(42, e.offset, true);
   this.parts.push(c.buffer, e.name as BlobPart);
   size += 46 + e.name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, this.entries.length, true); end.setUint16(10, this.entries.length, true);
  end.setUint32(12, size, true); end.setUint32(16, start, true);
  this.parts.push(end.buffer);
  return new Blob(this.parts, {type: 'application/zip'});
 }
}

/** Reads entry names and data of a stored (uncompressed) ZIP made by ZipWriter. */
export async function readStoredZip(blob: Blob): Promise<{name: string; data: Uint8Array}[]> {
 const bytes = new Uint8Array(await blob.arrayBuffer()), view = new DataView(bytes.buffer);
 let p = bytes.length - 22;
 while (p >= 0 && view.getUint32(p, true) !== 0x06054b50) p--;
 if (p < 0) throw new Error('zip');
 const count = view.getUint16(p + 10, true);
 let c = view.getUint32(p + 16, true);
 const out: {name: string; data: Uint8Array}[] = [];
 for (let i = 0; i < count; i++) {
  const nameLen = view.getUint16(c + 28, true), extra = view.getUint16(c + 30, true), comment = view.getUint16(c + 32, true);
  const size = view.getUint32(c + 20, true), local = view.getUint32(c + 42, true);
  const name = new TextDecoder().decode(bytes.subarray(c + 46, c + 46 + nameLen));
  const lNameLen = view.getUint16(local + 26, true), lExtra = view.getUint16(local + 28, true);
  out.push({name, data: bytes.subarray(local + 30 + lNameLen + lExtra, local + 30 + lNameLen + lExtra + size)});
  c += 46 + nameLen + extra + comment;
 }
 return out;
}
