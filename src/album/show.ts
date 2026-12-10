// Slideshows: slide timing from music beats or fixed durations, frame rendering shared by the
// preview player and the video export, and MP4 export with WebCodecs.
import type {Asset, Project, Show, Slide} from './model.ts';
import {slideAt, timeline, type Timeline} from './beats.ts';
import {blobKey, getBlob} from './db.ts';
import {drawPhotoWall, wallPrepare, wallSlidesAt} from './photowall.ts';
import {SlideImages, type Sources} from './slideimages.ts';
import type {Source} from './render.ts';

/** The drawing size of each shape; frames are drawn at this size and scaled to the video's. */
export const ASPECTS: Record<Show['aspect'], {w: number; h: number}> = {
 '16:9': {w: 1920, h: 1080}, '9:16': {w: 1080, h: 1920}, '1:1': {w: 1080, h: 1080}, '4:3': {w: 1440, h: 1080},
};
/** The video's size in pixels: 1080 or 2160 (4K) on the short side. */
export function videoSize(show: Show): {w: number; h: number} {
 const a = ASPECTS[show.aspect], k = show.res === '4k' ? 2 : 1;
 return {w: a.w * k, h: a.h * k};
}
export const FPS = 30;

export function musicOf(project: Project, show: Show): Asset[] {
 return show.music.map(id => project.assets.find(a => a.id === id)).filter((a): a is Asset => !!a && a.kind === 'audio');
}
export {slideAt, timeline, type Timeline} from './beats.ts';
export {SlideImages, type Sources} from './slideimages.ts';

/** The long edge, in video pixels, a slide's picture is drawn at: full-screen slides fill the frame
 *  (a cropped photo more); a photo wall's largest frame is under half the frame's height, and a
 *  photo cropped to fit it needs a little more. */
export function edgeFor(show: Show, s: Slide, sources: Sources, W: number, H: number): number {
 if (show.style === 'wall') return H * .62;
 if (s.t === 'photo' && s.fit === 'cover') {
  const a = sources.aspect(s), sc = Math.max(W / a, H);
  return Math.max(W, H, sc * Math.max(a, 1)) * (show.kenburns ? 1.07 : 1);
 }
 return Math.max(W, H) * (show.kenburns && s.t === 'photo' ? 1.07 : 1);
}
/** The slides drawn at time t, by index. */
export function slidesAt(show: Show, tl: Timeline, t: number, sources: Sources): number[] {
 if (!show.slides.length) return [];
 const {w, h} = ASPECTS[show.aspect];
 if (show.style === 'wall') return wallSlidesAt(w, h, show, tl, t, sources);
 const i = slideAt(tl, t);
 return i > 0 ? [i - 1, i] : [i];
}
/** Loads the pictures drawn at time t and the next few seconds', and lets go of the rest;
 *  resolves when the ones for time t are ready. */
export function holdAround(images: SlideImages, show: Show, tl: Timeline, t: number): Promise<void> {
 if (show.style === 'wall') {
  // Which photos are on the wall depends on the room, so load its plan and pictures first.
  const {w, h} = ASPECTS[show.aspect];
  return wallPrepare(show, w, h, tl, [t, Math.min(tl.total, t + 2.5), Math.min(tl.total, t + 5)], images)
   .then(fresh => {if (fresh) images.refresh(); return hold(images, show, tl, t);});
 }
 return hold(images, show, tl, t);
}
function hold(images: SlideImages, show: Show, tl: Timeline, t: number): Promise<void> {
 const pick = (ix: number[]) => ix.map(i => show.slides[i]).filter((s): s is Slide => !!s);
 const now = pick(slidesAt(show, tl, t, images));
 const soon = pick([...slidesAt(show, tl, Math.min(tl.total, t + 2.5), images), ...slidesAt(show, tl, Math.min(tl.total, t + 5), images)]);
 images.keep([...now, ...soon]);
 void images.want(soon);
 return images.want(now);
}

