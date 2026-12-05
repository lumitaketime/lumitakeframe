// Minimal PDF writer: one page per JPEG image, sized in millimetres.

const enc = new TextEncoder();
function pdfString(s: string): string {
 if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, m => '\\' + m) + ')';
 let hex = 'FEFF';
 for (const ch of s) {
  const code = ch.codePointAt(0)!;
  if (code > 0xFFFF) {const v = code - 0x10000; hex += ((0xD800 + (v >> 10)).toString(16) + (0xDC00 + (v & 1023)).toString(16)).toUpperCase();}
  else hex += code.toString(16).padStart(4, '0').toUpperCase();
 }
 return '<' + hex + '>';
}

export interface PdfPage { jpeg: Uint8Array; width: number; height: number; mmW: number; mmH: number }
export class PdfWriter {
 private parts: BlobPart[] = [];
 private offset = 0;
 private offsets: number[] = [];
 private pages: number[] = [];
 private next = 3;
 private title: string;
 constructor(title = '') { this.title = title; this.raw('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'); }
 private raw(s: string | Uint8Array) {
  const b = typeof s === 'string' ? (/^[\x00-\x7f]*$/.test(s) ? enc.encode(s) : Uint8Array.from(s, c => c.charCodeAt(0) & 255)) : s;
  this.parts.push(b as BlobPart); this.offset += b.length;
 }
 private object(id: number, body: string, stream?: Uint8Array) {
  this.offsets[id] = this.offset;
  this.raw(`${id} 0 obj\n${body}\n`);
  if (stream) {this.raw('stream\n'); this.raw(stream); this.raw('\nendstream\n');}
  this.raw('endobj\n');
 }
 addPage(p: PdfPage) {
  const page = this.next++, content = this.next++, image = this.next++;
  const w = p.mmW / 25.4 * 72, h = p.mmH / 25.4 * 72;
  const draw = enc.encode(`q ${w.toFixed(3)} 0 0 ${h.toFixed(3)} 0 0 cm /Im0 Do Q`);
  this.object(image, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
  this.object(content, `<< /Length ${draw.length} >>`, draw);
  this.object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(3)} ${h.toFixed(3)}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
  this.pages.push(page);
 }
 finish(): Blob {
  this.object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  this.object(2, `<< /Type /Pages /Kids [${this.pages.map(p => p + ' 0 R').join(' ')}] /Count ${this.pages.length} >>`);
  const info = this.next++;
  this.object(info, `<< /Title ${pdfString(this.title)} /Producer (Lumitake Album) >>`);
  const xref = this.offset, size = this.next;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) table += String(this.offsets[i] ?? 0).padStart(10, '0') + ' 00000 n \n';
  this.raw(table + `trailer\n<< /Size ${size} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(this.parts, {type: 'application/pdf'});
 }
}
