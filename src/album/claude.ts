// The optional cloud brain. Claude looks at small thumbnails (about 360 px, already stored for the
// photo panel) of a shortlist the local brain prepares. For an Instagram post it chooses the
// carousel: which photos, their order, the cover and the closing photo, a short reason for each,
// and a draft caption with hashtags. For an album it edits the whole book: which photos, their
// order, which photos share each spread and which one leads it, the cover and a title. It only
// runs after the user turns it on and enters their own Anthropic API key, which stays on this
// device; originals never leave it.
import type {Photo} from './model.ts';
import type {Brain, PickRequest, PickResult} from './social.ts';
import {pickLocal, shapeOf} from './social.ts';
import type {AspectOf} from './layout.ts';

export const CLAUDE_MODEL = 'claude-opus-5-5';
/** At most this many thumbnails are sent for an Instagram post. */
export const SHORTLIST = 60;
/** At most this many thumbnails are sent for a whole album (the API takes up to 100 images a request). */
export const ALBUM_SHORTLIST = 100;
const KEY = 'album-claude-key', CONSENT = 'album-claude-consent';

export function claudeKey(): string { try {return localStorage.getItem(KEY) ?? '';} catch {return '';} }
export function setClaudeKey(key: string) { try {if (key) localStorage.setItem(KEY, key.trim()); else localStorage.removeItem(KEY);} catch {/* optional */} }
export function claudeConsent(): boolean { try {return localStorage.getItem(CONSENT) === '1';} catch {return false;} }
export function setClaudeConsent(on: boolean) { try {if (on) localStorage.setItem(CONSENT, '1'); else localStorage.removeItem(CONSENT);} catch {/* optional */} }

/** The answer Claude must give, enforced with structured outputs. */
export const PICK_SCHEMA = {
 type: 'object',
 additionalProperties: false,
 required: ['picks', 'cover', 'closer', 'caption', 'hashtags'],
 properties: {
  picks: {
   type: 'array',
   description: 'Chosen photos in carousel order, the cover first and the closing photo last.',
   items: {type: 'object', additionalProperties: false, required: ['id', 'reason'], properties: {id: {type: 'string'}, reason: {type: 'string'}}},
  },
  cover: {type: 'string', description: 'Label of the first slide.'},
  closer: {type: 'string', description: 'Label of the last slide.'},
  caption: {type: 'string'},
  hashtags: {type: 'array', items: {type: 'string'}},
 },
} as const;

const SYSTEM = `You are the photo editor at a wedding and event photography studio. You choose photos for one Instagram carousel post from thumbnails of a shoot, and draft its caption.

How to choose:
- Pick strong, sharp, well-exposed frames with clear emotion or a clear story moment. Skip near-duplicates: when several frames show the same moment, keep only the best one.
- Cover the whole shoot: getting ready or arrival, the ceremony or main moments, people and family, details, and a closing moment, in roughly the order they happened.
- The cover (first slide) must stop someone scrolling: the strongest single image, readable at small size. Portrait or square frames suit the tall post format best.
- The closing photo should feel like an ending (a quiet moment, a look back, an exit, a wide scene). A portrait frame is preferred.
- Mix portrait and landscape frames; the layout uses white-space slides, so landscape frames are welcome too.
- Each reason is one short phrase saying why the photo earns its place.

The caption is for the studio's own account: warm and specific to what the photos show, 2 to 4 short lines, without hashtags. Do not invent names, places or dates that are not given. Hashtags are separate, 5 to 10 of them, each starting with #.`;

