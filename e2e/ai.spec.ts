// The optional AI assistant: its settings on the home screen (Claude, ChatGPT, Gemini or another
// service), and a whole folder handed to the AI for an album. Every service is mocked here; no
// request leaves the test.
import {expect, test, type Page, type Route} from '@playwright/test';
import {makePhotos, skipTours, storedProjects, watchErrors} from './fixtures.ts';

test.beforeEach(async ({page}) => {await skipTours(page);});

/** Answers a streamed Messages request with this JSON as the reply text. */
function streamed(json: unknown): string {
 const text = JSON.stringify(json);
 const events: [string, unknown][] = [
  ['message_start', {type: 'message_start', message: {id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: {input_tokens: 10, output_tokens: 1}}}],
  ['content_block_start', {type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}}],
  ['content_block_delta', {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: text.slice(0, 40)}}],
  ['content_block_delta', {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: text.slice(40)}}],
  ['content_block_stop', {type: 'content_block_stop', index: 0}],
  ['message_delta', {type: 'message_delta', delta: {stop_reason: 'end_turn', stop_sequence: null}, usage: {output_tokens: 50}}],
  ['message_stop', {type: 'message_stop'}],
 ];
 return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
}
const cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'};
async function preflight(route: Route): Promise<boolean> {
 if (route.request().method() !== 'OPTIONS') return false;
 await route.fulfill({status: 204, headers: cors});
 return true;
}

type Service = 'claude' | 'openai' | 'gemini';
const KEYS: Record<Service, string> = {claude: 'sk-ant-test-0000000000', openai: 'sk-proj-test-1111111111', gemini: 'AIza-test-2222222222'};
const HOSTS: Record<Service, string> = {claude: 'https://api.anthropic.com/**', openai: 'https://api.openai.com/**', gemini: 'https://generativelanguage.googleapis.com/**'};

/** Opens Settings and sets up one service: its key and consent. */
async function aiSettings(page: Page, service: Service = 'claude') {
 await page.getByRole('button', {name: '設定'}).click();
 const box = page.getByTestId('settings-ai');
 await expect(box).toBeVisible();
 await box.getByTestId(`ai-provider-${service}`).click();
 await box.getByTestId('ai-key').fill(KEYS[service]);
 await box.getByTestId('ai-key').press('Tab');
 await box.getByTestId('ai-consent').check();
 return box;
}
/** The key a request carried, in whichever header the service uses. */
async function keyOf(route: Route): Promise<string> {
 const h = await route.request().allHeaders();
 return h['x-api-key'] ?? h['x-goog-api-key'] ?? h.authorization?.replace(/^Bearer /, '') ?? '';
}

