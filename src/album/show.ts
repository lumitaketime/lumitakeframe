// Slideshows: slide timing from music beats or fixed durations, frame rendering shared by the
// preview player and the video export, and MP4 export with WebCodecs.
import type {Asset, Project, Show, Slide} from './model.ts';
import {slideAt, timeline, type Timeline} from './beats.ts';
import {blobKey, getBlob} from './db.ts';
import {image, ready} from './cache.svelte.ts';
import {renderPreview} from './export/exporter.ts';
import {builtinRoomImage, drawWall, roomInfo} from './wall.ts';
import type {Source} from './render.ts';

export const ASPECTS: Record<Show['aspect'], {w: number; h: number}> = {
 '16:9': {w: 1920, h: 1080}, '9:16': {w: 1080, h: 1920}, '1:1': {w: 1080, h: 1080}, '4:3': {w: 1440, h: 1080},
};
export const FPS = 30;

export function musicOf(project: Project, show: Show): Asset[] {
 return show.music.map(id => project.assets.find(a => a.id === id)).filter((a): a is Asset => !!a && a.kind === 'audio');
}
export {slideAt, timeline, type Timeline} from './beats.ts';

/** Prepared images for slides; title and logo slides are drawn directly. */
export type Sources = Map<string, Source>;
export async function prepareSlides(project: Project, show: Show, longEdge: number, sources: Sources = new Map(), onEach?: () => void): Promise<Sources> {
 for (const s of show.slides) {
  if (sources.has(s.id)) continue;
  try {
   if (s.t === 'photo') {
    await ready('proxy', [s.photo]);
    const img = image('proxy', s.photo) as Source | undefined;
    if (img) sources.set(s.id, img);
   } else if (s.t === 'spread') {
    const d = project.designs.find(x => x.id === s.design), sp = d?.spreads.find(x => x.id === s.spread) ?? (d?.cover?.id === s.spread ? d.cover : undefined);
    if (d && sp) sources.set(s.id, await renderPreview(project, d, sp, longEdge));
   } else if (s.t === 'wall') {
    const w = project.walls.find(x => x.id === s.wall);
    if (w) sources.set(s.id, await renderWall(project, w, longEdge));
   }
  } catch {/* A missing image leaves the slide blank. */}
  onEach?.();
 }
 return sources;
}
async function renderWall(project: Project, w: Project['walls'][number], longEdge: number): Promise<HTMLCanvasElement> {
 const info = roomInfo(project, w);
 await ready('proxy', w.prints.flatMap(p => p.content ? [p.content.photo] : []));
 let room: Source | undefined;
 if (info.builtin) {
  room = builtinRoomImage(info.builtin, w.wallColor, () => undefined);
  for (let i = 0; i < 20 && !room; i++) {await new Promise(r => setTimeout(r, 50)); room = builtinRoomImage(info.builtin, w.wallColor, () => undefined);}
 } else {await ready('asset', [w.room]); room = image('asset', w.room) as Source | undefined;}
 const s = longEdge / Math.max(info.width, info.height);
 const c = document.createElement('canvas');
 c.width = Math.round(info.width * s); c.height = Math.round(info.height * s);
 const ctx = c.getContext('2d')!;
 ctx.imageSmoothingQuality = 'high';
 drawWall(ctx, {room, info, wall: w, image: id => image('proxy', id) as Source | undefined, sizeOf: id => {const p = project.photos.find(x => x.id === id); return p ? {w: p.width, h: p.height} : undefined;}}, s);
 return c;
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
 if (!n) {ctx.fillStyle = show.bg; ctx.fillRect(0, 0, W, H); ctx.restore(); return;}
 const i = slideAt(tl, t);
 const start = tl.starts[i], end = tl.starts[i + 1] ?? tl.total;
 const len = Math.max(.1, end - start), local = t - start;
 const fade = show.transition === 'cut' ? 0 : Math.min(show.fade, len * .5);
 const prevLen = i > 0 ? Math.max(.1, start - tl.starts[i - 1]) : 1;
 const kb = (l: number, at: number) => Math.max(0, Math.min(1, at / (l + fade)));
 const draw = (k: number, u: number) => drawSlide(ctx, W, H, show, show.slides[k], k, sources.get(show.slides[k].id), u, studio, projectName);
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
 ctx.globalAlpha = 1;
 // Fade the last second to the background colour.
 const tail = tl.total - t;
 if (tail < 1 && tl.total > 2) {ctx.globalAlpha = 1 - Math.max(0, tail); ctx.fillStyle = show.bg; ctx.fillRect(0, 0, W, H);}
 ctx.restore();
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
async function videoConfig(w: number, h: number): Promise<{config: VideoEncoderConfig; codec: 'avc' | 'vp9'} | undefined> {
 const tries: [string, 'avc' | 'vp9'][] = [['avc1.640028', 'avc'], ['avc1.4d0028', 'avc'], ['avc1.42e028', 'avc'], ['vp09.00.40.08', 'vp9']];
 for (const [codec, kind] of tries) {
  const config: VideoEncoderConfig = {codec, width: w, height: h, bitrate: w * h * 5, framerate: FPS, ...(kind === 'avc' ? {avc: {format: 'avc'}} : {})};
  try {if ((await VideoEncoder.isConfigSupported(config)).supported) return {config, codec: kind};} catch {/* try the next codec */}
 }
 return undefined;
}
async function audioConfig(sampleRate: number): Promise<{config: AudioEncoderConfig; codec: 'aac' | 'opus'} | undefined> {
 if (typeof AudioEncoder !== 'function') return undefined;
 for (const [codec, kind] of [['mp4a.40.2', 'aac'], ['opus', 'opus']] as const) {
  const config: AudioEncoderConfig = {codec, sampleRate, numberOfChannels: 2, bitrate: 192000};
  try {if ((await AudioEncoder.isConfigSupported(config)).supported) return {config, codec: kind};} catch {/* try the next codec */}
 }
 return undefined;
}

export interface VideoProgress { done: number; total: number; stage: string }
/** Encodes the show as an MP4 file (H.264 or VP9 video, AAC or Opus audio). */
export async function exportVideo(project: Project, show: Show, studio: string, progress: (p: VideoProgress) => void, cancel: {cancel: boolean}): Promise<Blob | undefined> {
 const {w: W, h: H} = ASPECTS[show.aspect];
 const music = musicOf(project, show), tl = timeline(show, music);
 if (!tl.total) return undefined;
 progress({done: 0, total: 1, stage: 'prepare'});
 const sources = await prepareSlides(project, show, Math.max(W, H));
 const video = await videoConfig(W, H);
 if (!video) throw new Error('video codec');
 const sampleRate = 48000;
 const audio = music.length ? await audioConfig(sampleRate) : undefined;
 const pcm = audio ? await mixMusic(project, music, tl.total, sampleRate) : undefined;
 // The MP4 writer loads only when a video is exported.
 const {ArrayBufferTarget, Muxer} = await import('mp4-muxer');
 const muxer = new Muxer({
  target: new ArrayBufferTarget(), fastStart: 'in-memory', firstTimestampBehavior: 'offset',
  video: {codec: video.codec, width: W, height: H, frameRate: FPS},
  ...(audio && pcm ? {audio: {codec: audio.codec, numberOfChannels: 2, sampleRate}} : {}),
 });
 let failure: Error | undefined;
 const venc = new VideoEncoder({output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => failure = e as Error});
 venc.configure(video.config);
 const canvas = document.createElement('canvas');
 canvas.width = W; canvas.height = H;
 const ctx = canvas.getContext('2d', {alpha: false})!;
 const frames = Math.ceil(tl.total * FPS);
 try {
  for (let f = 0; f < frames; f++) {
   if (cancel.cancel || failure) break;
   drawFrame(ctx, W, H, show, tl, f / FPS, sources, studio, project.name);
   const frame = new VideoFrame(canvas, {timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS)});
   venc.encode(frame, {keyFrame: f % (FPS * 2) === 0});
   frame.close();
   while (venc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 4));
   if (f % 15 === 0) {progress({done: f, total: frames, stage: 'video'}); await new Promise(r => setTimeout(r, 0));}
  }
  await venc.flush();
  if (audio && pcm && !cancel.cancel && !failure) {
   progress({done: frames, total: frames, stage: 'audio'});
   const aenc = new AudioEncoder({output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: e => failure = e as Error});
   aenc.configure(audio.config);
   const L = pcm.getChannelData(0), R = pcm.getChannelData(1), step = 4096;
   for (let i = 0; i < pcm.length; i += step) {
    const n = Math.min(step, pcm.length - i), data = new Float32Array(n * 2);
    data.set(L.subarray(i, i + n), 0); data.set(R.subarray(i, i + n), n);
    const ad = new AudioData({format: 'f32-planar', sampleRate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i * 1e6 / sampleRate), data});
    aenc.encode(ad); ad.close();
    while (aenc.encodeQueueSize > 20) await new Promise(r => setTimeout(r, 2));
   }
   await aenc.flush(); aenc.close();
  }
 } finally {if (venc.state !== 'closed') venc.close(); canvas.width = canvas.height = 0;}
 if (failure) throw failure;
 if (cancel.cancel) return undefined;
 muxer.finalize();
 return new Blob([muxer.target.buffer], {type: 'video/mp4'});
}