export interface PromptPhoto { label: string; photo: Photo; data: string; type: string }
/** Human-readable facts about one photo, written next to its thumbnail. */
function facts(p: Photo, aspectOf: AspectOf, zh: boolean): string {
 const shape = shapeOf(aspectOf(p.id));
 const parts: string[] = [shape === 'port' ? (zh ? '直幅' : 'portrait') : shape === 'land' ? (zh ? '橫幅' : 'landscape') : (zh ? '方形' : 'square')];
 if (p.taken) {
  const d = new Date(p.taken);
  parts.push(`${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`);
 }
 if (p.rating) parts.push(`★${p.rating}`);
 if (p.favorite) parts.push(zh ? '最愛' : 'favourite');
 return parts.join(' · ');
}
const STYLE_WORDS: Record<string, string> = {
 editorial: 'clean editorial white-space layouts with a few full-bleed moments',
 bold: 'mostly full-bleed photos, high impact',
 collage: 'collage slides with two to four photos each',
};
/** The request body content: the brief, then each thumbnail after its label. */
export function promptContent(req: Omit<PickRequest, 'features'>, photos: PromptPhoto[], aspectOf: AspectOf) {
 const zh = req.lang === 'zh';
 const intro = [
  `Choose ${req.count} photos for a ${req.ratio} Instagram carousel (${STYLE_WORDS[req.style] ?? req.style}). If fewer good photos exist, choose fewer.`,
  req.brief.trim() ? `About this post, from the photographer: ${req.brief.trim()}` : '',
  `Write every reason, the caption and the hashtags in ${zh ? 'Traditional Chinese as used in Taiwan (zh-TW)' : 'English'}.`,
  `Refer to photos only by their labels (P1, P2, …). There are ${photos.length} candidates, in the order they were taken.`,
 ].filter(Boolean).join('\n');
 type Block = {type: 'text'; text: string} | {type: 'image'; source: {type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string}};
 const content: Block[] = [{type: 'text', text: intro}];
 for (const p of photos) {
  content.push({type: 'text', text: `${p.label} · ${facts(p.photo, aspectOf, zh)}`});
  content.push({type: 'image', source: {type: 'base64', media_type: (['image/png', 'image/webp'].includes(p.type) ? p.type : 'image/jpeg') as 'image/jpeg', data: p.data}});
 }
 return content;
}

interface RawPick { picks?: {id?: unknown; reason?: unknown}[]; cover?: unknown; closer?: unknown; caption?: unknown; hashtags?: unknown }
/**
 * Turns Claude's answer (labels) into a PickResult (photo ids), dropping unknown or repeated
 * labels, keeping the cover first and the closer last, and topping up from the local pick when
 * Claude chose fewer photos than asked for.
 */
export function readPick(raw: RawPick, labels: Map<string, string>, count: number, fallback: PickResult): PickResult {
 const id = (v: unknown) => typeof v === 'string' ? labels.get(v.trim().toUpperCase()) : undefined;
 const ids: string[] = [], reasons: Record<string, string> = {};
 for (const p of raw.picks ?? []) {
  const x = id(p.id);
  if (!x || ids.includes(x)) continue;
  ids.push(x);
  if (typeof p.reason === 'string' && p.reason.trim()) reasons[x] = p.reason.trim().slice(0, 80);
 }
 let cover = id(raw.cover), closer = id(raw.closer);
 if (cover && !ids.includes(cover)) ids.unshift(cover);
 if (closer && !ids.includes(closer)) ids.push(closer);
 cover ??= ids[0];
 if (closer === cover) closer = undefined;
 for (const x of fallback.ids) {
  if (ids.length >= count) break;
  if (!ids.includes(x)) {ids.push(x); if (fallback.reasons[x]) reasons[x] = fallback.reasons[x];}
 }
 const middle = ids.filter(x => x !== cover && x !== closer).slice(0, Math.max(0, count - (cover ? 1 : 0) - (closer ? 1 : 0)));
 const ordered = [...(cover ? [cover] : []), ...middle, ...(closer ? [closer] : [])];
 const caption = typeof raw.caption === 'string' ? raw.caption.trim() : '';
 const hashtags = Array.isArray(raw.hashtags) ? raw.hashtags.filter((h): h is string => typeof h === 'string').map(h => h.trim()).filter(Boolean).map(h => h.startsWith('#') ? h : `#${h}`).slice(0, 15) : [];
 return {ids: ordered, cover, closer, reasons, caption, hashtags};
}

export class ClaudeError extends Error {
 kind: 'key' | 'rate' | 'network' | 'refusal' | 'other';
 constructor(message: string, kind: ClaudeError['kind']) {super(message); this.kind = kind;}
}

async function base64(blob: Blob): Promise<string> {
 const bytes = new Uint8Array(await blob.arrayBuffer());
 let bin = '';
 for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
 return btoa(bin);
}

