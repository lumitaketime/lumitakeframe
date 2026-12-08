// Slideshow video export: draws every frame on a canvas and has mediabunny encode it with
// WebCodecs and write the MP4. Loaded only when a video is exported.
import {AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec} from 'mediabunny';
import type {Project, Show} from './model.ts';
import {timeline} from './beats.ts';
import {ASPECTS, FPS, drawFrame, mixMusic, musicOf, prepareSlides, type VideoProgress} from './show.ts';

/** Encodes the show as an MP4 file (H.264, or VP9 where H.264 is missing; AAC or Opus audio). */
export async function encodeShow(project: Project, show: Show, studio: string, progress: (p: VideoProgress) => void, cancel: {cancel: boolean}): Promise<Blob | undefined> {
 const {w: W, h: H} = ASPECTS[show.aspect];
 const music = musicOf(project, show), tl = timeline(show, music);
 if (!tl.total) return undefined;
 progress({done: 0, total: 1, stage: 'prepare'});
 const sources = await prepareSlides(project, show, Math.max(W, H));
 const videoQuality = new Quality({bitrate: W * H * 5}), audioQuality = new Quality({bitrate: 192_000}), sampleRate = 48000;
 const vcodec = await getFirstEncodableVideoCodec(['avc', 'vp9'], {width: W, height: H, quality: videoQuality, frameRate: FPS});
 if (!vcodec) throw new Error('video codec');
 const acodec = music.length ? await getFirstEncodableAudioCodec(['aac', 'opus'], {numberOfChannels: 2, sampleRate, quality: audioQuality}) : null;
 const pcm = acodec ? await mixMusic(project, music, tl.total, sampleRate) : undefined;

 const canvas = document.createElement('canvas');
 canvas.width = W; canvas.height = H;
 const ctx = canvas.getContext('2d', {alpha: false})!;
 const output = new Output({format: new Mp4OutputFormat({fastStart: 'in-memory'}), target: new BufferTarget()});
 const video = new CanvasSource(canvas, {codec: vcodec, quality: videoQuality, keyFrameInterval: 2});
 output.addVideoTrack(video, {frameRate: FPS});
 const audio = acodec && pcm ? new AudioBufferSource({codec: acodec, quality: audioQuality}) : undefined;
 if (audio) output.addAudioTrack(audio);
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
 const frames = Math.ceil(tl.total * FPS);
 try {
  await output.start();
  for (let f = 0; f < frames; f++) {
   if (cancel.cancel) break;
   drawFrame(ctx, W, H, show, tl, f / FPS, sources, studio, project.name);
   await video.add(f / FPS, 1 / FPS);
   if (f % FPS === 0) await addAudioUntil(f / FPS + 1);
   if (f % 15 === 0) {progress({done: f, total: frames, stage: 'video'}); await new Promise(r => setTimeout(r, 0));}
  }
  if (cancel.cancel) {await output.cancel(); return undefined;}
  progress({done: frames, total: frames, stage: 'audio'});
  await addAudioUntil(Infinity);
  await output.finalize();
 } catch (e) {
  if (output.state !== 'canceled' && output.state !== 'finalized') await output.cancel().catch(() => {/* already failing */});
  throw e;
 } finally {canvas.width = canvas.height = 0;}
 return new Blob([output.target.buffer!], {type: 'video/mp4'});
}
