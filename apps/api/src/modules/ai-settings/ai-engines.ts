/**
 * Вызовы нейросетей без Nest и БД — чтобы форматы запросов и разбор ответов проверялись тестами.
 *
 * Поддерживаются:
 * - OpenRouter (основной: один ключ, работает из РФ), OpenAI и любой OpenAI-совместимый адрес (baseUrl);
 * - Anthropic Claude (Messages API);
 * - Google Gemini;
 * - YandexGPT (Yandex AI Studio, foundationModels/v1/completion, ключ API сервисного аккаунта + ID каталога);
 * - GigaChat (Сбер: ключ авторизации → OAuth-токен на 30 минут → chat/completions).
 *
 * Ключи никогда не попадают в текст ошибок: всё, что уходит наружу, проходит через scrubKey.
 */
import { randomUUID } from 'node:crypto';
import type { AiProviderKind } from '@prisma/client';

export type AiEngine = AiProviderKind | 'YANDEXGPT' | 'GIGACHAT';

/** Порядок в админке: сначала рекомендуемые. */
export const AI_ENGINES: AiEngine[] = ['OPENROUTER', 'YANDEXGPT', 'GIGACHAT', 'OPENAI', 'CLAUDE', 'GEMINI'];
export const DB_AI_PROVIDERS: AiProviderKind[] = ['OPENAI', 'OPENROUTER', 'GEMINI', 'CLAUDE'];

export function isAiEngine(v: unknown): v is AiEngine {
  return typeof v === 'string' && (AI_ENGINES as string[]).includes(v);
}

export function isDbProvider(v: unknown): v is AiProviderKind {
  return typeof v === 'string' && (DB_AI_PROVIDERS as string[]).includes(v);
}

export type AiRuntimeConfig = {
  provider: AiEngine;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  retryCount: number;
  systemPrompt: string;
  /** OpenAI-совместимый адрес вместо api.openai.com (например, свой прокси). */
  baseUrl?: string | null;
  /** YandexGPT: ID каталога в Yandex Cloud. */
  folderId?: string | null;
  /** GigaChat: GIGACHAT_API_PERS / GIGACHAT_API_B2B / GIGACHAT_API_CORP. */
  scope?: string | null;
};

export type AiCallResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
};

export type AiFetch = (url: string, init?: RequestInit) => Promise<Response>;

export class AiEngineError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AiEngineError';
  }
}

/** Примерная цена за 1 млн токенов, USD — только для учёта расходов в админке. */
const COST_PER_MILLION: Array<[string, { in: number; out: number }]> = [
  ['gemini-2.5-flash-lite', { in: 0.1, out: 0.4 }],
  ['gemini-2.5-flash', { in: 0.3, out: 2.5 }],
  ['gemini-2.5-pro', { in: 1.25, out: 10 }],
  ['gpt-4.1-mini', { in: 0.4, out: 1.6 }],
  ['gpt-5-mini', { in: 0.25, out: 2 }],
  ['gpt-4o-mini', { in: 0.15, out: 0.6 }],
  ['claude-haiku-5-5', { in: 0.1, out: 0.5 }],
  ['claude-sonnet-5-5', { in: 2, out: 10 }],
  ['deepseek', { in: 0.3, out: 1.2 }],
  ['yandexgpt-lite', { in: 1.6, out: 1.6 }],
  ['yandexgpt', { in: 9.6, out: 9.6 }],
  ['GigaChat', { in: 0.6, out: 0.6 }],
];

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const rates = COST_PER_MILLION.find(([k]) => model.includes(k))?.[1] ?? { in: 0.5, out: 2 };
  return (inputTokens * rates.in + outputTokens * rates.out) / 1_000_000;
}

export function scrubKey(text: string, ...secrets: Array<string | null | undefined>): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join('***');
  return out;
}

const OPENAI_URL = 'https://api.openai.com/v1';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1';
const YANDEX_URL = 'https://llm.api.cloud.yandex.net/foundationModels/v1/completion';
const GIGACHAT_OAUTH_URL = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth';
const GIGACHAT_URL = 'https://gigachat.devices.sberbank.ru/api/v1/chat/completions';

