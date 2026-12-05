// Builds a small ICC v2 sRGB display profile (D50 adapted primaries, sampled sRGB curve)
// to tag exported JPEG files, so print labs read the colours as sRGB.

function s15(v: number): number[] {
 const n = Math.round(v * 65536) >>> 0;
 return [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];
}
const u32 = (n: number) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];
const u16 = (n: number) => [n >> 8 & 255, n & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0) & 127);
const pad4 = (a: number[]) => {while (a.length % 4) a.push(0); return a;};

function desc(text: string): number[] {
 return pad4([...ascii('desc'), 0, 0, 0, 0, ...u32(text.length + 1), ...ascii(text), 0, ...u32(0), ...u32(0), ...u16(0), 0, ...Array(67).fill(0)]);
}
const xyz = (x: number, y: number, z: number) => [...ascii('XYZ '), 0, 0, 0, 0, ...s15(x), ...s15(y), ...s15(z)];
function curve(points: number): number[] {
 const out = [...ascii('curv'), 0, 0, 0, 0, ...u32(points)];
 for (let i = 0; i < points; i++) {
  const v = i / (points - 1);
  const lin = v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
  out.push(...u16(Math.round(lin * 65535)));
 }
 return pad4(out);
}

let cached: Uint8Array | undefined;
export function srgbProfile(): Uint8Array {
 if (cached) return cached;
 const trc = curve(1024);
 const tags: [string, number[]][] = [
  ['desc', desc('sRGB (Lumitake Album)')],
  ['cprt', pad4([...ascii('text'), 0, 0, 0, 0, ...ascii('No copyright, use freely'), 0])],
  ['wtpt', xyz(.9642, 1, .8249)],
  ['rXYZ', xyz(.4360747, .2225045, .0139322)],
  ['gXYZ', xyz(.3850649, .7168786, .0971045)],
  ['bXYZ', xyz(.1430804, .0606169, .7141733)],
  ['rTRC', trc], ['gTRC', trc], ['bTRC', trc],
 ];
 const tableSize = 4 + tags.length * 12;
 let offset = 128 + tableSize;
 const table: number[] = [...u32(tags.length)], data: number[] = [];
 const shared = new Map<number[], number>();
 for (const [sig, bytes] of tags) {
  let at = shared.get(bytes);
  if (at === undefined) {at = offset; shared.set(bytes, at); data.push(...bytes); offset += bytes.length;}
  table.push(...ascii(sig), ...u32(at), ...u32(bytes.length));
 }
 const size = 128 + tableSize + data.length;
 const header = [
  ...u32(size), 0, 0, 0, 0, 0x02, 0x10, 0, 0, ...ascii('mntr'), ...ascii('RGB '), ...ascii('XYZ '),
  ...u16(2026), ...u16(1), ...u16(1), 0, 0, 0, 0, 0, 0,
  ...ascii('acsp'), 0, 0, 0, 0, ...u32(0), 0, 0, 0, 0, 0, 0, 0, 0, ...Array(8).fill(0), ...u32(0),
  ...s15(.9642), ...s15(1), ...s15(.8249), 0, 0, 0, 0, ...Array(16).fill(0), ...Array(28).fill(0),
 ];
 if (header.length !== 128) throw new Error('icc header');
 cached = new Uint8Array([...header, ...table, ...data]);
 return cached;
}