function drawText(ctx: CanvasRenderingContext2D, W: number, H: number, show: Show, main: string, sub: string) {
 const base = Math.min(W, H);
 ctx.fillStyle = show.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
 ctx.font = `400 ${Math.round(base * .075)}px Georgia, "Noto Serif TC", "Songti TC", serif`;
 ctx.fillText(main, W / 2, H / 2 - (sub ? base * .04 : 0), W * .9);
 if (sub) {
  ctx.globalAlpha *= .75;
  ctx.font = `400 ${Math.round(base * .032)}px -apple-system, "Helvetica Neue", "PingFang TC", Arial, sans-serif`;
  ctx.fillText(sub, W / 2, H / 2 + base * .06, W * .9);
 }
}
/** Draws one slide; u is 0..1 through the slide, for Ken Burns motion. */
function drawSlide(ctx: CanvasRenderingContext2D, W: number, H: number, show: Show, slide: Slide, index: number, src: Source | undefined, u: number, studio: string, projectName: string) {
 ctx.fillStyle = show.bg; ctx.fillRect(0, 0, W, H);
 if (slide.t === 'title') {drawText(ctx, W, H, show, slide.title || projectName, slide.sub); return;}
 if (slide.t === 'logo') {drawText(ctx, W, H, show, studio || 'Lumitake', ''); return;}
 if (!src) return;
 const cover = slide.t === 'photo' && slide.fit === 'cover';
 const margin = slide.t === 'photo' ? 0 : Math.min(W, H) * .05;
 const aw = W - margin * 2, ah = H - margin * 2;
 let s = cover ? Math.max(aw / src.width, ah / src.height) : Math.min(aw / src.width, ah / src.height);
 let dx = 0, dy = 0;
 if (show.kenburns && slide.t === 'photo') {
  const zoomIn = index % 2 === 0, k = zoomIn ? 1 + .07 * u : 1.07 - .07 * u;
  s *= k;
  const pan = (index % 3 - 1) * .025 * Math.min(W, H);
  dx = pan * (u - .5); dy = (index % 2 ? 1 : -1) * .012 * Math.min(W, H) * (u - .5);
 }
 const w = src.width * s, h = src.height * s;
 const x = (W - w) / 2 + dx, y = (H - h) / 2 + dy;
 if (margin) {ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = margin * .5; ctx.shadowOffsetY = margin * .12; ctx.fillStyle = show.bg; ctx.fillRect(x, y, w, h); ctx.restore();}
 ctx.drawImage(src, x, y, w, h);
}
/** Draws the frame at time t, including the transition from the previous slide. */
export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources, studio: string, projectName: string) {
 const n = show.slides.length;
 ctx.save();
 ctx.imageSmoothingQuality = 'high';
 // A photo wall draws what stands out from the wall a little larger, so keep it in the frame.
 if (show.style === 'wall') {ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); drawPhotoWall(ctx, W, H, show, tl, t, sources, studio, projectName);}
 else if (!n) {ctx.fillStyle = show.bg; ctx.fillRect(0, 0, W, H); ctx.restore(); return;}
 else drawSlides(ctx, W, H, show, tl, t, sources, studio, projectName);
 ctx.globalAlpha = 1;
 // Fade the last second to the background colour.
 const tail = tl.total - t;
 if (n && tail < 1 && tl.total > 2) {ctx.globalAlpha = 1 - Math.max(0, tail); ctx.fillStyle = show.bg; ctx.fillRect(0, 0, W, H);}
 ctx.restore();
}
function drawSlides(ctx: CanvasRenderingContext2D, W: number, H: number, show: Show, tl: Timeline, t: number, sources: Sources, studio: string, projectName: string) {
 const i = slideAt(tl, t);
 const start = tl.starts[i], end = tl.starts[i + 1] ?? tl.total;
 const len = Math.max(.1, end - start), local = t - start;
 const fade = show.transition === 'cut' ? 0 : Math.min(show.fade, len * .5);
 const prevLen = i > 0 ? Math.max(.1, start - tl.starts[i - 1]) : 1;
 const kb = (l: number, at: number) => Math.max(0, Math.min(1, at / (l + fade)));
 const draw = (k: number, u: number) => drawSlide(ctx, W, H, show, show.slides[k], k, sources.get(show.slides[k]), u, studio, projectName);
 if (i > 0 && local < fade) {
  const a = local / fade;
  if (show.transition === 'black') {
   if (a < .5) {draw(i - 1, 1); ctx.globalAlpha = a * 2; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);}
   else {draw(i, kb(len, local)); ctx.globalAlpha = (1 - a) * 2; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);}
  } else {
   draw(i - 1, kb(prevLen, prevLen + local));
   ctx.globalAlpha = a;
   draw(i, kb(len, local));
  }
 } else draw(i, kb(len, local));
}