/** Базовый адрес OpenAI-совместимого API: только https, без хвостового «/chat/completions». */
export function normalizeBaseUrl(raw?: string | null): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  s = s.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    return u.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** Модели GPT-5 и o-серии не принимают temperature и max_tokens (только max_completion_tokens). */
export function isReasoningOpenAiModel(model: string): boolean {
  const m = model.replace(/^openai\//, '');
  return /^(gpt-5|o\d)/i.test(m);
}

/** Модели Claude 5.x не принимают temperature (400), поэтому её не передаём. */
export function claudeAcceptsTemperature(model: string): boolean {
  return !/claude-(opus|sonnet|haiku|fable)-5/i.test(model);
}

export function yandexModelUri(folderId: string, model: string): string {
  const m = model.trim() || 'yandexgpt/latest';
  if (m.startsWith('gpt://')) return m;
  return `gpt://${folderId.trim()}/${m.replace(/^\/+/, '')}`;
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function apiErrorMessage(json: Record<string, unknown> | null, status: number): string {
  const err = json?.error;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const m = (err as Record<string, unknown>).message;
    if (typeof m === 'string' && m) return m;
  }
  const m = json?.message;
  if (typeof m === 'string' && m) return m;
  return `HTTP ${status}`;
}

/** Понятная причина по коду ответа (для админки). */
export function httpErrorRu(service: string, status: number, detail: string): string {
  if (status === 401 || status === 403) return `${service}: ключ не подходит или нет доступа (${detail.slice(0, 120)})`;
  if (status === 402) return `${service}: на балансе закончились деньги`;
  if (status === 404) return `${service}: модель не найдена — выберите другую (${detail.slice(0, 120)})`;
  if (status === 429) return `${service}: слишком много запросов — попробуйте через минуту`;
  if (status >= 500) return `${service} временно недоступен — попробуйте позже`;
  return `${service} отклонил запрос: ${detail.slice(0, 200)}`;
}

/** Сетевая ошибка → русский текст (GigaChat без сертификата Минцифры — частый случай). */
export function networkErrorRu(service: string, e: unknown): string {
  if (e instanceof AiEngineError) return e.message;
  const name = e instanceof Error ? e.name : '';
  if (name === 'AbortError' || name === 'TimeoutError') return `${service} не ответил вовремя — увеличьте таймаут или попробуйте позже`;
  const cause = e instanceof Error ? (e as Error & { cause?: { code?: string } }).cause : undefined;
  const code = String(cause?.code ?? '');
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) {
    return `${service}: сервер не доверяет сертификату (нужен корневой сертификат Минцифры — NODE_EXTRA_CA_CERTS на сервере)`;
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(code)) return `Нет связи с ${service} — проверьте интернет на сервере`;
  return `Нет связи с ${service} — попробуйте позже`;
}

function withTimeout(ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

export function engineLabel(engine: AiEngine): string {
  switch (engine) {
    case 'OPENROUTER':
      return 'OpenRouter';
    case 'OPENAI':
      return 'OpenAI';
    case 'CLAUDE':
      return 'Claude';
    case 'GEMINI':
      return 'Gemini';
    case 'YANDEXGPT':
      return 'YandexGPT';
    case 'GIGACHAT':
      return 'GigaChat';
  }
}

async function guarded<T>(engine: AiEngine, config: AiRuntimeConfig, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const msg = networkErrorRu(engineLabel(engine), e);
    throw new AiEngineError(scrubKey(msg, config.apiKey), e instanceof AiEngineError ? e.status : undefined);
  }
}

/* ─────────────── OpenAI-совместимые: OpenAI, OpenRouter, свой адрес ─────────────── */

export function buildOpenAiBody(config: AiRuntimeConfig, system: string, user: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (isReasoningOpenAiModel(config.model)) {
    body.max_completion_tokens = config.maxTokens;
  } else {
    body.max_tokens = config.maxTokens;
    body.temperature = config.temperature;
  }
  return body;
}

