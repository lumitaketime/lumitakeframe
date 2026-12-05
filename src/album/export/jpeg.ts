// Baseline JPEG encoder that takes the image in horizontal strips, so a spread larger
// than the browser's canvas limit can be encoded. 4:4:4 sampling keeps print detail.
// Also writes the print resolution into JFIF and can embed an ICC profile.

const ZIGZAG = [
 0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53,
 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63];
const LUMA_Q = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHROMA_Q = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
 ...Array(32).fill(99)];
const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUMA_VALUES = [
 0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa];
const AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHROMA_VALUES = [
 0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa];
const AAN = [1, 1.387039845, 1.306562965, 1.175875602, 1, .785694958, .5411961, .275899379];

type Table = {code: Uint32Array; len: Uint8Array};
function huffman(bits: number[], values: number[]): Table {
 const code = new Uint32Array(256), len = new Uint8Array(256);
 let c = 0, k = 0;
 for (let l = 1; l <= 16; l++) {
  for (let j = 0; j < bits[l - 1]; j++) {code[values[k]] = c; len[values[k]] = l; c++; k++;}
  c <<= 1;
 }
 return {code, len};
}
function scaledTable(base: number[], quality: number): Uint8Array {
 const q = Math.max(1, Math.min(100, Math.round(quality)));
 const sf = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
 const out = new Uint8Array(64);
 for (let i = 0; i < 64; i++) out[ZIGZAG[i]] = Math.max(1, Math.min(255, Math.floor((base[i] * sf + 50) / 100)));
 return out;
}
function divisors(zz: Uint8Array): Float64Array {
 const out = new Float64Array(64);
 let k = 0;
 for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) out[k] = 1 / (zz[ZIGZAG[k++]] * AAN[r] * AAN[c] * 8);
 return out;
}

class Sink {
 parts: Uint8Array[] = [];
 buf = new Uint8Array(1 << 20);
 pos = 0;
 byte(v: number) {if (this.pos === this.buf.length) this.flush(); this.buf[this.pos++] = v;}
 word(v: number) {this.byte(v >> 8 & 255); this.byte(v & 255);}
 bytes(a: ArrayLike<number>) {for (let i = 0; i < a.length; i++) this.byte(a[i]);}
 flush() {if (this.pos) {this.parts.push(this.buf.slice(0, this.pos)); this.pos = 0;}}
}

export interface JpegOptions { quality?: number; dpi?: number; icc?: Uint8Array }
/** Streaming encoder. Feed RGBA rows top to bottom with write(), then call finish(). */
export class JpegEncoder {
 readonly width: number; readonly height: number;
 private out = new Sink();
 private qY: Uint8Array; private qC: Uint8Array; private fY: Float64Array; private fC: Float64Array;
 private dcY = huffman(DC_LUMA_BITS, DC_VALUES); private acY = huffman(AC_LUMA_BITS, AC_LUMA_VALUES);
 private dcC = huffman(DC_CHROMA_BITS, DC_VALUES); private acC = huffman(AC_CHROMA_BITS, AC_CHROMA_VALUES);
 private bitBuf = 0; private bitCount = 0;
 private prev = [0, 0, 0];
 /** Rows waiting until a full band of 8 is available. */
 private band: Uint8ClampedArray; private bandRows = 0; private rowsDone = 0;
 private du = new Float64Array(64); private q = new Int32Array(64);
 private Y = new Float64Array(64); private U = new Float64Array(64); private V = new Float64Array(64);

