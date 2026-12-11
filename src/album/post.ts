// Making and remaking Instagram posts in the app: measures thumbnails for the local brain, asks
// the chosen brain for photos, and lays the slides out. The AI service chosen in Settings is used
// only when the post is set to it, a key is saved and the user agreed to send thumbnails; any failure falls back to the
// local brain with a message, so a post is always made.
import type {Design, Photo, SocialSettings, Spec, Spread} from './model.ts';
import {store} from './store.svelte.ts';
import {ui} from './i18n.svelte.ts';
import {currentProject, thumbBlob} from './cache.svelte.ts';
import {spreadPhotos} from './autodesign.ts';
import {applyPair, applySlide, buildSlides, framePhotos, imageFeatures, pageOf, pairAt, pickLocal, planSlides, planSpreads, socialSpec, sourcePhotos, targetCount, type PhotoFeatures, type PickResult} from './social.ts';
import {aiBrain, aiConfig, AiError, aiName, aiReady} from './ai.ts';

const measured = new Map<string, PhotoFeatures>();
let measuredFor = '';
/** Sharpness, exposure, colour and a near-duplicate hash for each photo, from its stored thumbnail. */
export async function featuresFor(photos: Photo[], progress?: (done: number, total: number) => void): Promise<Map<string, PhotoFeatures>> {
 if (measuredFor !== currentProject()) {measured.clear(); measuredFor = currentProject();}
 const todo = photos.filter(p => !measured.has(p.id) && thumbBlob(p.id));
 const canvas = document.createElement('canvas');
 const ctx = canvas.getContext('2d', {willReadFrequently: true});
 let done = 0;
 for (const p of todo) {
  const blob = thumbBlob(p.id);
  if (!blob || !ctx) continue;
  try {
   const wide = p.width >= p.height;
   const bmp = await createImageBitmap(blob, wide ? {resizeWidth: 96, resizeQuality: 'medium'} : {resizeHeight: 96, resizeQuality: 'medium'});
   canvas.width = bmp.width; canvas.height = bmp.height;
   ctx.drawImage(bmp, 0, 0);
   bmp.close();
   measured.set(p.id, imageFeatures(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height));
  } catch {/* unreadable thumbnail: scored without it */}
  if (++done % 24 === 0) {progress?.(done, todo.length); await new Promise(r => setTimeout(r, 0));}
 }
 canvas.width = canvas.height = 0;
 return new Map(photos.filter(p => measured.has(p.id)).map(p => [p.id, measured.get(p.id)!]));
}

export interface MadePost { spreads: Spread[]; pick: PickResult; brain: 'local' | 'ai'; warning?: string }
/** Chooses photos and builds the slides for these settings; does not change the project. */
export async function makePost(s: SocialSettings, spec: Spec, status?: (text: string) => void): Promise<MadePost> {
 const project = store.project!, zh = ui.lang === 'zh';
 const pool = sourcePhotos(project.photos, s, store.photoSel);
 const count = targetCount(s.count, s.style, pool.length);
 status?.(zh ? '正在分析照片…' : 'Looking at the photos…');
 const features = await featuresFor(pool, (d, n) => status?.(zh ? `正在分析照片 ${d}/${n}…` : `Looking at photos ${d}/${n}…`));
 const req = {pool, count, style: s.style, ratio: s.ratio, brief: s.brief, features, seed: s.seed, lang: ui.lang};
 let pick: PickResult | undefined, brain: 'local' | 'ai' = 'local', warning: string | undefined;
 // Projects from before other services were added store 'claude' for the AI brain.
 if (s.brain !== 'local' && pool.length) {
  const config = aiConfig(), name = aiName(config);
  if (!aiReady({...config, consent: true})) warning = zh ? `還沒有設定 ${name} 的 API key，這次用本機選圖。` : `No ${name} API key is saved; used the local picker.`;
  else if (!config.consent) warning = zh ? `尚未同意上傳縮圖給 ${name}，這次用本機選圖。` : `Sending thumbnails to ${name} is not allowed yet; used the local picker.`;
  else {
   try {
    pick = await aiBrain({config, aspectOf: store.aspectOf, thumb: thumbBlob, onstatus: status}).pick(req);
    brain = 'ai';
   } catch (e) {
    warning = e instanceof AiError ? e.message : (zh ? `${name} 選圖失敗，已改用本機選圖。` : `${name} could not pick; used the local picker.`);
    if (e instanceof AiError) warning += zh ? '（已改用本機選圖）' : ' (used the local picker)';
   }
  }
 }
 pick ??= pickLocal(req, store.aspectOf);
 const spreads = buildSlides(pick, id => store.photo(id), s.count, s.style, spec, store.aspectOf, store.user.defaults, s.bg, s.seed, s.span ?? 'some');
 // The planner may leave out a photo that fits no slide well; report only the photos placed.
 const placed = new Set(spreads.flatMap(spreadPhotos));
 pick = {...pick, ids: pick.ids.filter(id => placed.has(id))};
 return {spreads, pick, brain, warning};
}

