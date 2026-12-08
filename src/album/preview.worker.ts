// Makes an imported photo's screen proxy and thumbnail away from the page, so importing camera
// files (24 MP and more) keeps the interface responsive. previews.ts falls back to the page when
// this worker cannot do it: files the browser decodes only with help (HEIC in Chromium), or a
// browser whose workers ignore EXIF orientation.
import {downscale, fit} from './scale.ts';

export interface PreviewJob {file: Blob; proxyEdge: number; thumbEdge: number; proxyQuality: number; thumbQuality: number}
export type PreviewReply = {ok: true; width: number; height: number; proxy: Blob; thumb: Blob} | {ok: false; reason: 'unsupported' | 'decode'};

/** A 2×1 JPEG tagged "rotate 90°": decoding it as 1×2 shows EXIF orientation is applied. */
const ROTATED = '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAIDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAA//2Q==';
let honoursOrientation: Promise<boolean> | undefined;
const probe = () => honoursOrientation ??= createImageBitmap(new Blob([Uint8Array.from(atob(ROTATED), ch => ch.charCodeAt(0))], {type: 'image/jpeg'}), {imageOrientation: 'from-image'})
 .then(b => {const ok = b.width === 1 && b.height === 2; b.close(); return ok;}, () => false);

const surface = (w: number, h: number) => new OffscreenCanvas(w, h);
async function previews(job: PreviewJob): Promise<PreviewReply> {
 if (!await probe()) return {ok: false, reason: 'unsupported'};
 let bitmap: ImageBitmap;
 try {bitmap = await createImageBitmap(job.file, {imageOrientation: 'from-image'});} catch {return {ok: false, reason: 'decode'};}
 try {
  const p = fit(bitmap.width, bitmap.height, job.proxyEdge), t = fit(bitmap.width, bitmap.height, job.thumbEdge);
  const proxyCanvas = downscale(surface, bitmap, p.w, p.h);
  const thumbCanvas = downscale(surface, proxyCanvas, t.w, t.h);
  const [proxy, thumb] = await Promise.all([proxyCanvas.convertToBlob({type: 'image/jpeg', quality: job.proxyQuality}), thumbCanvas.convertToBlob({type: 'image/jpeg', quality: job.thumbQuality})]);
  proxyCanvas.width = proxyCanvas.height = thumbCanvas.width = thumbCanvas.height = 0;
  return {ok: true, width: bitmap.width, height: bitmap.height, proxy, thumb};
 } catch {return {ok: false, reason: 'unsupported'};} finally {bitmap.close();}
}
self.onmessage = async (e: MessageEvent<PreviewJob>) => {(self as unknown as Worker).postMessage(await previews(e.data));};