/** Labels photos P1, P2, … in capture order and reads their stored thumbnails. */
async function labelled(photos: Photo[], thumb: (id: string) => Blob | undefined): Promise<{list: PromptPhoto[]; labels: Map<string, string>}> {
 const ordered = photos.slice().sort((a, b) => (a.taken ?? a.modified) - (b.taken ?? b.modified));
 const list: PromptPhoto[] = [], labels = new Map<string, string>();
 for (const p of ordered) {
  const blob = thumb(p.id);
  if (!blob) continue;
  const label = `P${list.length + 1}`;
  labels.set(label, p.id);
  list.push({label, photo: p, data: await base64(blob), type: blob.type});
 }
 return {list, labels};
}

type Content = ReturnType<typeof promptContent>;
/**
 * One structured-output request: the answer is JSON that matches `schema`. Errors become
 * ClaudeErrors with a message for the user.
 */
async function ask(key: string, system: string, content: Content, schema: object, zh: boolean, maxTokens = 16000, signal?: AbortSignal): Promise<unknown> {
 const {default: Anthropic} = await import('@anthropic-ai/sdk');
 const client = new Anthropic({apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2});
 try {
  const stream = client.beta.messages.stream({
   model: CLAUDE_MODEL,
   max_tokens: maxTokens,
   betas: ['server-side-fallback-2026-07-01'],
   fallbacks: 'default',
   output_config: {effort: 'medium', format: {type: 'json_schema', schema: schema as Record<string, unknown>}},
   system,
   messages: [{role: 'user', content}],
  }, {signal});
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') throw new ClaudeError(zh ? 'Claude 婉拒了這次請求。' : 'Claude declined this request.', 'refusal');
  if (message.stop_reason === 'max_tokens') throw new ClaudeError(zh ? 'Claude 的回覆被截斷，請再試一次。' : 'Claude\'s answer was cut off; try again.', 'other');
  const text = message.content.map(b => b.type === 'text' ? b.text : '').join('');
  try {return JSON.parse(text);} catch {throw new ClaudeError(zh ? 'Claude 的回覆格式不正確，請再試一次。' : 'Claude\'s answer could not be read; try again.', 'other');}
 } catch (e) {throw explain(e, Anthropic, zh);}
}
type SDK = typeof import('@anthropic-ai/sdk').default;
function explain(e: unknown, Anthropic: SDK, zh: boolean): unknown {
 if (e instanceof ClaudeError) return e;
 if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ClaudeError(zh ? 'API key 無效或沒有權限，請在設定中檢查。' : 'The API key is invalid or lacks access; check it in settings.', 'key');
 if (e instanceof Anthropic.RateLimitError) return new ClaudeError(zh ? 'Claude 目前忙碌或已達用量上限，請稍後再試。' : 'Claude is busy or the usage limit was reached; try again later.', 'rate');
 if (e instanceof Anthropic.APIConnectionError) return new ClaudeError(zh ? '無法連線到 Claude，請確認網路。' : 'Could not reach Claude; check the connection.', 'network');
 if (e instanceof Anthropic.APIError) return new ClaudeError((zh ? 'Claude 回傳錯誤：' : 'Claude returned an error: ') + e.message, 'other');
 return e;
}

/** Checks a key without using any tokens: asks for the model's details. */
export async function checkKey(key: string, zh: boolean): Promise<void> {
 const {default: Anthropic} = await import('@anthropic-ai/sdk');
 const client = new Anthropic({apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1});
 try {await client.models.retrieve(CLAUDE_MODEL);} catch (e) {throw explain(e, Anthropic, zh);}
}

/**
 * Claude as a Brain. `thumb` returns a photo's stored thumbnail. The local brain shortlists up to
 * SHORTLIST photos first (best of each burst, spread over the day) and fills in if Claude picks too few.
 */
