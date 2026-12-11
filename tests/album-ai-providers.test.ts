// The AI services other than Claude: what each request looks like, how answers and errors are
// read, and which model is chosen. The network is mocked; no request leaves the test.
import {test} from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as {localStorage?: unknown}).localStorage = {
 getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k),
};
const ai = await import('../src/album/ai.ts');
const http = await import('../src/album/ai-http.ts');

interface Sent { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | undefined }
/** Replaces fetch: each request is recorded and answered by `reply`. */
function mock(reply: (s: Sent, n: number) => {status?: number; body: unknown}): Sent[] {
 const sent: Sent[] = [];
 globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const s: Sent = {url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(init.body as string) : undefined};
  sent.push(s);
  const r = reply(s, sent.length);
  return new Response(JSON.stringify(r.body), {status: r.status ?? 200});
 }) as typeof fetch;
 return sent;
}
const content = [{type: 'text' as const, text: 'Plan it'}, {type: 'text' as const, text: 'P1 · 直幅'}, {type: 'image' as const, data: 'AAAA', mediaType: 'image/webp' as const}];
const askFor = (extra: Partial<Parameters<typeof ai.ask>[1]> = {}) => ({system: 'You edit albums.', content, schema: ai.ALBUM_SCHEMA, name: 'album_plan', maxTokens: 32000, zh: true, ...extra});
const plan = {title: '海邊', cover: 'P1', spreads: [{photos: ['P1'], lead: '', note: '開場'}]};

test('settings: each service keeps its own key, model and consent, and older Claude settings are kept', () => {
 store.clear();
 store.set('album-claude-key', 'sk-ant-old'); store.set('album-claude-consent', '1');
 assert.equal(ai.aiConfig().provider, 'claude');
 assert.ok(ai.aiReady());
 ai.saveAi({...ai.aiConfig('openai'), key: ' sk-openai ', consent: true});
 assert.equal(ai.aiConfig().provider, 'openai');
 assert.equal(ai.aiConfig().key, 'sk-openai');
 assert.equal(ai.aiConfig('claude').key, 'sk-ant-old');
 assert.equal(ai.aiName(), 'ChatGPT');
 assert.equal(ai.recipient(ai.aiConfig('gemini')), 'Google');
 // A local service needs no key, a remote one does, and plain http is only allowed locally.
 const ollama = ai.aiConfig('compatible', 'ollama');
 assert.equal(ollama.base, 'http://localhost:11434/v1');
 assert.equal(ai.aiReady({...ollama, consent: true}), true);
 assert.equal(ai.aiReady({...ai.aiConfig('compatible', 'openrouter'), consent: true}), false);
 assert.equal(ai.validBase('http://example.com/v1'), false);
 assert.equal(ai.validBase('https://example.com/v1'), true);
 ai.saveAi({...ai.aiConfig('compatible', 'custom'), base: 'https://llm.example.com/v1', key: 'k', consent: true});
 assert.equal(ai.aiConfig().base, 'https://llm.example.com/v1');
 assert.equal(ai.aiName(), 'llm.example.com');
 assert.equal(ai.aiConfig('compatible', 'openrouter').key, '', 'each preset has its own key');
});

test('the model is the newest main model the service lists', () => {
 const openai = ['gpt-4o', 'gpt-5.5', 'gpt-5.5-mini', 'gpt-5.5-pro', 'gpt-5.5-2026-04-24', 'gpt-realtime', 'gpt-image-2', 'o3', 'text-embedding-3-large', 'gpt-5.6'];
 assert.equal(ai.bestModel(ai.aiConfig('openai'), openai), 'gpt-5.6');
 assert.ok(!ai.chatModels('openai', openai).some(m => /realtime|image|embedding|2026-04-24/.test(m)));
 const gemini = ['models/gemini-3.5-flash', 'models/gemini-3.5-flash-lite', 'models/gemini-3.1-pro-preview', 'models/gemini-embedding-001', 'models/gemini-3.5-pro'];
 assert.equal(ai.bestModel(ai.aiConfig('gemini'), gemini), 'gemini-3.5-pro');
 assert.equal(ai.bestModel(ai.aiConfig('gemini'), [...gemini, 'models/gemini-pro-latest']), 'gemini-pro-latest');
 assert.equal(ai.bestModel(ai.aiConfig('claude'), ['claude-opus-5-5', 'claude-sonnet-5-5']), ai.CLAUDE_MODEL);
});

