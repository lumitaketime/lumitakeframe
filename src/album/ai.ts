// The optional cloud brain: an AI service the user chooses (Claude, ChatGPT, Gemini, or any
// service with an OpenAI-compatible API such as OpenRouter or a local Ollama) looks at small
// thumbnails (about 360 px, already stored for the photo panel) of a shortlist the local brain
// prepares. For an Instagram post it chooses the carousel: which photos, their order, the cover and
// the closing photo, a short reason for each, and a draft caption with hashtags. For an album it
// edits the whole book: which photos, their order, which photos share each spread and which one
// leads it, the cover and a title. It only runs after the user enters their own API key, which
// stays on this device, and allows the thumbnails to be sent; originals never leave it.
// The requests themselves are in ai-claude.ts (Anthropic's SDK) and ai-http.ts (the others).
import type {Photo} from './model.ts';
import type {Brain, PickRequest, PickResult} from './social.ts';
import {pickLocal, shapeOf} from './social.ts';
import type {AspectOf} from './layout.ts';

export const CLAUDE_MODEL = 'claude-opus-5-5';
/** At most this many thumbnails are sent for an Instagram post. */
export const SHORTLIST = 60;
/** At most this many thumbnails are sent for a whole album (the APIs take up to 100 images a request or more). */
export const ALBUM_SHORTLIST = 100;

// ---- Services and settings ----

export type Provider = 'claude' | 'openai' | 'gemini' | 'compatible';
export const PROVIDERS: {id: Provider; name: string; company: string; keyUrl: string; placeholder: string}[] = [
 {id: 'claude', name: 'Claude', company: 'Anthropic', keyUrl: 'platform.claude.com', placeholder: 'sk-ant-…'},
 {id: 'openai', name: 'ChatGPT', company: 'OpenAI', keyUrl: 'platform.openai.com', placeholder: 'sk-…'},
 {id: 'gemini', name: 'Gemini', company: 'Google', keyUrl: 'aistudio.google.com', placeholder: 'AIza…'},
 {id: 'compatible', name: '', company: '', keyUrl: '', placeholder: ''},
];
/**
 * Services with an OpenAI-compatible API. The model must be able to read images. Local ones run
 * on this computer and need no key; in the browser a service must also accept requests from web
 * pages (the Mac app sends them itself).
 */