/** Decodes and joins the show's music into one buffer, trimmed and faded at the end. */
export async function mixMusic(project: Project, music: Asset[], total: number, sampleRate = 48000): Promise<AudioBuffer | undefined> {
 if (!music.length || total <= 0) return undefined;
 const frames = Math.ceil(total * sampleRate);
 const out = new AudioBuffer({length: frames, numberOfChannels: 2, sampleRate});
 let offset = 0;
 for (const a of music) {
  if (offset >= frames) break;
  const blob = await getBlob(blobKey(project.id, 'asset', a.id));
  if (!blob) continue;
  const ctx = new OfflineAudioContext(2, 1, sampleRate);
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  // decodeAudioData resamples to the context rate.
  const n = Math.min(buf.length, frames - offset);
  for (let c = 0; c < 2; c++) out.getChannelData(c).set(buf.getChannelData(Math.min(c, buf.numberOfChannels - 1)).subarray(0, n), offset);
  offset += buf.length;
 }
 const fadeLen = Math.min(frames, Math.round(sampleRate * 2.5));
 for (let c = 0; c < 2; c++) {
  const d = out.getChannelData(c);
  for (let i = 0; i < fadeLen; i++) d[frames - fadeLen + i] *= 1 - i / fadeLen;
 }
 return out;
}

export const canEncodeVideo = () => typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';

export interface VideoProgress { done: number; total: number; stage: string }
/** Encodes the show as an MP4 file; the encoder (./video.ts with mediabunny) loads on first use. */
export async function exportVideo(project: Project, show: Show, studio: string, progress: (p: VideoProgress) => void, cancel: {cancel: boolean}): Promise<Blob | undefined> {
 return (await import('./video.ts')).encodeShow(project, show, studio, progress, cancel);
}

/** Real-time fallback for browsers without WebCodecs: records the canvas and music. */
export async function recordVideo(project: Project, show: Show, studio: string, progress: (p: VideoProgress) => void, cancel: {cancel: boolean}): Promise<Blob | undefined> {
 const {w: W, h: H} = videoSize(show), {w: LW, h: LH} = ASPECTS[show.aspect];
 const music = musicOf(project, show), tl = timeline(show, music);
 if (!tl.total || typeof MediaRecorder !== 'function') return undefined;
 const images: SlideImages = new SlideImages(() => project, {live: false, edgeOf: (s): number => edgeFor(show, s, images, W, H)});
 const canvas = document.createElement('canvas');
 canvas.width = W; canvas.height = H;
 const ctx = canvas.getContext('2d')!;
 await holdAround(images, show, tl, 0);
 const stream = canvas.captureStream(FPS);
 const ac = new AudioContext();
 const pcm = await mixMusic(project, music, tl.total, ac.sampleRate);
 let node: AudioBufferSourceNode | undefined;
 if (pcm) {
  const dest = ac.createMediaStreamDestination();
  node = ac.createBufferSource(); node.buffer = pcm; node.connect(dest);
  for (const tr of dest.stream.getAudioTracks()) stream.addTrack(tr);
 }
 const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? '';
 const rec = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: W * H * 5});
 const parts: Blob[] = [];
 rec.ondataavailable = e => {if (e.data.size) parts.push(e.data);};
 const stopped = new Promise(r => rec.onstop = r);
 rec.start(1000);
 node?.start();
 const t0 = ac.currentTime;
 try {
  await new Promise<void>(resolve => {
   const tick = () => {
    const t = ac.currentTime - t0;
    if (t >= tl.total || cancel.cancel) {resolve(); return;}
    void holdAround(images, show, tl, t);
    ctx.setTransform(W / LW, 0, 0, H / LH, 0, 0);
    drawFrame(ctx, LW, LH, show, tl, t, images, studio, project.name);
    progress({done: Math.round(t * FPS), total: Math.ceil(tl.total * FPS), stage: 'record'});
    requestAnimationFrame(tick);
   };
   tick();
  });
 } finally {
  rec.stop(); node?.stop();
  await stopped;
  void ac.close();
  images.close();
 }
 return cancel.cancel ? undefined : new Blob(parts, {type: type || 'video/webm'});
}