export function claudeBrain(o: {key: string; aspectOf: AspectOf; thumb: (id: string) => Blob | undefined; onstatus?: (text: string) => void}): Brain {
 return {
  id: 'claude',
  async pick(req: PickRequest): Promise<PickResult> {
   const zh = req.lang === 'zh';
   const local = pickLocal({...req}, o.aspectOf);
   const shortlist = req.pool.length <= SHORTLIST ? req.pool : pickLocal({...req, count: SHORTLIST}, o.aspectOf).ids.map(id => req.pool.find(p => p.id === id)!).filter(Boolean);
   const {list: photos, labels} = await labelled(shortlist, o.thumb);
   if (!photos.length) return local;
   o.onstatus?.(zh ? `Claude 正在看 ${photos.length} 張縮圖…` : `Claude is looking at ${photos.length} thumbnails…`);
   const raw = await ask(o.key, SYSTEM, promptContent(req, photos, o.aspectOf), PICK_SCHEMA, zh) as RawPick;
   return readPick(raw, labels, req.count, local);
  },
 };
}

// ---- A whole album ----

/** Claude's plan for a book, enforced with structured outputs. */
export const ALBUM_SCHEMA = {
 type: 'object',
 additionalProperties: false,
 required: ['title', 'cover', 'spreads'],
 properties: {
  title: {type: 'string', description: 'A short title for the album.'},
  cover: {type: 'string', description: 'Label of the cover photo, or an empty string when the book has no cover.'},
  spreads: {
   type: 'array',
   description: 'The pages of the book in reading order. Each entry is one spread (or one single page where the brief says so).',
   items: {
    type: 'object',
    additionalProperties: false,
    required: ['photos', 'lead', 'note'],
    properties: {
     photos: {type: 'array', items: {type: 'string'}, description: 'Labels of the photos on this spread, in reading order.'},
     lead: {type: 'string', description: 'Label of the photo that should be largest on this spread, or an empty string.'},
     note: {type: 'string', description: 'A few words on what this spread shows.'},
    },
   },
  },
 },
} as const;

const ALBUM_SYSTEM = `You are the picture editor of a photo studio, making a printed photo album from thumbnails of one shoot. You decide which photos go in the book, in what order, which photos share each spread, and which photo leads each spread. A layout engine then draws the pages, so you only plan; you never describe positions or sizes.

How to edit:
- Tell the story in the order it happened, with clear chapters (arrival or getting ready, the main moments, people, details, the ending). A new chapter starts on a new spread.
- Leave out weak frames (blurred, badly exposed, eyes closed, awkward) and near-duplicates: from a burst or several frames of one moment keep only the best one, unless the sequence itself tells the story.
- Photos that belong together share a spread: a moment and its detail, two sides of one exchange, frames with matching light and colour.
- Each spread with two or more photos gets one lead photo, the strongest or most telling of them. A spread may hold a single photo when it deserves to stand alone.
- Panoramas and very wide frames are best alone on a spread.
- The cover is the single strongest, simplest image of the shoot, readable at a glance. It may also appear inside the book.
- Do not invent names, places or dates that are not given. Each note is a few words.`;

const LOOK_WORDS: Record<string, string> = {
 minimal: 'minimal: lots of white space, one or two photos a spread (single photos often run across both pages)',
 magazine: 'magazine: about three photos a spread, airy, a few full-bleed moments',
 mixed: 'classic: four to six photos a spread, clean white-space pages mixed with full-bleed pages',
 clean: 'classic white-space pages: four to six photos a spread',
 bold: 'classic full-bleed pages: four to six photos a spread',
};
export interface AlbumRequest {
 /** Photos the book may use, already shortlisted. */
 count: number; look: string; min: number; max: number;
 /** Whether the book opens on a single right-hand page and closes on a single left-hand page. */
 singles: boolean; cover: boolean; brief: string; lang: 'zh' | 'en';
}
/** The brief for a book, then each thumbnail after its label. */
export function albumContent(req: AlbumRequest, photos: PromptPhoto[], aspectOf: AspectOf): Content {
 const zh = req.lang === 'zh';
 const intro = [
  `Plan a printed photo album in this look: ${LOOK_WORDS[req.look] ?? req.look}.`,
  `Use about ${req.count} photos (fewer if fewer are good), ${req.min} to ${req.max} photos on a spread.`,
  req.singles ? 'The book opens on a single right-hand page and closes on a single left-hand page: make the first and the last entry one or two photos each (an opener and a closer).' : 'Every entry is a two-page spread.',
  req.cover ? 'The book has a printed cover: choose its photo.' : 'The book has no printed cover: give an empty string for cover.',
  req.brief.trim() ? `About this album, from the photographer: ${req.brief.trim()}` : '',
  `Write the title and the notes in ${zh ? 'Traditional Chinese as used in Taiwan (zh-TW)' : 'English'}.`,
  `Refer to photos only by their labels (P1, P2, …). There are ${photos.length} candidates, in the order they were taken.`,
 ].filter(Boolean).join('\n');
 const content: Content = [{type: 'text', text: intro}];
 for (const p of photos) {
  content.push({type: 'text', text: `${p.label} · ${facts(p.photo, aspectOf, zh)}${p.photo.role === 'panorama' ? (zh ? ' · 全景' : ' · panorama') : ''}`});
  content.push({type: 'image', source: {type: 'base64', media_type: (['image/png', 'image/webp'].includes(p.type) ? p.type : 'image/jpeg') as 'image/jpeg', data: p.data}});
 }
 return content;
}

