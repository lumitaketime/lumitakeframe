// The optional cloud brain. Claude looks at small thumbnails (about 360 px, already stored for the
// photo panel) of a shortlist the local brain prepares, and chooses the carousel: which photos,
// their order, the cover and the closing photo, a short reason for each, and a draft caption with
// hashtags. It only runs after the user turns it on and enters their own Anthropic API key, which
// stays on this device; originals never leave it.
import type {Photo} from './model.ts';
import type {Brain, PickRequest, PickResult} from './social.ts';
import {pickLocal, shapeOf} from './social.ts';
import type {AspectOf} from './layout.ts';

export const CLAUDE_MODEL = 'claude-opus-5-5';
/** At most this many thumbnails are sent in one request. */
export const SHORTLIST = 60;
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
   const ordered = shortlist.slice().sort((a, b) => (a.taken ?? a.modified) - (b.taken ?? b.modified));
   const photos: PromptPhoto[] = [], labels = new Map<string, string>();
   for (const p of ordered) {
    const blob = o.thumb(p.id);
    if (!blob) continue;
    const label = `P${photos.length + 1}`;
    labels.set(label, p.id);
    photos.push({label, photo: p, data: await base64(blob), type: blob.type});
   }
   if (!photos.length) return local;
   o.onstatus?.(zh ? `Claude 正在看 ${photos.length} 張縮圖…` : `Claude is looking at ${photos.length} thumbnails…`);
   const {default: Anthropic} = await import('@anthropic-ai/sdk');
   const client = new Anthropic({apiKey: o.key, dangerouslyAllowBrowser: true, maxRetries: 2});
   try {
    const stream = client.beta.messages.stream({
     model: CLAUDE_MODEL,
     max_tokens: 16000,
     betas: ['server-side-fallback-2026-07-01'],
     fallbacks: 'default',
     output_config: {effort: 'medium', format: {type: 'json_schema', schema: PICK_SCHEMA as unknown as Record<string, unknown>}},
     system: SYSTEM,
     messages: [{role: 'user', content: promptContent(req, photos, o.aspectOf)}],
    });
    const message = await stream.finalMessage();
    if (message.stop_reason === 'refusal') throw new ClaudeError(zh ? 'Claude 婉拒了這次請求，已改用本機選圖。' : 'Claude declined this request; used the local picker instead.', 'refusal');
    if (message.stop_reason === 'max_tokens') throw new ClaudeError(zh ? 'Claude 的回覆被截斷，請再試一次。' : 'Claude\'s answer was cut off; try again.', 'other');
    const text = message.content.map(b => b.type === 'text' ? b.text : '').join('');
    let raw: RawPick;
    try {raw = JSON.parse(text) as RawPick;} catch {throw new ClaudeError(zh ? 'Claude 的回覆格式不正確，請再試一次。' : 'Claude\'s answer could not be read; try again.', 'other');}
    return readPick(raw, labels, req.count, local);
   } catch (e) {
    if (e instanceof ClaudeError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ClaudeError(zh ? 'API key 無效或沒有權限，請在設定中檢查。' : 'The API key is invalid or lacks access; check it in settings.', 'key');
    if (e instanceof Anthropic.RateLimitError) throw new ClaudeError(zh ? 'Claude 目前忙碌或已達用量上限，請稍後再試。' : 'Claude is busy or the usage limit was reached; try again later.', 'rate');
    if (e instanceof Anthropic.APIConnectionError) throw new ClaudeError(zh ? '無法連線到 Claude，請確認網路。' : 'Could not reach Claude; check the connection.', 'network');
    if (e instanceof Anthropic.APIError) throw new ClaudeError((zh ? 'Claude 回傳錯誤：' : 'Claude returned an error: ') + e.message, 'other');
    throw e;
   }
  },
 };
}