/** Real-time fallback for browsers without WebCodecs: records the canvas and music. */
export async function recordVideo(project: Project, show: Show, studio: string, progress: (p: VideoProgress) => void, cancel: {cancel: boolean}): Promise<Blob | undefined> {
 const {w: W, h: H} = ASPECTS[show.aspect];
 const music = musicOf(project, show), tl = timeline(show, music);
 if (!tl.total || typeof MediaRecorder !== 'function') return undefined;
 const sources = await prepareSlides(project, show, Math.max(W, H));
 const canvas = document.createElement('canvas');
 canvas.width = W; canvas.height = H;
 const ctx = canvas.getContext('2d')!;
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
 const rec = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: 12_000_000});
 const parts: Blob[] = [];
 rec.ondataavailable = e => {if (e.data.size) parts.push(e.data);};
 const stopped = new Promise(r => rec.onstop = r);
 rec.start(1000);
 node?.start();
 const t0 = ac.currentTime;
 await new Promise<void>(resolve => {
  const tick = () => {
   const t = ac.currentTime - t0;
   if (t >= tl.total || cancel.cancel) {resolve(); return;}
   drawFrame(ctx, W, H, show, tl, t, sources, studio, project.name);
   progress({done: Math.round(t * FPS), total: Math.ceil(tl.total * FPS), stage: 'record'});
   requestAnimationFrame(tick);
  };
  tick();
 });
 rec.stop(); node?.stop();
 await stopped;
 void ac.close();
 return cancel.cancel ? undefined : new Blob(parts, {type: type || 'video/webm'});
}