export const PRESETS: {id: string; name: string; base: string; local?: boolean; hint: string}[] = [
 {id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', hint: 'openrouter.ai'},
 {id: 'xai', name: 'Grok (xAI)', base: 'https://api.x.ai/v1', hint: 'console.x.ai'},
 {id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', hint: 'console.mistral.ai'},
 {id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', hint: 'console.groq.com'},
 {id: 'qwen', name: '通義千問 Qwen', base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', hint: 'modelstudio.console.alibabacloud.com'},
 {id: 'ollama', name: 'Ollama', base: 'http://localhost:11434/v1', local: true, hint: 'ollama.com'},
 {id: 'lmstudio', name: 'LM Studio', base: 'http://localhost:1234/v1', local: true, hint: 'lmstudio.ai'},
 {id: 'custom', name: '', base: '', hint: ''},
];

/** Everything one request needs; read with aiConfig(). */
export interface AiConfig { provider: Provider; preset: string; base: string; key: string; model: string; consent: boolean }

function read(k: string): string { try {return localStorage.getItem(k) ?? '';} catch {return '';} }
function write(k: string, v: string) { try {if (v) localStorage.setItem(k, v); else localStorage.removeItem(k);} catch {/* optional */} }
/** Each service (and each compatible preset) keeps its own key, model and consent. */
function slot(provider: Provider, preset: string): string { return provider === 'compatible' ? `c-${preset || 'custom'}` : provider; }
const keyName = (s: string) => s === 'claude' ? 'album-claude-key' : `album-ai-key-${s}`;
const consentName = (s: string) => s === 'claude' ? 'album-claude-consent' : `album-ai-consent-${s}`;

export function isProvider(v: string): v is Provider { return PROVIDERS.some(p => p.id === v); }
export function aiConfig(provider?: Provider, preset?: string): AiConfig {
 const stored = read('album-ai-provider');
 const p: Provider = provider ?? (isProvider(stored) ? stored : 'claude');
 const pre = preset ?? (read('album-ai-preset') || 'openrouter');
 const s = slot(p, pre);
 const base = p === 'compatible' ? (pre === 'custom' ? read('album-ai-base') : PRESETS.find(x => x.id === pre)?.base ?? '') : '';
 return {provider: p, preset: pre, base, key: read(keyName(s)), model: read(`album-ai-model-${s}`), consent: read(consentName(s)) === '1'};
}
/** Saves a config and makes its service the one used. */
export function saveAi(c: AiConfig) {
 const s = slot(c.provider, c.preset);
 write('album-ai-provider', c.provider);
 if (c.provider === 'compatible') {write('album-ai-preset', c.preset); if (c.preset === 'custom') write('album-ai-base', c.base.trim());}
 write(keyName(s), c.key.trim());
 write(`album-ai-model-${s}`, c.model.trim());
 write(consentName(s), c.consent ? '1' : '');
}
/** Models the service offered when its key was last tested, for the model menu. */
export function knownModels(c: AiConfig): string[] {
 try {const v = JSON.parse(read(`album-ai-models-${slot(c.provider, c.preset)}`) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];} catch {return [];}
}
function rememberModels(c: AiConfig, ids: string[]) { write(`album-ai-models-${slot(c.provider, c.preset)}`, ids.length ? JSON.stringify(ids.slice(0, 300)) : ''); }

export function isLocal(base: string): boolean {
 try {return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname);} catch {return false;}
}
export function validBase(base: string): boolean {
 try {const u = new URL(base); return u.protocol === 'https:' || (u.protocol === 'http:' && isLocal(base));} catch {return false;}
}
/** The service's name for messages: Claude, ChatGPT, Gemini, the preset's name or the server's host. */
export function aiName(c: AiConfig = aiConfig()): string {
 if (c.provider !== 'compatible') return PROVIDERS.find(p => p.id === c.provider)!.name;
 const preset = PRESETS.find(p => p.id === c.preset);
 if (preset?.name) return preset.name;
 try {return new URL(c.base).host;} catch {return 'AI';}
}
/** Who receives the thumbnails, for the consent line. */
export function recipient(c: AiConfig): string {
 if (c.provider !== 'compatible') return PROVIDERS.find(p => p.id === c.provider)!.company;
 return aiName(c);
}
/** Whether requests can be made: a key (none needed on this computer), an address, and consent. */
export function aiReady(c: AiConfig = aiConfig()): boolean {
 if (!c.consent) return false;
 if (c.provider !== 'compatible') return !!c.key;
 return validBase(c.base) && (!!c.key || isLocal(c.base));
}

/** The answer the AI must give, enforced with structured outputs where the service has them. */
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
/** What one request sends: text, and thumbnails as base64. Each service gets it in its own format. */
export type Part = {type: 'text'; text: string} | {type: 'image'; data: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp'};
const image = (p: PromptPhoto): Part => ({type: 'image', data: p.data, mediaType: (['image/png', 'image/webp'].includes(p.type) ? p.type : 'image/jpeg') as 'image/jpeg'});
/** The request body content: the brief, then each thumbnail after its label. */
export function promptContent(req: Omit<PickRequest, 'features'>, photos: PromptPhoto[], aspectOf: AspectOf): Part[] {
 const zh = req.lang === 'zh';
 const intro = [
  `Choose ${req.count} photos for a ${req.ratio} Instagram carousel (${STYLE_WORDS[req.style] ?? req.style}). If fewer good photos exist, choose fewer.`,
  req.brief.trim() ? `About this post, from the photographer: ${req.brief.trim()}` : '',
  `Write every reason, the caption and the hashtags in ${zh ? 'Traditional Chinese as used in Taiwan (zh-TW)' : 'English'}.`,
  `Refer to photos only by their labels (P1, P2, …). There are ${photos.length} candidates, in the order they were taken.`,
 ].filter(Boolean).join('\n');
 const content: Part[] = [{type: 'text', text: intro}];
 for (const p of photos) content.push({type: 'text', text: `${p.label} · ${facts(p.photo, aspectOf, zh)}`}, image(p));
 return content;
}

interface RawPick { picks?: {id?: unknown; reason?: unknown}[]; cover?: unknown; closer?: unknown; caption?: unknown; hashtags?: unknown }
/**
 * Turns the AI's answer (labels) into a PickResult (photo ids), dropping unknown or repeated
 * labels, keeping the cover first and the closer last, and topping up from the local pick when
 * it chose fewer photos than asked for.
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

export class AiError extends Error {
 kind: 'key' | 'rate' | 'network' | 'refusal' | 'model' | 'other';
 /** The HTTP status, when the service answered with an error. */
 status?: number;
 constructor(message: string, kind: AiError['kind'], status?: number) {super(message); this.kind = kind; this.status = status;}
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

/** One structured request to whichever service is chosen. */
export interface Ask { system: string; content: Part[]; schema: object; name: string; maxTokens: number; zh: boolean; signal?: AbortSignal }

/**
 * Lists the models the key can use (and so checks the key, without spending anything). The list
 * is remembered for the model menu; the chosen model is checked against it.
 */
export async function listModels(c: AiConfig, zh: boolean): Promise<string[]> {
 const ids = c.provider === 'claude' ? await (await import('./ai-claude.ts')).claudeModels(c, zh) : await (await import('./ai-http.ts')).httpModels(c, zh);
 const shown = chatModels(c.provider, ids);
 rememberModels(c, shown);
 return shown;
}

/** Models that can answer about images, newest families first, without one-off snapshots. */
export function chatModels(provider: Provider, ids: string[]): string[] {
 const unique = [...new Set(ids.map(i => i.replace(/^models\//, '')))];
 if (provider === 'openai') return unique.filter(i => /^(gpt|o\d|chatgpt)/.test(i) && !/(audio|realtime|transcribe|tts|image|search|embed|moderation|instruct|codex|davinci|babbage|dall-e|whisper|sora|computer|deep-research|\d{4}-\d{2}-\d{2})/.test(i)).sort((a, b) => rank('openai', b) - rank('openai', a) || a.localeCompare(b));
 if (provider === 'gemini') return unique.filter(i => /^gemini/.test(i) && !/(embed|tts|image|live|audio|computer|robotics|aqa|\d{3}$)/.test(i)).sort((a, b) => rank('gemini', b) - rank('gemini', a) || a.localeCompare(b));
 return unique;
}
/** How suitable a model looks for this work: a newer version first, the main model before mini and lite. */
function rank(provider: 'openai' | 'gemini', id: string): number {
 if (provider === 'gemini' && id === 'gemini-pro-latest') return 1e6;
 const m = /^(?:gpt|gemini)-(\d+(?:\.\d+)?)(.*)$/.exec(id);
 if (!m) return id === 'chatgpt-4o-latest' ? 0 : -1;
 const rest = m[2];
 let r = Number(m[1]) * 100;
 if (provider === 'openai') return r - (/nano/.test(rest) ? 60 : /pro/.test(rest) ? 50 : /mini/.test(rest) ? 30 : /chat/.test(rest) ? 5 : rest ? 1 : 0);
 r += /lite/.test(rest) ? -15 : /pro/.test(rest) ? 20 : /flash/.test(rest) ? 10 : 0;
 return r - (/preview|exp/.test(rest) ? 2 : 0);
}
/** The model used when none is chosen: Claude's default, or the best the service lists. */
export function bestModel(c: AiConfig, ids: string[]): string {
 if (c.provider === 'claude') return ids.includes(CLAUDE_MODEL) || !ids.length ? CLAUDE_MODEL : ids[0];
 return chatModels(c.provider, ids)[0] ?? ids[0] ?? '';
}
/** The model a request uses: the chosen one, else the best listed (looked up once a week). */
async function modelFor(c: AiConfig, zh: boolean): Promise<string> {
 if (c.model) return c.model;
 if (c.provider === 'claude') return CLAUDE_MODEL;
 const s = `album-ai-auto-${slot(c.provider, c.preset)}`;
 try {
  const cached = JSON.parse(read(s) || 'null') as {id: string; at: number} | null;
  if (cached?.id && Date.now() - cached.at < 7 * 864e5) return cached.id;
 } catch {/* look it up again */}
 const id = bestModel(c, await listModels(c, zh));
 if (!id) throw new AiError(zh ? `${aiName(c)} 沒有可用的模型，請在設定中填寫模型名稱。` : `${aiName(c)} lists no models; enter a model name in settings.`, 'model');
 write(s, JSON.stringify({id, at: Date.now()}));
 return id;
}

/**
 * One structured-output request to the chosen service: the answer is JSON that matches `schema`.
 * Errors become AiErrors with a message for the user.
 */
export async function ask(c: AiConfig, a: Ask): Promise<unknown> {
 const model = await modelFor(c, a.zh);
 try {
  if (c.provider === 'claude') return await (await import('./ai-claude.ts')).askClaude(c, model, a);
  return await (await import('./ai-http.ts')).askHttp(c, model, a);
 } catch (e) {
  // A model the service no longer has is looked up afresh next time.
  if (e instanceof AiError && e.kind === 'model' && !c.model) write(`album-ai-auto-${slot(c.provider, c.preset)}`, '');
  throw e;
 }
}
/** Reads a JSON answer, also when a model wrapped it in a code block or a sentence. */
export function parseAnswer(text: string, name: string, zh: boolean): unknown {
 const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
 try {return JSON.parse(t);} catch {/* look for the object */}
 const a = t.indexOf('{'), b = t.lastIndexOf('}');
 if (a >= 0 && b > a) try {return JSON.parse(t.slice(a, b + 1));} catch {/* below */}
 throw new AiError(zh ? `${name} 的回覆格式不正確，請再試一次。` : `${name}'s answer could not be read; try again.`, 'other');
}

/**
 * The chosen AI as a Brain. `thumb` returns a photo's stored thumbnail. The local brain shortlists
 * up to SHORTLIST photos first (best of each burst, spread over the day) and fills in if the AI
 * picks too few.
 */
export function aiBrain(o: {config: AiConfig; aspectOf: AspectOf; thumb: (id: string) => Blob | undefined; onstatus?: (text: string) => void}): Brain {
 return {
  id: 'ai',
  async pick(req: PickRequest): Promise<PickResult> {
   const zh = req.lang === 'zh';
   const local = pickLocal({...req}, o.aspectOf);
   const shortlist = req.pool.length <= SHORTLIST ? req.pool : pickLocal({...req, count: SHORTLIST}, o.aspectOf).ids.map(id => req.pool.find(p => p.id === id)!).filter(Boolean);
   const {list: photos, labels} = await labelled(shortlist, o.thumb);
   if (!photos.length) return local;
   const name = aiName(o.config);
   o.onstatus?.(zh ? `${name} 正在看 ${photos.length} 張縮圖…` : `${name} is looking at ${photos.length} thumbnails…`);
   const raw = await ask(o.config, {system: SYSTEM, content: promptContent(req, photos, o.aspectOf), schema: PICK_SCHEMA, name: 'instagram_post', maxTokens: 16000, zh}) as RawPick;
   return readPick(raw, labels, req.count, local);
  },
 };
}

// ---- A whole album ----

/** The AI's plan for a book, enforced with structured outputs where the service has them. */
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
export function albumContent(req: AlbumRequest, photos: PromptPhoto[], aspectOf: AspectOf): Part[] {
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
 const content: Part[] = [{type: 'text', text: intro}];
 for (const p of photos) content.push({type: 'text', text: `${p.label} · ${facts(p.photo, aspectOf, zh)}${p.photo.role === 'panorama' ? (zh ? ' · 全景' : ' · panorama') : ''}`}, image(p));
 return content;
}

export interface AlbumPlan { title: string; cover?: string; spreads: {ids: string[]; lead?: string; note: string}[] }
interface RawAlbum { title?: unknown; cover?: unknown; spreads?: {photos?: unknown; lead?: unknown; note?: unknown}[] }
/**
 * Turns the AI's answer (labels) into a plan of photo ids: unknown and repeated labels are dropped,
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
 * Asks the chosen AI to plan a whole album from up to ALBUM_SHORTLIST photos (the caller
 * shortlists a bigger pool). Throws an AiError when the request fails or the plan holds no photos.
 */
export async function aiAlbum(o: {config: AiConfig; aspectOf: AspectOf; thumb: (id: string) => Blob | undefined; photos: Photo[]; req: AlbumRequest; onstatus?: (text: string) => void; signal?: AbortSignal}): Promise<AlbumPlan> {
 const zh = o.req.lang === 'zh', name = aiName(o.config);
 const {list, labels} = await labelled(o.photos.slice(0, ALBUM_SHORTLIST), o.thumb);
 if (!list.length) throw new AiError(zh ? '照片還沒有縮圖，請等匯入完成。' : 'The photos have no thumbnails yet; wait for the import to finish.', 'other');
 o.onstatus?.(zh ? `${name} 正在看 ${list.length} 張縮圖並規劃整本相簿…` : `${name} is looking at ${list.length} thumbnails and planning the album…`);
 const raw = await ask(o.config, {system: ALBUM_SYSTEM, content: albumContent(o.req, list, o.aspectOf), schema: ALBUM_SCHEMA, name: 'album_plan', maxTokens: 32000, zh, signal: o.signal}) as RawAlbum;
 const plan = readAlbum(raw, labels, o.req.max);
 if (!plan.spreads.length) throw new AiError(zh ? `${name} 沒有排出任何跨頁，請再試一次。` : `${name} planned no spreads; try again.`, 'other');
 return plan;
}