 constructor(width: number, height: number, o: JpegOptions = {}) {
  if (!(width > 0 && height > 0 && width < 65536 && height < 65536)) throw new Error('jpeg size');
  this.width = width; this.height = height;
  this.qY = scaledTable(LUMA_Q, o.quality ?? 92); this.qC = scaledTable(CHROMA_Q, o.quality ?? 92);
  this.fY = divisors(this.qY); this.fC = divisors(this.qC);
  this.band = new Uint8ClampedArray(width * 4 * 8);
  this.header(o.dpi ?? 300, o.icc);
 }
 private header(dpi: number, icc?: Uint8Array) {
  const o = this.out;
  o.word(0xFFD8);
  o.word(0xFFE0); o.word(16); o.bytes([0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 1]); o.word(dpi); o.word(dpi); o.byte(0); o.byte(0);
  if (icc) {
   const chunk = 65519, count = Math.ceil(icc.length / chunk);
   for (let i = 0; i < count; i++) {
    const part = icc.subarray(i * chunk, (i + 1) * chunk);
    o.word(0xFFE2); o.word(part.length + 16);
    o.bytes([0x49, 0x43, 0x43, 0x5F, 0x50, 0x52, 0x4F, 0x46, 0x49, 0x4C, 0x45, 0]); o.byte(i + 1); o.byte(count); o.bytes(part);
   }
  }
  o.word(0xFFDB); o.word(132); o.byte(0); o.bytes(this.qY); o.byte(1); o.bytes(this.qC);
  o.word(0xFFC0); o.word(17); o.byte(8); o.word(this.height); o.word(this.width); o.byte(3);
  for (const [id, q] of [[1, 0], [2, 1], [3, 1]]) {o.byte(id); o.byte(0x11); o.byte(q);}
  o.word(0xFFC4);
  o.word(2 + 4 * 17 + DC_VALUES.length * 2 + AC_LUMA_VALUES.length + AC_CHROMA_VALUES.length);
  for (const [cls, bits, values] of [[0x00, DC_LUMA_BITS, DC_VALUES], [0x10, AC_LUMA_BITS, AC_LUMA_VALUES], [0x01, DC_CHROMA_BITS, DC_VALUES], [0x11, AC_CHROMA_BITS, AC_CHROMA_VALUES]] as const) {
   o.byte(cls); o.bytes(bits); o.bytes(values);
  }
  o.word(0xFFDA); o.word(12); o.byte(3);
  o.byte(1); o.byte(0x00); o.byte(2); o.byte(0x11); o.byte(3); o.byte(0x11);
  o.byte(0); o.byte(63); o.byte(0);
 }
 private bits(code: number, len: number) {
  this.bitBuf = (this.bitBuf << len) | code; this.bitCount += len;
  while (this.bitCount >= 8) {
   const b = (this.bitBuf >> (this.bitCount - 8)) & 255;
   this.out.byte(b); if (b === 255) this.out.byte(0);
   this.bitCount -= 8;
  }
  this.bitBuf &= (1 << this.bitCount) - 1;
 }
 private value(v: number) {
  const a = v < 0 ? -v : v;
  let n = 0;
  while (a >> n) n++;
  return {n, bits: v < 0 ? (v - 1) & ((1 << n) - 1) : v};
 }
 private block(data: Float64Array, f: Float64Array, c: number, dc: Table, ac: Table) {
  const d = this.du;
  d.set(data);
  for (let o = 0; o < 64; o += 8) this.dct(d, o, 1);
  for (let o = 0; o < 8; o++) this.dct(d, o, 8);
  const q = this.q;
  for (let i = 0; i < 64; i++) {const v = d[i] * f[i]; q[ZIGZAG[i]] = v > 0 ? (v + .5) | 0 : (v - .5) | 0;}
  const diff = q[0] - this.prev[c];
  this.prev[c] = q[0];
  const dv = this.value(diff);
  this.bits(dc.code[dv.n], dc.len[dv.n]);
  if (dv.n) this.bits(dv.bits, dv.n);
  let end = 63;
  while (end > 0 && q[end] === 0) end--;
  let run = 0;
  for (let i = 1; i <= end; i++) {
   if (q[i] === 0) {run++; continue;}
   while (run > 15) {this.bits(ac.code[0xF0], ac.len[0xF0]); run -= 16;}
   const v = this.value(q[i]), sym = (run << 4) | v.n;
   this.bits(ac.code[sym], ac.len[sym]); this.bits(v.bits, v.n);
   run = 0;
  }
  if (end < 63) this.bits(ac.code[0], ac.len[0]);
 }
 private dct(d: Float64Array, o: number, s: number) {
  const d0 = d[o], d1 = d[o + s], d2 = d[o + 2 * s], d3 = d[o + 3 * s], d4 = d[o + 4 * s], d5 = d[o + 5 * s], d6 = d[o + 6 * s], d7 = d[o + 7 * s];
  const t0 = d0 + d7, t7 = d0 - d7, t1 = d1 + d6, t6 = d1 - d6, t2 = d2 + d5, t5 = d2 - d5, t3 = d3 + d4, t4 = d3 - d4;
  let t10 = t0 + t3; const t13 = t0 - t3; let t11 = t1 + t2; let t12 = t1 - t2;
  d[o] = t10 + t11; d[o + 4 * s] = t10 - t11;
  const z1 = (t12 + t13) * .707106781;
  d[o + 2 * s] = t13 + z1; d[o + 6 * s] = t13 - z1;
  t10 = t4 + t5; t11 = t5 + t6; t12 = t6 + t7;
  const z5 = (t10 - t12) * .382683433, z2 = .5411961 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * .707106781;
  const z11 = t7 + z3, z13 = t7 - z3;
  d[o + 5 * s] = z13 + z2; d[o + 3 * s] = z13 - z2; d[o + s] = z11 + z4; d[o + 7 * s] = z11 - z4;
 }
 private encodeBand(rows: number) {
  const w = this.width, b = this.band, Y = this.Y, U = this.U, V = this.V;
  for (let x0 = 0; x0 < w; x0 += 8) {
   for (let r = 0; r < 8; r++) {
    const row = Math.min(r, rows - 1) * w * 4;
    for (let c = 0; c < 8; c++) {
     const p = row + Math.min(x0 + c, w - 1) * 4, i = r * 8 + c;
     const R = b[p], G = b[p + 1], B = b[p + 2];
     Y[i] = .299 * R + .587 * G + .114 * B - 128;
     U[i] = -.168736 * R - .331264 * G + .5 * B;
     V[i] = .5 * R - .418688 * G - .081312 * B;
    }
   }
   this.block(Y, this.fY, 0, this.dcY, this.acY);
   this.block(U, this.fC, 1, this.dcC, this.acC);
   this.block(V, this.fC, 2, this.dcC, this.acC);
  }
 }
 /** Adds rows of RGBA pixels (alpha is ignored; flatten onto a background first). */
 write(rgba: Uint8ClampedArray | Uint8Array, rows: number) {
  const stride = this.width * 4;
  for (let r = 0; r < rows && this.rowsDone < this.height; r++) {
   this.band.set(rgba.subarray(r * stride, (r + 1) * stride), this.bandRows * stride);
   this.bandRows++; this.rowsDone++;
   if (this.bandRows === 8) {this.encodeBand(8); this.bandRows = 0;}
  }
 }
 get remaining() { return this.height - this.rowsDone; }
 finish(): Uint8Array[] {
  if (this.rowsDone < this.height) throw new Error('jpeg rows');
  if (this.bandRows) {this.encodeBand(this.bandRows); this.bandRows = 0;}
  if (this.bitCount) this.bits((1 << (8 - this.bitCount)) - 1, 8 - this.bitCount);
  this.out.word(0xFFD9);
  this.out.flush();
  return this.out.parts;
 }
}