/** Puts a made post into a design: its slides, reasons and (when the brain wrote one) caption. */
export function applyPost(d: Design, made: MadePost) {
 const s = d.social!;
 d.spreads = made.spreads;
 s.reasons = made.pick.reasons;
 if (made.pick.caption) s.caption = made.pick.caption;
 if (made.pick.hashtags?.length) s.hashtags = made.pick.hashtags;
 store.spreadIndex = 0; store.selection = null;
}

/** Lays the same photos out again with the current style and slide count (no new pick). */
export function replan(d: Design) {
 const s = d.social!;
 const ids = d.spreads.flatMap(spreadPhotos);
 const photos = ids.map(id => store.photo(id)).filter((p): p is Photo => !!p);
 const plans = planSlides(photos, s.count, s.style, store.aspectOf, {seed: s.seed, keepFirst: true, keepLast: true, span: s.span ?? 'some', page: pageOf(d.spec)});
 d.spreads = planSpreads(plans, d.spec, store.aspectOf, store.user.defaults, s.bg);
 store.spreadIndex = Math.min(store.spreadIndex, d.spreads.length - 1); store.selection = null;
}

/**
 * Changes the post's shape (4:5, 3:4, 1:1); every slide keeps its photos and layout, a preset's
 * frames keep their photos (and empty frames stay empty). Slides arranged by hand keep their
 * arrangement, each item at the same relative height.
 */
export function setRatio(d: Design, ratio: SocialSettings['ratio']) {
 const next = socialSpec(ratio), h0 = d.spec.pageH;
 d.spec = {...d.spec, pageH: next.pageH, name: next.name};
 d.social!.ratio = ratio;
 const keep = (sp: Spread, blocks = true) => {for (const it of sp.items) if (blocks || it.t !== 'block') it.y = (it.y + it.h / 2) * next.pageH / h0 - it.h / 2;};
 for (let i = 0; i < d.spreads.length; i++) {
  const sp = d.spreads[i], pair = pairAt(d.spreads, i);
  if (pair && sp.slide) {
   const b = d.spreads[i + 1];
   if (sp.slide.free || b.slide?.free) {keep(sp); keep(b);}
   else {
    keep(sp, false); keep(b, false);
    const preset = !!sp.slide.preset;
    applyPair(sp, b, sp.slide, preset ? [...framePhotos(sp), ...framePhotos(b)] : pair.ids, d.spec, store.aspectOf, store.user.defaults, preset);
   }
   i++; continue;
  }
  const ids = spreadPhotos(sp);
  if (sp.slide?.free || (!sp.slide && ids.length)) keep(sp);
  else {
   keep(sp, false);
   if (sp.slide?.preset) applySlide(sp, sp.slide, framePhotos(sp), d.spec, store.aspectOf, store.user.defaults, true);
   else if (ids.length) applySlide(sp, sp.slide ?? {template: 'single', pos: 'mid', align: 'center'}, ids, d.spec, store.aspectOf, store.user.defaults);
  }
 }
}

/** Background colour of every slide. */
export function setBackground(d: Design, color: string) {
 d.social!.bg = color;
 for (const sp of d.spreads) sp.bg = {...sp.bg, color};
}

/** Caption and hashtags as one text, ready to paste into Instagram. */
export function captionText(s: SocialSettings): string {
 return [s.caption.trim(), s.hashtags.join(' ')].filter(Boolean).join('\n\n');
}