test('ChatGPT gets the thumbnails as images with a strict JSON schema', async () => {
 store.clear();
 ai.saveAi({...ai.aiConfig('openai'), key: 'sk-test', model: 'gpt-5.5', consent: true});
 const sent = mock(() => ({body: {choices: [{finish_reason: 'stop', message: {content: JSON.stringify(plan)}}]}}));
 assert.deepEqual(await ai.ask(ai.aiConfig(), askFor()), plan);
 assert.equal(sent.length, 1);
 const s = sent[0];
 assert.equal(s.url, 'https://api.openai.com/v1/chat/completions');
 assert.equal(s.headers.authorization, 'Bearer sk-test');
 assert.equal(s.body!.model, 'gpt-5.5');
 assert.equal(s.body!.max_completion_tokens, 32000);
 assert.deepEqual((s.body!.response_format as {json_schema: {strict: boolean}}).json_schema.strict, true);
 const [system, user] = s.body!.messages as {role: string; content: unknown}[];
 assert.equal(system.role, 'system');
 assert.deepEqual((user.content as unknown[])[2], {type: 'image_url', image_url: {url: 'data:image/webp;base64,AAAA', detail: 'low'}});
});

test('with no model chosen, the newest is looked up once and remembered', async () => {
 store.clear();
 ai.saveAi({...ai.aiConfig('openai'), key: 'sk-test', consent: true});
 const sent = mock(s => s.method === 'GET' ? {body: {data: [{id: 'gpt-4o'}, {id: 'gpt-5.5'}, {id: 'gpt-5.5-mini'}]}} : {body: {choices: [{message: {content: JSON.stringify(plan)}}]}});
 await ai.ask(ai.aiConfig(), askFor());
 await ai.ask(ai.aiConfig(), askFor());
 assert.deepEqual(sent.map(s => `${s.method} ${new URL(s.url).pathname}`), ['GET /v1/models', 'POST /v1/chat/completions', 'POST /v1/chat/completions']);
 assert.equal(sent[2].body!.model, 'gpt-5.5');
 assert.deepEqual(ai.knownModels(ai.aiConfig()), ['gpt-5.5', 'gpt-5.5-mini', 'gpt-4o']);
});