/**
 * Sets JFIF density and inserts an ICC profile into a JPEG made elsewhere (for example by
 * canvas.toBlob), keeping the compressed image data untouched.
 */
export function tagJpeg(src: Uint8Array, dpi: number, icc?: Uint8Array): Uint8Array {
 if (src[0] !== 0xFF || src[1] !== 0xD8) return src;
 const head: number[] = [0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0, 0];
 if (icc) {
  const chunk = 65519, count = Math.ceil(icc.length / chunk);
  for (let i = 0; i < count; i++) {
   const part = icc.subarray(i * chunk, (i + 1) * chunk), len = part.length + 16;
   head.push(0xFF, 0xE2, len >> 8, len & 255, 0x49, 0x43, 0x43, 0x5F, 0x50, 0x52, 0x4F, 0x46, 0x49, 0x4C, 0x45, 0, i + 1, count, ...part);
  }
 }
 // Skip the source's own APP0/APP2 segments; keep everything else.
 let p = 2;
 const kept: Uint8Array[] = [];
 while (p + 4 <= src.length && src[p] === 0xFF) {
  const marker = src[p + 1];
  if (marker === 0xDA) break;
  const len = (src[p + 2] << 8) | src[p + 3];
  if (marker !== 0xE0 && marker !== 0xE2) kept.push(src.subarray(p, p + 2 + len));
  p += 2 + len;
 }
 const rest = src.subarray(p);
 const total = head.length + kept.reduce((s, k) => s + k.length, 0) + rest.length;
 const out = new Uint8Array(total);
 out.set(head, 0);
 let o = head.length;
 for (const k of kept) {out.set(k, o); o += k.length;}
 out.set(rest, o);
 return out;
}
