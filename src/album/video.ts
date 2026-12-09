// Slideshow video export: draws every frame on a canvas and has mediabunny encode it with
// WebCodecs and write the MP4. Loaded only when a video is exported.
import {AudioBufferSource, CanvasSource, Mp4OutputFormat, Output, Quality, StreamTarget, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, type StreamTargetChunk} from 'mediabunny';
import type {Project, Show} from './model.ts';
import {timeline} from './beats.ts';
import {ASPECTS, FPS, SlideImages, drawFrame, edgeFor, holdAround, mixMusic, musicOf, videoSize, type VideoProgress} from './show.ts';

/** Collects the file as it is written. The start of the file stays in memory, where the movie's
 *  index is written last; the rest goes into Blobs, which the browser may keep on disk, so a long
 *  4K video does not need its whole size in memory. */
export function blobCollector(head = 32 << 20) {
 let first = new Uint8Array(0), firstLen = 0, end = 0;
 const parts: Blob[] = [];
 const writable = new WritableStream<StreamTargetChunk>({
  write({data, position}) {
   if (position + data.length <= firstLen) {first.set(data, position); return;}
   if (position !== end) throw new Error('video file written out of order');
   let rest = data;
   if (end < head) {
    const n = Math.min(head - end, rest.length);
    if (firstLen + n > first.length) {const grown = new Uint8Array(Math.min(head, Math.max(firstLen + n, first.length * 2, 1 << 20))); grown.set(first.subarray(0, firstLen)); first = grown;}
    first.set(rest.subarray(0, n), firstLen); firstLen += n; rest = rest.subarray(n);
   }
   if (rest.length) parts.push(new Blob([rest.slice()]));
   end = position + data.length;
  },
 });
 return {writable, blob: (type: string) => new Blob([first.subarray(0, firstLen), ...parts], {type})};
}

/** Encodes the show as an MP4 file (H.264, or VP9 where H.264 is missing; AAC or Opus audio), at
 *  1080p or 4K. */
export async function encodeShow(project: Project, show: Show, studio: string, progress: (p: VideoProgress) => void, cancel: {cancel: boolean}): Promise<Blob | undefined> {
 const {w: W, h: H} = videoSize(show), {w: LW, h: LH} = ASPECTS[show.aspect];
 const music = musicOf(project, show), tl = timeline(show, music);
 if (!tl.total) return undefined;
 progress({done: 0, total: 1, stage: 'prepare'});
 // Mostly still pictures: 4K needs about twice the bits of 1080p, not four times.
 const videoQuality = new Quality({bitrate: Math.round(W * H * (W * H > 4e6 ? 2.6 : 5))}), audioQuality = new Quality({bitrate: 192_000}), sampleRate = 48000;
 const vcodec = await getFirstEncodableVideoCodec(['avc', 'vp9'], {width: W, height: H, quality: videoQuality, frameRate: FPS});
 if (!vcodec) throw new Error(W * H > 4e6 ? 'video codec 4k' : 'video codec');
 const acodec = music.length ? await getFirstEncodableAudioCodec(['aac', 'opus'], {numberOfChannels: 2, sampleRate, quality: audioQuality}) : null;
 const pcm = acodec ? await mixMusic(project, music, tl.total, sampleRate) : undefined;
 const images: SlideImages = new SlideImages(() => project, {live: false, edgeOf: (s): number => edgeFor(show, s, images, W, H)});

 const canvas = document.createElement('canvas');
 canvas.width = W; canvas.height = H;
 const ctx = canvas.getContext('2d', {alpha: false})!;
 const frames = Math.ceil(tl.total * FPS);
 const file = blobCollector();
 // The index goes in space kept at the start of the file, so it plays before it has fully loaded.
 const output = new Output({format: new Mp4OutputFormat({fastStart: 'reserve'}), target: new StreamTarget(file.writable, {chunked: true, chunkSize: 8 << 20})});
 const video = new CanvasSource(canvas, {codec: vcodec, quality: videoQuality, keyFrameInterval: 2});
 output.addVideoTrack(video, {frameRate: FPS, maximumPacketCount: frames + 8});
 const audio = acodec && pcm ? new AudioBufferSource({codec: acodec, quality: audioQuality}) : undefined;
 if (audio) output.addAudioTrack(audio, {maximumPacketCount: Math.ceil(tl.total * 50 * 1.34) + 32});
 // Music goes in one-second slices alongside the frames, so the two tracks stay interleaved.
 let audioAt = 0;
 const addAudioUntil = async (seconds: number) => {
  if (!audio || !pcm) return;
  const end = Math.min(pcm.length, Math.round(seconds * sampleRate));
  while (audioAt < end) {
   const n = Math.min(sampleRate, end - audioAt), part = new AudioBuffer({length: n, numberOfChannels: 2, sampleRate});
   for (let c = 0; c < 2; c++) part.copyToChannel(pcm.getChannelData(c).subarray(audioAt, audioAt + n), c);
   await audio.add(part);
   audioAt += n;
  }
 };
 try {
  await output.start();
  for (let f = 0; f < frames; f++) {
   if (cancel.cancel) break;
   const t = f / FPS;
   await holdAround(images, show, tl, t);
   ctx.setTransform(W / LW, 0, 0, H / LH, 0, 0);
   drawFrame(ctx, LW, LH, show, tl, t, images, studio, project.name);
   await video.add(t, 1 / FPS);
   if (f % FPS === 0) await addAudioUntil(t + 1);
   if (f % 15 === 0) {progress({done: f, total: frames, stage: 'video'}); await new Promise(r => setTimeout(r, 0));}
  }
  if (cancel.cancel) {await output.cancel(); return undefined;}
  progress({done: frames, total: frames, stage: 'audio'});
  await addAudioUntil(Infinity);
  await output.finalize();
 } catch (e) {
  if (output.state !== 'canceled' && output.state !== 'finalized') await output.cancel().catch(() => {/* already failing */});
  throw e;
 } finally {canvas.width = canvas.height = 0; images.close();}
 return file.blob('video/mp4');
}
