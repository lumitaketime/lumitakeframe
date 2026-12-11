// ChatGPT (OpenAI's Chat Completions API), Gemini (Google's Gemini API) and services with an
// OpenAI-compatible API, over plain HTTPS; loaded only when one of them is the chosen service.
// In the Mac app the requests are sent by the app itself (desktop/main.cjs), so services that do
// not accept requests from web pages work too.
import {AiError, aiName, isLocal, parseAnswer, type AiConfig, type Ask} from './ai.ts';
import type {DesktopBridge} from './desktop.ts';

const OPENAI = 'https://api.openai.com/v1';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';

interface Reply { status: number; text: string }
interface Req { method?: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown; signal?: AbortSignal }
type Json = Record<string, unknown> & {error?: {message?: string; code?: string | number; status?: string; type?: string; details?: {reason?: string}[]}};

const aborted = (signal?: AbortSignal) => signal?.reason ?? new DOMException('Aborted', 'AbortError');

/** One request; an error answer becomes an AiError that says what to do. */
async function call(c: AiConfig, url: string, r: Req, zh: boolean, model = ''): Promise<Json> {
 const name = aiName(c);
 const init = {method: r.method ?? 'GET', headers: r.headers, body: r.body === undefined ? undefined : JSON.stringify(r.body)};
 if (r.signal?.aborted) throw aborted(r.signal);
 let reply: Reply;
 try {
  // Read on each request (not desktop.ts's constant), so tests can stand in for the app.
  const bridge = (globalThis as {lumitakeDesktop?: Pick<DesktopBridge, 'aiFetch' | 'aiAbort'>}).lumitakeDesktop;
  if (bridge?.aiFetch) {
   const id = Math.random().toString(36).slice(2);
   const abort = () => bridge.aiAbort?.(id);
   r.signal?.addEventListener('abort', abort, {once: true});
   try {reply = await bridge.aiFetch({id, url, ...init});} finally {r.signal?.removeEventListener('abort', abort);}
  } else {
   const res = await fetch(url, {...init, signal: r.signal});
   reply = {status: res.status, text: await res.text()};
  }
 } catch {
  if (r.signal?.aborted) throw aborted(r.signal);
  throw new AiError(zh
   ? `無法連線到 ${name}，請確認網路${c.provider === 'compatible' ? (isLocal(c.base) ? `，以及 ${name} 已經在這台電腦上執行` : '和服務網址；在瀏覽器裡，有些服務不接受網頁直接連線，可以改用 Mac App') : ''}。`
   : `Could not reach ${name}; check the connection${c.provider === 'compatible' ? (isLocal(c.base) ? ` and that ${name} is running on this computer` : ' and the address; some services do not accept requests from web pages, which the Mac app avoids') : ''}.`, 'network');
 }
 if (r.signal?.aborted) throw aborted(r.signal);
 let json: Json | undefined;
 try {
  const v = JSON.parse(reply.text) as unknown;
  json = (Array.isArray(v) ? v[0] : v) as Json;
 } catch {json = undefined;}
 if (reply.status >= 400) throw failure(reply.status, json, reply.text, name, model, zh);
 if (!json) throw new AiError(zh ? `${name} 的回覆無法讀取，請確認服務網址。` : `${name}'s reply could not be read; check the address.`, 'other', reply.status);
 return json;
}

/** Turns an error answer into a message: a bad key, no credit, a missing model, or the service's own words. */
export function failure(status: number, json: Json | undefined, text: string, name: string, model: string, zh: boolean): AiError {
 const e = json?.error;
 const message = String(e?.message ?? (typeof json?.message === 'string' ? json.message : '') ?? '').trim() || text.trim().slice(0, 200);
 const code = String(e?.code ?? '') + ' ' + String(e?.status ?? '') + ' ' + String(e?.type ?? '') + ' ' + (e?.details ?? []).map(d => d?.reason ?? '').join(' ');
 if (status === 401 || status === 403 || /API_KEY_INVALID|invalid_api_key|API key not valid/i.test(code + message))
  return new AiError(zh ? `${name} 的 API key 無效或沒有權限，請在設定中檢查。` : `The ${name} API key is invalid or lacks access; check it in settings.`, 'key', status);
 if (status === 402 || /insufficient_quota|billing|credit/i.test(code))
  return new AiError(zh ? `${name} 帳號的額度不足，請到該服務的帳單頁面加值後再試。` : `The ${name} account is out of credit; add some on its billing page and try again.`, 'rate', status);
 if (status === 429) return new AiError(zh ? `${name} 目前忙碌或已達用量上限，請稍後再試。` : `${name} is busy or the usage limit was reached; try again later.`, 'rate', status);
 if (model && /model/i.test(code + message) && (status === 404 || /model_not_found|does not exist|not found|not exist/i.test(code + message)))
  return new AiError(zh ? `${name} 找不到模型「${model}」，請在設定中重新選擇模型。` : `${name} has no model "${model}"; choose another in settings.`, 'model', status);
 if (status === 404) return new AiError(zh ? `${name} 找不到這個網址或模型，請檢查設定中的服務網址（通常以 /v1 結尾）和模型。` : `${name} could not find this address or model; check the address (usually ending in /v1) and the model in settings.`, 'model', status);
 return new AiError((zh ? `${name} 回傳錯誤：` : `${name} returned an error: `) + (message || status), 'other', status);
}