export interface AlbumPlan { title: string; cover?: string; spreads: {ids: string[]; lead?: string; note: string}[] }
interface RawAlbum { title?: unknown; cover?: unknown; spreads?: {photos?: unknown; lead?: unknown; note?: unknown}[] }
/**
 * Turns Claude's answer (labels) into a plan of photo ids: unknown and repeated labels are dropped,
 * empty spreads removed, a spread with more than `max` photos split, and a lead kept only when it
 * is on its spread. The cover may repeat a photo inside the book.
 */
export function readAlbum(raw: RawAlbum, labels: Map<string, string>, max: number): AlbumPlan {
 const id = (v: unknown) => typeof v === 'string' ? labels.get(v.trim().toUpperCase()) : undefined;
 const seen = new Set<string>(), spreads: AlbumPlan['spreads'] = [];
 for (const s of Array.isArray(raw.spreads) ? raw.spreads : []) {
  const ids: string[] = [];
  for (const v of Array.isArray(s?.photos) ? s.photos : []) {
   const x = id(v);
   if (x && !seen.has(x)) {seen.add(x); ids.push(x);}
  }
  if (!ids.length) continue;
  const note = typeof s.note === 'string' ? s.note.trim().slice(0, 80) : '';
  const lead = id(s.lead);
  const size = Math.max(1, max);
  // Too many for one spread: split evenly, the lead staying with the part it is in.
  const parts = Math.ceil(ids.length / size);
  for (let i = 0; i < parts; i++) {
   const part = ids.slice(Math.floor(ids.length * i / parts), Math.floor(ids.length * (i + 1) / parts));
   spreads.push({ids: part, lead: lead && part.includes(lead) && part.length > 1 ? lead : undefined, note: i ? '' : note});
  }
 }
 const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 60) : '';
 return {title, cover: id(raw.cover), spreads};
}

/**
 * Asks Claude to plan a whole album from up to ALBUM_SHORTLIST photos (the caller shortlists a
 * bigger pool). Throws a ClaudeError when the request fails or the plan holds no photos.
 */
export async function claudeAlbum(o: {key: string; aspectOf: AspectOf; thumb: (id: string) => Blob | undefined; photos: Photo[]; req: AlbumRequest; onstatus?: (text: string) => void; signal?: AbortSignal}): Promise<AlbumPlan> {
 const zh = o.req.lang === 'zh';
 const {list, labels} = await labelled(o.photos.slice(0, ALBUM_SHORTLIST), o.thumb);
 if (!list.length) throw new ClaudeError(zh ? '照片還沒有縮圖，請等匯入完成。' : 'The photos have no thumbnails yet; wait for the import to finish.', 'other');
 o.onstatus?.(zh ? `Claude 正在看 ${list.length} 張縮圖並規劃整本相簿…` : `Claude is looking at ${list.length} thumbnails and planning the album…`);
 const raw = await ask(o.key, ALBUM_SYSTEM, albumContent(o.req, list, o.aspectOf), ALBUM_SCHEMA, zh, 32000, o.signal) as RawAlbum;
 const plan = readAlbum(raw, labels, o.req.max);
 if (!plan.spreads.length) throw new ClaudeError(zh ? 'Claude 沒有排出任何跨頁，請再試一次。' : 'Claude planned no spreads; try again.', 'other');
 return plan;
}