test('Gemini gets inline images and a response schema it accepts', async () => {
 store.clear();
 ai.saveAi({...ai.aiConfig('gemini'), key: 'AIza-test', model: 'gemini-3.5-pro', consent: true});
 const sent = mock(() => ({body: {candidates: [{finishReason: 'STOP', content: {parts: [{text: 'thinking…', thought: true}, {text: JSON.stringify(plan)}]}}]}}));
 assert.deepEqual(await ai.ask(ai.aiConfig(), askFor()), plan);
 const s = sent[0];
 assert.equal(s.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-pro:generateContent');
 assert.equal(s.headers['x-goog-api-key'], 'AIza-test');
 assert.equal(s.headers.authorization, undefined);
 const body = s.body as {systemInstruction: {parts: {text: string}[]}; contents: {parts: unknown[]}[]; generationConfig: {responseMimeType: string; responseJsonSchema: unknown}};
 assert.equal(body.systemInstruction.parts[0].text, 'You edit albums.');
 assert.deepEqual(body.contents[0].parts[2], {inlineData: {mimeType: 'image/webp', data: 'AAAA'}});
 assert.equal(body.generationConfig.responseMimeType, 'application/json');
 assert.ok(!JSON.stringify(body.generationConfig.responseJsonSchema).includes('additionalProperties'));
 // A blocked request and a cut-off answer say so.
 mock(() => ({body: {promptFeedback: {blockReason: 'SAFETY'}}}));
 await assert.rejects(ai.ask(ai.aiConfig(), askFor()), (e: InstanceType<typeof ai.AiError>) => e.kind === 'refusal');
 mock(() => ({body: {candidates: [{finishReason: 'MAX_TOKENS', content: {parts: [{text: '{"ti'}]}}]}}));
 await assert.rejects(ai.ask(ai.aiConfig(), askFor()), /截斷/);
});

test('another service: the schema is spelled out, and asked again without one if refused', async () => {
 store.clear();
 ai.saveAi({...ai.aiConfig('compatible', 'ollama'), model: 'qwen-vl', consent: true});
 const sent = mock((s, n) => n === 1 ? {status: 400, body: {error: {message: 'response_format json_schema is not supported'}}} : {body: {choices: [{message: {content: 'Here it is:\n```json\n' + JSON.stringify(plan) + '\n```'}}]}});
 assert.deepEqual(await ai.ask(ai.aiConfig(), askFor()), plan);
 assert.equal(sent.length, 2);
 assert.equal(sent[0].url, 'http://localhost:11434/v1/chat/completions');
 assert.equal(sent[0].headers.authorization, undefined, 'no key, no header');
 assert.ok(sent[0].body!.response_format);
 assert.equal(sent[1].body!.response_format, undefined);
 assert.equal(sent[1].body!.max_tokens, undefined);
 assert.match((sent[1].body!.messages as {content: string}[])[0].content, /JSON Schema/);
});

test('errors say what to do', async () => {
 store.clear();
 ai.saveAi({...ai.aiConfig('openai'), key: 'sk-bad', model: 'gpt-5.5', consent: true});
 const cases: [number, unknown, RegExp, string][] = [
  [401, {error: {message: 'Incorrect API key provided', code: 'invalid_api_key'}}, /API key 無效/, 'key'],
  [429, {error: {message: 'You exceeded your current quota', code: 'insufficient_quota'}}, /額度不足/, 'rate'],
  [429, {error: {message: 'Rate limit reached'}}, /忙碌/, 'rate'],
  [404, {error: {message: 'The model `gpt-9` does not exist', code: 'model_not_found'}}, /找不到模型「gpt-5.5」/, 'model'],
  [500, {error: {message: 'The server had an error'}}, /ChatGPT 回傳錯誤：The server had an error/, 'other'],
 ];
 for (const [status, body, message, kind] of cases) {
  mock(() => ({status, body}));
  await assert.rejects(ai.ask(ai.aiConfig(), askFor()), (e: InstanceType<typeof ai.AiError>) => message.test(e.message) && e.kind === kind);
 }
 // Gemini says a bad key with a 400.
 const gemini = http.failure(400, {error: {message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{reason: 'API_KEY_INVALID'}]}}, '', 'Gemini', 'gemini-3.5-pro', true);
 assert.equal(gemini.kind, 'key');
 // No connection.
 globalThis.fetch = (async () => {throw new TypeError('Failed to fetch');}) as typeof fetch;
 await assert.rejects(ai.ask(ai.aiConfig(), askFor()), (e: InstanceType<typeof ai.AiError>) => e.kind === 'network' && /無法連線到 ChatGPT/.test(e.message));
 // Stopping a request is not an error to show.
 const controller = new AbortController();
 let started!: () => void;
 const sending = new Promise<void>(r => started = r);
 globalThis.fetch = ((_u: string, init: RequestInit) => new Promise((_r, reject) => {
  init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  started();
 })) as typeof fetch;
 const pending = ai.ask(ai.aiConfig(), askFor({signal: controller.signal}));
 await sending;
 controller.abort();
 await assert.rejects(pending, (e: Error) => e.name === 'AbortError');
});

test('in the Mac app requests go through the app, so services without CORS work', async () => {
 store.clear();
 ai.saveAi({...ai.aiConfig('compatible', 'openrouter'), key: 'sk-or', model: 'some/vision-model', consent: true});
 const calls: {url: string; headers: Record<string, string>}[] = [];
 globalThis.fetch = (async () => {throw new Error('fetch should not be used');}) as typeof fetch;
 (globalThis as {lumitakeDesktop?: unknown}).lumitakeDesktop = {
  aiFetch: async (r: {url: string; headers: Record<string, string>}) => {calls.push(r); return {status: 200, text: JSON.stringify({choices: [{message: {content: JSON.stringify(plan)}}]})};},
  aiAbort: () => {},
 };
 try {
  assert.deepEqual(await ai.ask(ai.aiConfig(), askFor()), plan);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(calls[0].headers.authorization, 'Bearer sk-or');
 } finally {delete (globalThis as {lumitakeDesktop?: unknown}).lumitakeDesktop;}
});

test('answers wrapped in text are still read', () => {
 assert.deepEqual(ai.parseAnswer('```json\n{"a":1}\n```', 'X', true), {a: 1});
 assert.deepEqual(ai.parseAnswer('Sure! {"a":2} Hope it helps.', 'X', true), {a: 2});
 assert.throws(() => ai.parseAnswer('no json', 'X', true), /格式不正確/);
});