function headers(c: AiConfig): Record<string, string> {
 if (c.provider === 'gemini') return {'content-type': 'application/json', 'x-goog-api-key': c.key};
 return {'content-type': 'application/json', ...(c.key ? {authorization: `Bearer ${c.key}`} : {})};
}
const baseOf = (c: AiConfig) => c.provider === 'openai' ? OPENAI : c.base.trim().replace(/\/+$/, '');

/** The models the key can use; listing them checks the key without spending anything. */
export async function httpModels(c: AiConfig, zh: boolean): Promise<string[]> {
 if (c.provider === 'gemini') {
  const ids: string[] = [];
  let page = '';
  for (let i = 0; i < 5; i++) {
   const json = await call(c, `${GEMINI}/models?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, {headers: headers(c)}, zh);
   for (const m of (json.models ?? []) as {name?: string; supportedGenerationMethods?: string[]}[])
    if (m.name && (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent')) ids.push(m.name.replace(/^models\//, ''));
   page = typeof json.nextPageToken === 'string' ? json.nextPageToken : '';
   if (!page) break;
  }
  return ids;
 }
 const json = await call(c, `${baseOf(c)}/models`, {headers: headers(c)}, zh);
 const list = (Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : []) as {id?: string; name?: string}[];
 return list.map(m => m.id ?? m.name ?? '').filter(Boolean);
}

export async function askHttp(c: AiConfig, model: string, a: Ask): Promise<unknown> {
 return c.provider === 'gemini' ? askGemini(c, model, a) : askOpenAI(c, model, a);
}

/** A JSON Schema without the keywords Gemini's response schema does not take. */
export function geminiSchema(schema: unknown): unknown {
 if (Array.isArray(schema)) return schema.map(geminiSchema);
 if (!schema || typeof schema !== 'object') return schema;
 return Object.fromEntries(Object.entries(schema).filter(([k]) => k !== 'additionalProperties').map(([k, v]) => [k, geminiSchema(v)]));
}

async function askGemini(c: AiConfig, model: string, a: Ask): Promise<unknown> {
 const zh = a.zh;
 const json = await call(c, `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {method: 'POST', headers: headers(c), signal: a.signal, body: {
  systemInstruction: {parts: [{text: a.system}]},
  contents: [{role: 'user', parts: a.content.map(p => p.type === 'text' ? {text: p.text} : {inlineData: {mimeType: p.mediaType, data: p.data}})}],
  generationConfig: {responseMimeType: 'application/json', responseJsonSchema: geminiSchema(a.schema)},
 }}, zh, model);
 const feedback = json.promptFeedback as {blockReason?: string} | undefined;
 const candidate = (json.candidates as {finishReason?: string; content?: {parts?: {text?: string; thought?: boolean}[]}}[] | undefined)?.[0];
 if (feedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(candidate?.finishReason ?? ''))
  throw new AiError(zh ? 'Gemini 婉拒了這次請求。' : 'Gemini declined this request.', 'refusal');
 if (candidate?.finishReason === 'MAX_TOKENS') throw new AiError(zh ? 'Gemini 的回覆被截斷，請再試一次。' : 'Gemini\'s answer was cut off; try again.', 'other');
 return parseAnswer((candidate?.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join(''), 'Gemini', zh);
}

async function askOpenAI(c: AiConfig, model: string, a: Ask): Promise<unknown> {
 const zh = a.zh, name = aiName(c), other = c.provider === 'compatible';
 const user = a.content.map(p => p.type === 'text'
  ? {type: 'text', text: p.text}
  : {type: 'image_url', image_url: {url: `data:${p.mediaType};base64,${p.data}`, detail: 'low'}});
 // Other services may not enforce a schema, so the prompt spells it out too; their output limit is
 // left at each model's own, which differs widely.
 const system = other ? `${a.system}\n\nReply with only one JSON object, without any other text, that matches this JSON Schema:\n${JSON.stringify(a.schema)}` : a.system;
 const body: Record<string, unknown> = {model, messages: [{role: 'system', content: system}, {role: 'user', content: user}],
  ...(other ? {} : {max_completion_tokens: a.maxTokens})};
 const format = {type: 'json_schema', json_schema: {name: a.name, strict: true, schema: a.schema}};
 const post = (b: Record<string, unknown>) => call(c, `${baseOf(c)}/chat/completions`, {method: 'POST', headers: headers(c), body: b, signal: a.signal}, zh, model);
 let json: Json;
 try {json = await post({...body, response_format: format});}
 catch (e) {
  // A service that does not take a response schema is asked again without one.
  if (!(other && e instanceof AiError && e.status === 400)) throw e;
  json = await post(body);
 }
 const choice = (json.choices as {finish_reason?: string; message?: {content?: string | {text?: string}[] | null; refusal?: string | null}}[] | undefined)?.[0];
 if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw new AiError(zh ? `${name} 婉拒了這次請求。` : `${name} declined this request.`, 'refusal');
 if (choice?.finish_reason === 'length') throw new AiError(zh ? `${name} 的回覆被截斷，請再試一次。` : `${name}'s answer was cut off; try again.`, 'other');
 const content = choice?.message?.content;
 return parseAnswer(typeof content === 'string' ? content : Array.isArray(content) ? content.map(p => p.text ?? '').join('') : '', name, zh);
}