async function callOpenAiCompatible(config: AiRuntimeConfig, system: string, user: string, fetchImpl: AiFetch): Promise<AiCallResult> {
  const isRouter = config.provider === 'OPENROUTER';
  const base = isRouter ? OPENROUTER_URL : normalizeBaseUrl(config.baseUrl) ?? OPENAI_URL;
  const service = engineLabel(config.provider);
  const t = withTimeout(config.timeoutMs);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    };
    if (isRouter) {
      headers['HTTP-Referer'] = process.env.PUBLIC_SITE_URL || 'https://www.ugakcent.ru';
      headers['X-Title'] = 'Yuzhny Akcent News';
    }
    const res = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildOpenAiBody(config, system, user)),
      signal: t.signal,
    });
    const json = await readJson(res);
    if (!res.ok) throw new AiEngineError(httpErrorRu(service, res.status, apiErrorMessage(json, res.status)), res.status);
    const choices = json?.choices as Array<{ message?: { content?: unknown } }> | undefined;
    const content = choices?.[0]?.message?.content;
    const text = (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (c as { text?: string })?.text ?? '').join('') : '').trim();
    if (!text) throw new AiEngineError(`${service} вернул пустой ответ`);
    const usage = (json?.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    const inputTokens = usage.prompt_tokens ?? 0;
    const outputTokens = usage.completion_tokens ?? 0;
    return {
      text,
      inputTokens,
      outputTokens,
      totalTokens: usage.total_tokens ?? inputTokens + outputTokens,
      costUsd: estimateCostUsd(config.model, inputTokens, outputTokens),
    };
  } finally {
    t.done();
  }
}

/* ─────────────── Claude ─────────────── */

export function buildClaudeBody(config: AiRuntimeConfig, system: string, user: string): Record<string, unknown> {
  const model = config.model || 'claude-haiku-5-5';
  const body: Record<string, unknown> = {
    model,
    max_tokens: config.maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
  };
  if (claudeAcceptsTemperature(model)) body.temperature = config.temperature;
  else body.output_config = { effort: 'low' };
  return body;
}

async function callClaude(config: AiRuntimeConfig, system: string, user: string, fetchImpl: AiFetch): Promise<AiCallResult> {
  const t = withTimeout(config.timeoutMs);
  try {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify(buildClaudeBody(config, system, user)),
      signal: t.signal,
    });
    const json = await readJson(res);
    if (!res.ok) throw new AiEngineError(httpErrorRu('Claude', res.status, apiErrorMessage(json, res.status)), res.status);
    if (json?.stop_reason === 'refusal') throw new AiEngineError('Claude отказался обрабатывать этот текст');
    // В ответе могут быть блоки рассуждений (thinking) — берём только текстовые
    const blocks = (json?.content ?? []) as Array<{ type?: string; text?: string }>;
    const text = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .trim();
    if (!text) throw new AiEngineError('Claude вернул пустой ответ');
    const usage = (json?.usage ?? {}) as { input_tokens?: number; output_tokens?: number };
    const inputTokens = usage.input_tokens ?? 0;
    const outputTokens = usage.output_tokens ?? 0;
    return { text, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, costUsd: estimateCostUsd(config.model, inputTokens, outputTokens) };
  } finally {
    t.done();
  }
}

/* ─────────────── Gemini ─────────────── */

async function callGemini(config: AiRuntimeConfig, system: string, user: string, fetchImpl: AiFetch): Promise<AiCallResult> {
  const model = config.model || 'gemini-2.5-flash';
  const t = withTimeout(config.timeoutMs);
  try {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: config.temperature, maxOutputTokens: config.maxTokens },
      }),
      signal: t.signal,
    });
    const json = await readJson(res);
    if (!res.ok) throw new AiEngineError(httpErrorRu('Gemini', res.status, apiErrorMessage(json, res.status)), res.status);
    const parts = ((json?.candidates as Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> | undefined)?.[0]?.content?.parts ?? []);
    const text = parts
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (!text) throw new AiEngineError('Gemini вернул пустой ответ');
    const u = (json?.usageMetadata ?? {}) as { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
    const inputTokens = u.promptTokenCount ?? 0;
    const outputTokens = u.candidatesTokenCount ?? 0;
    return { text, inputTokens, outputTokens, totalTokens: u.totalTokenCount ?? inputTokens + outputTokens, costUsd: estimateCostUsd(model, inputTokens, outputTokens) };
  } finally {
    t.done();
  }
}

