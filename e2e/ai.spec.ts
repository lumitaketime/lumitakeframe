// The optional AI assistant: its settings on the home screen, and a whole folder handed to Claude
// for an album. Claude's API is mocked here; no request leaves the test.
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

async function aiSettings(page: Page) {
 await page.getByRole('button', {name: '設定'}).click();
 const box = page.getByTestId('settings-ai');
 await expect(box).toBeVisible();
 await box.getByTestId('claude-key').fill('sk-ant-test-0000000000');
 await box.getByTestId('claude-key').press('Tab');
 await box.getByTestId('claude-consent').check();
 return box;
}

test('the AI assistant is set up in Settings, and its key can be tested', async ({page}) => {
 const errors = watchErrors(page);
 let asked = '';
 await page.route('https://api.anthropic.com/**', async route => {
  if (await preflight(route)) return;
  const h = await route.request().allHeaders();
  asked = `${route.request().method()} ${new URL(route.request().url()).pathname} ${h['x-api-key'] ?? h.authorization?.replace(/^Bearer /, '')}`;
  await route.fulfill({status: 200, headers: {...cors, 'content-type': 'application/json'}, body: JSON.stringify({type: 'model', id: 'claude-opus-5-5', display_name: 'Claude', created_at: '2026-01-01T00:00:00Z'})});
 });
 await page.goto('./album.html');
 const box = await aiSettings(page);
 await expect(box.locator('code')).toHaveText('sk-ant-…0000');
 await box.getByTestId('claude-check').click();
 await expect(box.getByRole('status')).toContainText('連線成功');
 // Looking up the model checks the key without spending any tokens.
 expect(asked).toBe('GET /v1/models/claude-opus-5-5 sk-ant-test-0000000000');
 expect(await page.evaluate(() => [localStorage.getItem('album-claude-key'), localStorage.getItem('album-claude-consent')])).toEqual(['sk-ant-test-0000000000', '1']);
 expect(errors).toEqual([]);
});

test('a folder handed to AI becomes an album planned by Claude from thumbnails', async ({page}) => {
 test.setTimeout(120_000);
 const errors = watchErrors(page);
 const requests: {model: string; images: number[]; text: string}[] = [];
 await page.route('https://api.anthropic.com/**', async route => {
  if (await preflight(route)) return;
  const body = route.request().postDataJSON() as {model: string; messages: {content: ({type: 'text'; text: string} | {type: 'image'; source: {data: string}})[]}[]};
  const content = body.messages[0].content;
  requests.push({model: body.model, images: content.flatMap(c => c.type === 'image' ? [c.source.data.length] : []), text: content.flatMap(c => c.type === 'text' ? [c.text] : []).join('\n')});
  // Seven of the nine photos, in four spreads; P5 and P7 are left out.
  await route.fulfill({status: 200, headers: {...cors, 'content-type': 'text/event-stream'}, body: streamed({
   title: '午後的海邊', cover: 'P4',
   spreads: [{photos: ['P1'], lead: '', note: '開場'}, {photos: ['P2', 'P3'], lead: 'P3', note: '抵達'}, {photos: ['P4', 'P6', 'P8'], lead: 'P4', note: '主要時刻'}, {photos: ['P9'], lead: '', note: '結尾'}],
  })});
 });
 await page.goto('./album.html');
 await aiSettings(page);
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
 expect(requests[0].model).toBe('claude-opus-5-5');
 expect(requests[0].images).toHaveLength(9);
 for (const n of requests[0].images) expect(n).toBeLessThan(60_000);
 expect(requests[0].text).toContain('溫暖安靜');
 expect(requests[0].text).toContain('P9');

 // The book is the plan: four spreads holding exactly the photos Claude chose, named by its title.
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

test('when Claude refuses the key, the wizard says so and offers the local pick', async ({page}) => {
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
