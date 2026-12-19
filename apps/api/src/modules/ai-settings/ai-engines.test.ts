import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AiEngineError,
  buildClaudeBody,
  buildOpenAiBody,
  callAiEngine,
  normalizeBaseUrl,
  resetGigaChatTokenCache,
  yandexModelUri,
  type AiRuntimeConfig,
} from './ai-engines';

const base: Omit<AiRuntimeConfig, 'provider' | 'model'> = {
  apiKey: 'sk-SECRET-KEY-123456',
  temperature: 0.5,
  maxTokens: 1000,
  timeoutMs: 5000,
  retryCount: 0,
  systemPrompt: 'sys',
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

type Call = { url: string; init: RequestInit };
function fakeFetch(...responses: Response[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    const r = responses.shift();
    if (!r) throw new Error('no response');
    return r;
  });
  return { fn, calls };
}

const body = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;
const headers = (c: Call) => new Headers(c.init.headers as HeadersInit);

describe('ai-engines', () => {
  beforeEach(() => resetGigaChatTokenCache());

  it('OpenRouter: адрес, ключ в заголовке, системная инструкция и текст', async () => {
    const f = fakeFetch(jsonResponse({ choices: [{ message: { content: ' Готово ' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    const r = await callAiEngine({ ...base, provider: 'OPENROUTER', model: 'google/gemini-2.5-flash' }, 'SYS', 'USER', f.fn);
    expect(r.text).toBe('Готово');
    expect(r.totalTokens).toBe(15);
    expect(f.calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(headers(f.calls[0]).get('authorization')).toBe('Bearer sk-SECRET-KEY-123456');
    expect(body(f.calls[0]).messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'USER' },
    ]);
  });

  it('OpenAI: свой https-адрес совместимого API, http не принимается', async () => {
    expect(normalizeBaseUrl('https://proxy.example.ru/v1/chat/completions/')).toBe('https://proxy.example.ru/v1');
    expect(normalizeBaseUrl('http://proxy.example.ru/v1')).toBeNull();
    const f = fakeFetch(jsonResponse({ choices: [{ message: { content: 'ok' } }] }));
    await callAiEngine({ ...base, provider: 'OPENAI', model: 'gpt-4.1-mini', baseUrl: 'https://proxy.example.ru/v1' }, 'S', 'U', f.fn);
    expect(f.calls[0].url).toBe('https://proxy.example.ru/v1/chat/completions');
  });

  it('GPT-5: max_completion_tokens и без temperature', () => {
    const b = buildOpenAiBody({ ...base, provider: 'OPENAI', model: 'gpt-5-mini' }, 'S', 'U');
    expect(b.max_completion_tokens).toBe(1000);
    expect(b).not.toHaveProperty('temperature');
    expect(b).not.toHaveProperty('max_tokens');
    const old = buildOpenAiBody({ ...base, provider: 'OPENAI', model: 'gpt-4.1-mini' }, 'S', 'U');
    expect(old).toMatchObject({ max_tokens: 1000, temperature: 0.5 });
  });

  it('Claude 5.5: без temperature, текст только из text-блоков (thinking пропускается)', async () => {
    expect(buildClaudeBody({ ...base, provider: 'CLAUDE', model: 'claude-haiku-5-5' }, 'S', 'U')).not.toHaveProperty('temperature');
    const f = fakeFetch(
      jsonResponse({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Ответ' }], usage: { input_tokens: 3, output_tokens: 2 }, stop_reason: 'end_turn' }),
    );
    const r = await callAiEngine({ ...base, provider: 'CLAUDE', model: 'claude-sonnet-5-5' }, 'S', 'U', f.fn);
    expect(r.text).toBe('Ответ');
    expect(headers(f.calls[0]).get('x-api-key')).toBe(base.apiKey);
    expect(headers(f.calls[0]).get('anthropic-version')).toBe('2023-06-01');
  });

  it('Gemini: ключ в заголовке, а не в адресе', async () => {
    const f = fakeFetch(jsonResponse({ candidates: [{ content: { parts: [{ text: 'Да' }] } }] }));
    await callAiEngine({ ...base, provider: 'GEMINI', model: 'gemini-2.5-flash' }, 'S', 'U', f.fn);
    expect(f.calls[0].url).not.toContain(base.apiKey);
    expect(headers(f.calls[0]).get('x-goog-api-key')).toBe(base.apiKey);
  });

  it('YandexGPT: modelUri из каталога, Api-Key, x-folder-id, разбор ответа', async () => {
    expect(yandexModelUri('b1gabc', 'yandexgpt-lite/latest')).toBe('gpt://b1gabc/yandexgpt-lite/latest');
    const f = fakeFetch(
      jsonResponse({ result: { alternatives: [{ message: { role: 'assistant', text: 'Привет' } }], usage: { inputTextTokens: '12', completionTokens: '4', totalTokens: '16' } } }),
    );
    const r = await callAiEngine({ ...base, provider: 'YANDEXGPT', model: 'yandexgpt/latest', folderId: 'b1gfolder123' }, 'S', 'U', f.fn);
    expect(r.text).toBe('Привет');
    expect(r.totalTokens).toBe(16);
    const h = headers(f.calls[0]);
    expect(h.get('authorization')).toBe(`Api-Key ${base.apiKey}`);
    expect(h.get('x-folder-id')).toBe('b1gfolder123');
    expect(body(f.calls[0])).toMatchObject({ modelUri: 'gpt://b1gfolder123/yandexgpt/latest', messages: [{ role: 'system', text: 'S' }, { role: 'user', text: 'U' }] });
  });

  it('YandexGPT без каталога — понятная ошибка', async () => {
    await expect(callAiEngine({ ...base, provider: 'YANDEXGPT', model: 'yandexgpt/latest' }, 'S', 'U', vi.fn())).rejects.toThrow(/ID каталога/);
  });

  it('GigaChat: сначала токен по ключу авторизации, потом запрос; токен кэшируется', async () => {
    const f = fakeFetch(
      jsonResponse({ access_token: 'giga-token', expires_at: Date.now() + 30 * 60_000 }),
      jsonResponse({ choices: [{ message: { content: 'Раз' } }] }),
      jsonResponse({ choices: [{ message: { content: 'Два' } }] }),
    );
    const cfg = { ...base, provider: 'GIGACHAT' as const, model: 'GigaChat-2' };
    expect((await callAiEngine(cfg, 'S', 'U', f.fn)).text).toBe('Раз');
    expect((await callAiEngine(cfg, 'S', 'U', f.fn)).text).toBe('Два');
    expect(f.calls).toHaveLength(3);
    expect(f.calls[0].url).toContain('ngw.devices.sberbank.ru');
    expect(headers(f.calls[0]).get('authorization')).toBe(`Basic ${base.apiKey}`);
    expect(headers(f.calls[0]).get('rquid')).toMatch(/^[0-9a-f-]{36}$/);
    expect(String(f.calls[0].init.body)).toBe('scope=GIGACHAT_API_PERS');
    expect(headers(f.calls[1]).get('authorization')).toBe('Bearer giga-token');
  });

  it('ошибка 401 — по-русски и без ключа в тексте', async () => {
    const f = fakeFetch(jsonResponse({ error: { message: `Invalid key ${base.apiKey}` } }, 401));
    const err = await callAiEngine({ ...base, provider: 'OPENROUTER', model: 'x/y' }, 'S', 'U', f.fn).catch((e) => e);
    expect(err).toBeInstanceOf(AiEngineError);
    expect(err.message).toMatch(/ключ не подходит/);
    expect(err.message).not.toContain(base.apiKey);
    expect(err.status).toBe(401);
  });

  it('сертификат GigaChat не установлен — подсказка про сертификат Минцифры', async () => {
    const tlsError = Object.assign(new TypeError('fetch failed'), { cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' } });
    const fn = vi.fn(async () => {
      throw tlsError;
    });
    await expect(callAiEngine({ ...base, provider: 'GIGACHAT', model: 'GigaChat-2' }, 'S', 'U', fn)).rejects.toThrow(/Минцифры/);
  });
});