/* ─────────────── YandexGPT ─────────────── */

export function buildYandexBody(config: AiRuntimeConfig, system: string, user: string): Record<string, unknown> {
  return {
    modelUri: yandexModelUri(String(config.folderId ?? ''), config.model),
    completionOptions: { stream: false, temperature: Math.min(Math.max(config.temperature, 0), 1), maxTokens: String(config.maxTokens) },
    messages: [
      { role: 'system', text: system },
      { role: 'user', text: user },
    ],
  };
}

async function callYandex(config: AiRuntimeConfig, system: string, user: string, fetchImpl: AiFetch): Promise<AiCallResult> {
  const folder = String(config.folderId ?? '').trim();
  if (!folder) throw new AiEngineError('YandexGPT: не указан ID каталога Yandex Cloud');
  const t = withTimeout(config.timeoutMs);
  try {
    // Ключ API сервисного аккаунта (AQVN…) — «Api-Key», IAM-токен (t1.…) — «Bearer»
    const auth = /^t1\./.test(config.apiKey) ? `Bearer ${config.apiKey}` : `Api-Key ${config.apiKey}`;
    const res = await fetchImpl(YANDEX_URL, {
      method: 'POST',
      headers: { Authorization: auth, 'x-folder-id': folder, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildYandexBody(config, system, user)),
      signal: t.signal,
    });
    const json = await readJson(res);
    if (!res.ok) throw new AiEngineError(httpErrorRu('YandexGPT', res.status, apiErrorMessage(json, res.status)), res.status);
    const result = (json?.result ?? {}) as {
      alternatives?: Array<{ message?: { text?: string } }>;
      usage?: { inputTextTokens?: string | number; completionTokens?: string | number; totalTokens?: string | number };
    };
    const text = String(result.alternatives?.[0]?.message?.text ?? '').trim();
    if (!text) throw new AiEngineError('YandexGPT вернул пустой ответ');
    const inputTokens = Number(result.usage?.inputTextTokens ?? 0) || 0;
    const outputTokens = Number(result.usage?.completionTokens ?? 0) || 0;
    return {
      text,
      inputTokens,
      outputTokens,
      totalTokens: Number(result.usage?.totalTokens ?? 0) || inputTokens + outputTokens,
      costUsd: estimateCostUsd(config.model, inputTokens, outputTokens),
    };
  } finally {
    t.done();
  }
}

/* ─────────────── GigaChat ─────────────── */

const gigaTokens = new Map<string, { token: string; expiresAt: number }>();

export function resetGigaChatTokenCache(): void {
  gigaTokens.clear();
}

