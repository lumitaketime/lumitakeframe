// Claude through Anthropic's SDK, loaded only when Claude is the chosen service (see ai.ts).
import Anthropic from '@anthropic-ai/sdk';
import {AiError, parseAnswer, type AiConfig, type Ask} from './ai.ts';

const client = (c: AiConfig, maxRetries = 2) => new Anthropic({apiKey: c.key, dangerouslyAllowBrowser: true, maxRetries});

export async function askClaude(c: AiConfig, model: string, a: Ask): Promise<unknown> {
 const zh = a.zh;
 const content: Anthropic.Beta.BetaContentBlockParam[] = a.content.map(p => p.type === 'text'
  ? {type: 'text', text: p.text}
  : {type: 'image', source: {type: 'base64', media_type: p.mediaType, data: p.data}});
 try {
  const stream = client(c).beta.messages.stream({
   model,
   max_tokens: a.maxTokens,
   betas: ['server-side-fallback-2026-07-01'],
   fallbacks: 'default',
   output_config: {effort: 'medium', format: {type: 'json_schema', schema: a.schema as Record<string, unknown>}},
   system: a.system,
   messages: [{role: 'user', content}],
  }, {signal: a.signal});
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') throw new AiError(zh ? 'Claude 婉拒了這次請求。' : 'Claude declined this request.', 'refusal');
  if (message.stop_reason === 'max_tokens') throw new AiError(zh ? 'Claude 的回覆被截斷，請再試一次。' : 'Claude\'s answer was cut off; try again.', 'other');
  return parseAnswer(message.content.map(b => b.type === 'text' ? b.text : '').join(''), 'Claude', zh);
 } catch (e) {throw explain(e, zh, model);}
}

/** The models the key can use; listing them checks the key without spending any tokens. */
export async function claudeModels(c: AiConfig, zh: boolean): Promise<string[]> {
 const ids: string[] = [];
 try {for await (const m of client(c, 1).models.list({limit: 100})) ids.push(m.id);}
 catch (e) {throw explain(e, zh, '');}
 return ids;
}

function explain(e: unknown, zh: boolean, model: string): unknown {
 if (e instanceof AiError) return e;
 if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiError(zh ? 'Claude 的 API key 無效或沒有權限，請在設定中檢查。' : 'The Claude API key is invalid or lacks access; check it in settings.', 'key', e.status);
 if (e instanceof Anthropic.NotFoundError) return new AiError(zh ? `Claude 找不到模型「${model}」，請在設定中重新選擇模型。` : `Claude has no model "${model}"; choose another in settings.`, 'model', 404);
 if (e instanceof Anthropic.RateLimitError) return new AiError(zh ? 'Claude 目前忙碌或已達用量上限，請稍後再試。' : 'Claude is busy or the usage limit was reached; try again later.', 'rate', 429);
 if (e instanceof Anthropic.APIConnectionError && !(e instanceof Anthropic.APIUserAbortError)) return new AiError(zh ? '無法連線到 Claude，請確認網路。' : 'Could not reach Claude; check the connection.', 'network');
 if (e instanceof Anthropic.APIError && !(e instanceof Anthropic.APIUserAbortError)) return new AiError((zh ? 'Claude 回傳錯誤：' : 'Claude returned an error: ') + e.message, 'other', e.status);
 return e;
}
