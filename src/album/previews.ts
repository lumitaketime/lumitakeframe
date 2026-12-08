// Screen proxy and thumbnail for an imported photo. Made in preview.worker.ts where the browser
// allows it, otherwise on the page (the way every photo was made before workers).
import {canvasBlob, closeImage, decodePhoto} from '../photo.ts';
import {downscale, fit} from './scale.ts';
import type {PreviewJob, PreviewReply} from './preview.worker.ts';

export const PROXY_EDGE = 1600, THUMB_EDGE = 360;
const JOB = {proxyEdge: PROXY_EDGE, thumbEdge: THUMB_EDGE, proxyQuality: .86, thumbQuality: .8};
export interface Previews {width: number; height: number; proxy: Blob; thumb: Blob}
export interface PreviewMaker {
 /** How many photos to work on at once. */
 lanes: number;
 make(file: File): Promise<Previews>;
 close(): void;
}

/** Set once workers turn out unable to make previews in this browser. */
let workersOff = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined';

const pageCanvas = (w: number, h: number) => Object.assign(document.createElement('canvas'), {width: w, height: h});
export async function previewsOnPage(file: File): Promise<Previews> {
 const img = await decodePhoto(file);
 try {
  const p = fit(img.width, img.height, JOB.proxyEdge), t = fit(img.width, img.height, JOB.thumbEdge);
  const proxyCanvas = downscale(pageCanvas, img, p.w, p.h);
  const thumbCanvas = downscale(pageCanvas, proxyCanvas, t.w, t.h);
  const [proxy, thumb] = await Promise.all([canvasBlob(proxyCanvas, 'image/jpeg', JOB.proxyQuality), canvasBlob(thumbCanvas, 'image/jpeg', JOB.thumbQuality)]);
  proxyCanvas.width = proxyCanvas.height = thumbCanvas.width = thumbCanvas.height = 0;
  return {width: img.width, height: img.height, proxy, thumb};
 } finally {closeImage(img);}
}

/** Workers for one import; close() when it ends so their memory goes back. Two lanes at most:
 *  each holds a full-size decoded photo (about 100 MB at 24 MP). */
export function previewMaker(): PreviewMaker {
 if (workersOff) return {lanes: 1, make: previewsOnPage, close() {}};
 const idle: Worker[] = [], all: Worker[] = [];
 const ask = (worker: Worker, job: PreviewJob) => new Promise<PreviewReply>(resolve => {
  worker.onmessage = (e: MessageEvent<PreviewReply>) => resolve(e.data);
  worker.onerror = e => {e.preventDefault(); resolve({ok: false, reason: 'unsupported'});};
  worker.postMessage(job);
 });
 return {
  lanes: Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1)),
  async make(file) {
   if (workersOff) return previewsOnPage(file);
   let reply: PreviewReply;
   try {
    let worker = idle.pop();
    if (!worker) {worker = new Worker(new URL('./preview.worker.ts', import.meta.url), {type: 'module'}); all.push(worker);}
    reply = await ask(worker, {file, ...JOB});
    idle.push(worker);
   } catch {reply = {ok: false, reason: 'unsupported'};}
   if (reply.ok) return reply;
   if (reply.reason === 'unsupported') workersOff = true;
   return previewsOnPage(file);
  },
  close() {for (const w of all) w.terminate(); all.length = idle.length = 0;},
 };
}