async function gigaChatToken(config: AiRuntimeConfig, fetchImpl: AiFetch): Promise<string> {
  const scope = (config.scope || 'GIGACHAT_API_PERS').trim();
  const cacheKey = `${scope}:${config.apiKey.slice(-12)}`;
  const cached = gigaTokens.get(cacheKey);
  if (cached && cached.expiresAt - Date.now() > 60_000) return cached.token;
  const t = withTimeout(Math.min(config.timeoutMs, 20_000));
  try {
    const res = await fetchImpl(GIGACHAT_OAUTH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${config.apiKey}`,
        RqUID: randomUUID(),
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: `scope=${encodeURIComponent(scope)}`,
      signal: t.signal,
    });
    const json = await readJson(res);
    if (!res.ok) throw new AiEngineError(httpErrorRu('GigaChat (вход)', res.status, apiErrorMessage(json, res.status)), res.status);
    const token = String(json?.access_token ?? '');
    if (!token) throw new AiEngineError('GigaChat не выдал токен доступа');
    const expiresAt = Number(json?.expires_at ?? 0) || Date.now() + 25 * 60_000;
    gigaTokens.set(cacheKey, { token, expiresAt });
    return token;
  } finally {
    t.done();
  }
}

async function callGigaChat(config: AiRuntimeConfig, system: string, user: string, fetchImpl: AiFetch): Promise<AiCallResult> {
  const token = await gigaChatToken(config, fetchImpl);
  const t = withTimeout(config.timeoutMs);
  try {
    const res = await fetchImpl(GIGACHAT_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        model: config.model || 'GigaChat-2',
        temperature: config.temperature,
        max_tokens: config.maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: t.signal,
    });
    const json = await readJson(res);
    if (res.status === 401) resetGigaChatTokenCache();
    if (!res.ok) throw new AiEngineError(httpErrorRu('GigaChat', res.status, apiErrorMessage(json, res.status)), res.status);
    const choices = json?.choices as Array<{ message?: { content?: string } }> | undefined;
    const text = String(choices?.[0]?.message?.content ?? '').trim();
    if (!text) throw new AiEngineError('GigaChat вернул пустой ответ');
    const usage = (json?.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    const inputTokens = usage.prompt_tokens ?? 0;
    const outputTokens = usage.completion_tokens ?? 0;
    return { text, inputTokens, outputTokens, totalTokens: usage.total_tokens ?? inputTokens + outputTokens, costUsd: estimateCostUsd(config.model, inputTokens, outputTokens) };
  } finally {
    t.done();
  }
}

/** Один запрос к выбранной нейросети. system — инструкция, user — текст. */
export async function callAiEngine(config: AiRuntimeConfig, system: string, user: string, fetchImpl: AiFetch = fetch): Promise<AiCallResult> {
  if (!config.apiKey) throw new AiEngineError(`${engineLabel(config.provider)}: не задан ключ`);
  return guarded(config.provider, config, () => {
    switch (config.provider) {
      case 'OPENAI':
      case 'OPENROUTER':
        return callOpenAiCompatible(config, system, user, fetchImpl);
      case 'CLAUDE':
        return callClaude(config, system, user, fetchImpl);
      case 'GEMINI':
        return callGemini(config, system, user, fetchImpl);
      case 'YANDEXGPT':
        return callYandex(config, system, user, fetchImpl);
      case 'GIGACHAT':
        return callGigaChat(config, system, user, fetchImpl);
      default:
        throw new AiEngineError(`Неизвестная нейросеть: ${String(config.provider)}`);
    }
  });
}

/** Живой список текстовых моделей OpenRouter (публичный, без ключа). */
export async function fetchOpenRouterModels(fetchImpl: AiFetch = fetch): Promise<Array<{ id: string; name: string; priceIn: number | null; priceOut: number | null }>> {
  const res = await fetchImpl(`${OPENROUTER_URL}/models`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new AiEngineError(httpErrorRu('OpenRouter', res.status, `HTTP ${res.status}`), res.status);
  const json = (await readJson(res)) as { data?: Array<Record<string, unknown>> } | null;
  const out: Array<{ id: string; name: string; priceIn: number | null; priceOut: number | null }> = [];
  for (const m of json?.data ?? []) {
    const id = String(m.id ?? '');
    if (!id) continue;
    const arch = (m.architecture ?? {}) as { output_modalities?: string[] };
    if (Array.isArray(arch.output_modalities) && !arch.output_modalities.includes('text')) continue;
    const pricing = (m.pricing ?? {}) as { prompt?: string; completion?: string };
    const p = (v?: string) => (v != null && Number.isFinite(Number(v)) ? Number(v) * 1_000_000 : null);
    out.push({ id, name: String(m.name ?? id), priceIn: p(pricing.prompt), priceOut: p(pricing.completion) });
  }
  return out;
}