test('the AI assistant is set up in Settings for each service, and its key can be tested', async ({page}) => {
 const errors = watchErrors(page);
 const asked: string[] = [];
 const models: Record<Service, unknown> = {
  claude: {data: [{type: 'model', id: 'claude-opus-5-5', display_name: 'Claude', created_at: '2026-01-01T00:00:00Z'}, {type: 'model', id: 'claude-sonnet-5-5', display_name: 'Claude', created_at: '2026-01-01T00:00:00Z'}], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-sonnet-5-5'},
  openai: {object: 'list', data: [{id: 'gpt-4o', object: 'model'}, {id: 'gpt-5.5', object: 'model'}, {id: 'gpt-5.5-mini', object: 'model'}, {id: 'gpt-realtime', object: 'model'}]},
  gemini: {models: [{name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent']}, {name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent']}, {name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent']}]},
 };
 for (const service of ['claude', 'openai', 'gemini'] as Service[]) {
  await page.route(HOSTS[service], async route => {
   if (await preflight(route)) return;
   asked.push(`${route.request().method()} ${new URL(route.request().url()).pathname} ${await keyOf(route)}`);
   await route.fulfill({status: 200, headers: {...cors, 'content-type': 'application/json'}, body: JSON.stringify(models[service])});
  });
 }
 await page.goto('./album.html');
 const box = await aiSettings(page);
 await expect(box.locator('code')).toHaveText('sk-ant-…0000');
 await box.getByTestId('ai-check').click();
 await expect(box.getByRole('status')).toContainText('連線成功');
 await expect(box.getByRole('status')).toContainText('claude-opus-5-5');
 // Listing the models checks the key without spending any tokens.
 expect(asked).toEqual(['GET /v1/models sk-ant-test-0000000000']);
 expect(await page.evaluate(() => [localStorage.getItem('album-claude-key'), localStorage.getItem('album-claude-consent')])).toEqual(['sk-ant-test-0000000000', '1']);

 // ChatGPT: its own key; the newest main model is chosen and the rest offered.
 await box.getByTestId('ai-provider-openai').click();
 await expect(box.getByTestId('ai-consent')).not.toBeChecked();
 await box.getByTestId('ai-key').fill(KEYS.openai);
 await box.getByTestId('ai-key').press('Tab');
 await box.getByTestId('ai-consent').check();
 await box.getByTestId('ai-check').click();
 await expect(box.getByRole('status')).toContainText('將使用 gpt-5.5');
 await expect(box.getByTestId('ai-model').locator('option')).toHaveText(['自動選最新的模型', 'gpt-5.5', 'gpt-5.5-mini', 'gpt-4o']);
 await box.getByTestId('ai-model').selectOption('gpt-5.5-mini');

 // Gemini.
 await box.getByTestId('ai-provider-gemini').click();
 await box.getByTestId('ai-key').fill(KEYS.gemini);
 await box.getByTestId('ai-key').press('Tab');
 await box.getByTestId('ai-check').click();
 await expect(box.getByRole('status')).toContainText('將使用 gemini-3.5-pro');
 expect(asked.slice(1)).toEqual(['GET /v1/models sk-proj-test-1111111111', 'GET /v1beta/models AIza-test-2222222222']);

 // Another service: a local one needs no key.
 await box.getByTestId('ai-provider-compatible').click();
 await box.getByTestId('ai-preset').selectOption('ollama');
 await expect(box.getByTestId('ai-consent')).toBeVisible();
 await expect(box).toContainText('這台電腦上的 Ollama');

 // Each service kept its own settings; the last one chosen is used.
 await box.getByTestId('ai-provider-openai').click();
 await expect(box.locator('code')).toHaveText('sk-proj…1111');
 await expect(box.getByTestId('ai-model')).toHaveValue('gpt-5.5-mini');
 await expect(box.getByTestId('ai-consent')).toBeChecked();
 expect(await page.evaluate(() => [localStorage.getItem('album-ai-provider'), localStorage.getItem('album-ai-key-openai'), localStorage.getItem('album-ai-model-openai'), localStorage.getItem('album-ai-key-gemini')]))
  .toEqual(['openai', KEYS.openai, 'gpt-5.5-mini', KEYS.gemini]);
 expect(errors).toEqual([]);
});

const PLAN = {
 title: '午後的海邊', cover: 'P4',
 spreads: [{photos: ['P1'], lead: '', note: '開場'}, {photos: ['P2', 'P3'], lead: 'P3', note: '抵達'}, {photos: ['P4', 'P6', 'P8'], lead: 'P4', note: '主要時刻'}, {photos: ['P9'], lead: '', note: '結尾'}],
};
type Sent = {model: string; images: number[]; text: string};
/** Each service's API: what the app sent (model, thumbnail sizes, text), and the plan as it answers. */
const API: Record<Service, {models: unknown; read: (url: string, body: never) => Sent; answer: (plan: unknown) => {type: string; body: string}}> = {
 claude: {
  models: {},
  read: (_url, body: {model: string; messages: {content: ({type: 'text'; text: string} | {type: 'image'; source: {data: string}})[]}[]}) => {
   const content = body.messages[0].content;
   return {model: body.model, images: content.flatMap(c => c.type === 'image' ? [c.source.data.length] : []), text: content.flatMap(c => c.type === 'text' ? [c.text] : []).join('\n')};
  },
  answer: plan => ({type: 'text/event-stream', body: streamed(plan)}),
 },
 openai: {
  models: {object: 'list', data: [{id: 'gpt-4o'}, {id: 'gpt-5.5'}, {id: 'gpt-5.5-mini'}]},
  read: (_url, body: {model: string; messages: {content: unknown}[]}) => {
   const content = body.messages[1].content as ({type: 'text'; text: string} | {type: 'image_url'; image_url: {url: string}})[];
   return {model: body.model, images: content.flatMap(c => c.type === 'image_url' ? [c.image_url.url.length] : []), text: content.flatMap(c => c.type === 'text' ? [c.text] : []).join('\n')};
  },
  answer: plan => ({type: 'application/json', body: JSON.stringify({id: 'chatcmpl-test', object: 'chat.completion', choices: [{index: 0, finish_reason: 'stop', message: {role: 'assistant', content: JSON.stringify(plan), refusal: null}}]})}),
 },
 gemini: {
  models: {models: [{name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent']}, {name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent']}]},
  read: (url, body: {contents: {parts: ({text: string} | {inlineData: {data: string}})[]}[]}) => {
   const parts = body.contents[0].parts;
   return {model: /models\/([^:]+):generateContent/.exec(url)?.[1] ?? '', images: parts.flatMap(p => 'inlineData' in p ? [p.inlineData.data.length] : []), text: parts.flatMap(p => 'text' in p ? [p.text] : []).join('\n')};
  },
  answer: plan => ({type: 'application/json', body: JSON.stringify({candidates: [{finishReason: 'STOP', content: {role: 'model', parts: [{text: JSON.stringify(plan)}]}}]})}),
 },
};
const MODEL: Record<Service, string> = {claude: 'claude-opus-5-5', openai: 'gpt-5.5', gemini: 'gemini-3.5-pro'};

for (const service of ['claude', 'openai', 'gemini'] as Service[]) test(`a folder handed to AI becomes an album planned by ${service} from thumbnails`, async ({page}) => {
 test.setTimeout(120_000);
 const errors = watchErrors(page);
 const requests: Sent[] = [], keys: string[] = [];
 await page.route(HOSTS[service], async route => {
  if (await preflight(route)) return;
  const request = route.request();
  // With no model chosen, the newest is looked up first.
  if (request.method() === 'GET') {await route.fulfill({status: 200, headers: {...cors, 'content-type': 'application/json'}, body: JSON.stringify(API[service].models)}); return;}
  keys.push(await keyOf(route));
  requests.push(API[service].read(request.url(), request.postDataJSON() as never));
  // Seven of the nine photos, in four spreads; P5 and P7 are left out.
  const {type, body} = API[service].answer(PLAN);
  await route.fulfill({status: 200, headers: {...cors, 'content-type': type}, body});
 });
 await page.goto('./album.html');
 await aiSettings(page, service);
 await page.getByRole('button', {name: '關閉'}).click();
 // A new project from a folder, with "hand to AI" ticked.
 await page.getByRole('button', {name: '＋ 新增專案'}).first().click();
 const files = await makePhotos(page, 9);
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.new-project').getByRole('button', {name: '選擇照片…'}).click()]);
 await chooser.setFiles(files);
 await page.getByTestId('np-ai').check();
 await page.getByRole('button', {name: '建立並開啟'}).click();

 // The album's size is asked first; then the wizard opens on the AI design.
 await expect(page.locator('.modal', {hasText: '單頁寬'})).toBeVisible();
 await page.getByRole('button', {name: '建立', exact: true}).click();
 const panel = page.getByTestId('wiz-ai-panel');
 await expect(panel).toBeVisible();
 await expect(page.getByTestId('wiz-ai')).toHaveClass(/on/);
 await panel.getByTestId('wiz-ai-brief').fill('溫暖安靜');
 const run = page.getByTestId('wiz-run');
 await expect(run).toBeEnabled({timeout: 60_000});
 await expect(page.locator('.wiz-photo')).toHaveCount(9);
 await run.click();
 await expect(page.locator('.toast', {hasText: 'AI 排版完成「午後的海邊」'})).toBeVisible({timeout: 30_000});

 // One request, thumbnails only (an original here is several times larger), the brief included.
 expect(requests).toHaveLength(1);
 expect(keys).toEqual([KEYS[service]]);
 expect(requests[0].model).toBe(MODEL[service]);
 expect(requests[0].images).toHaveLength(9);
 for (const n of requests[0].images) expect(n).toBeLessThan(60_000);
 expect(requests[0].text).toContain('溫暖安靜');
 expect(requests[0].text).toContain('P9');

 // The book is the plan: four spreads holding exactly the photos the AI chose, named by its title.
 await expect.poll(async () => (await storedProjects(page))[0]?.designs.find(d => d.kind === 'album')?.spreads.length ?? 0).toBe(4);
 const [project] = await storedProjects(page);
 const album = project.designs.find(d => d.kind === 'album') as unknown as {name: string; spreads: {items: {t: string; root?: {t: string; photo?: string; kids?: unknown[]}}[]}[]};
 const photos = (project.photos as {id: string; name: string}[]);
 const nameOf = new Map(photos.map(p => [p.id, p.name]));
 const leaves = (n: {t: string; photo?: string; kids?: unknown[]} | undefined): string[] => !n ? [] : n.t === 'leaf' ? [nameOf.get(n.photo!) ?? '?'] : (n.kids as typeof n[]).flatMap(leaves);
 const per = album.spreads.map(s => s.items.flatMap(i => i.t === 'block' ? leaves(i.root) : []).sort());
 const file = (i: number) => `TEST_${String(i).padStart(4, '0')}.jpg`;
 expect(per).toEqual([[file(1)], [file(2), file(3)], [file(4), file(6), file(8)], [file(9)]]);
 expect(album.name).toBe('午後的海邊');
 expect(errors).toEqual([]);
});

test('when the service refuses the key, the wizard says so and offers the local pick', async ({page}) => {
 await page.route('https://api.anthropic.com/**', async route => {
  if (await preflight(route)) return;
  await route.fulfill({status: 401, headers: {...cors, 'content-type': 'application/json'}, body: JSON.stringify({type: 'error', error: {type: 'authentication_error', message: 'invalid x-api-key'}})});
 });
 await page.goto('./album.html');
 await aiSettings(page);
 await page.getByRole('button', {name: '關閉'}).click();
 await page.getByRole('button', {name: '＋ 新增專案'}).first().click();
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.new-project').getByRole('button', {name: '選擇照片…'}).click()]);
 await chooser.setFiles(await makePhotos(page, 4));
 await page.getByTestId('np-ai').check();
 await page.getByRole('button', {name: '建立並開啟'}).click();
 await page.getByRole('button', {name: '建立', exact: true}).click();
 const run = page.getByTestId('wiz-run');
 await expect(run).toBeEnabled({timeout: 60_000});
 await run.click();
 await expect(page.getByTestId('wiz-ai-error')).toContainText('API key 無效');
 // Nothing was changed; the local pick takes over in one click.
 await page.getByRole('button', {name: '改用本機智慧挑選'}).click();
 await expect(page.getByTestId('wiz-smart')).toHaveClass(/on/);
 await expect(page.getByTestId('wiz-run')).toBeEnabled();
});
