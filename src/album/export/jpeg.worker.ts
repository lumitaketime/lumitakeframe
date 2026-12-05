import {JpegEncoder, type JpegOptions} from './jpeg.ts';

let encoder: JpegEncoder | undefined;
type Message = {t: 'init'; w: number; h: number; o: JpegOptions} | {t: 'rows'; buf: ArrayBuffer; rows: number} | {t: 'end'};
self.onmessage = (e: MessageEvent<Message>) => {
 const m = e.data;
 try {
  if (m.t === 'init') encoder = new JpegEncoder(m.w, m.h, m.o);
  else if (m.t === 'rows') encoder!.write(new Uint8ClampedArray(m.buf), m.rows);
  else {
   const parts = encoder!.finish();
   encoder = undefined;
   (self as unknown as Worker).postMessage({t: 'done', parts}, parts.map(p => p.buffer as ArrayBuffer));
   return;
  }
  (self as unknown as Worker).postMessage({t: 'ack'});
 } catch (err) {
  (self as unknown as Worker).postMessage({t: 'error', message: String(err)});
 }
};
