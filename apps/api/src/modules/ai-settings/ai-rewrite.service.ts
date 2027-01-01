import { Injectable, Logger } from '@nestjs/common';
import { callAiEngine, type AiEngine, type AiFetch, type AiRuntimeConfig } from './ai-engines';
import { makeAiFetch } from '../requests/telegram-proxy';

export type { AiEngine, AiRuntimeConfig } from './ai-engines';

export type RewriteResult = {
  text: string;
  provider: AiEngine;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  durationMs: number;
};

@Injectable()
export class AiRewriteService {
  private readonly log = new Logger(AiRewriteService.name);
  /** Подменяется в тестах. */
  fetchImpl: AiFetch = makeAiFetch();

  async testProvider(config: AiRuntimeConfig) {
    const started = Date.now();
    const result = await callAiEngine({ ...config, maxTokens: Math.min(config.maxTokens, 256) }, config.systemPrompt, 'Тест соединения. Ответь одним словом: OK', this.fetchImpl);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      model: config.model,
      provider: config.provider,
      sample: result.text.slice(0, 100),
      tokens: result.totalTokens,
    };
  }

  /** Рерайт с системной инструкцией из настроек провайдера (старый путь «Переписать нейросетью»). */
  async rewriteNewsText(originalText: string, config: AiRuntimeConfig): Promise<RewriteResult> {
    return this.complete(config, config.systemPrompt, originalText);
  }

  /** Произвольный запрос с повторами: system — инструкция, user — текст. */
  async complete(config: AiRuntimeConfig, system: string, user: string, opts: { maxTokens?: number } = {}): Promise<RewriteResult> {
    const runtime = opts.maxTokens ? { ...config, maxTokens: opts.maxTokens } : config;
    const started = Date.now();
    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= runtime.retryCount; attempt++) {
      try {
        const result = await callAiEngine(runtime, system, user, this.fetchImpl);
        return { ...result, durationMs: Date.now() - started, provider: runtime.provider, model: runtime.model };
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
        this.log.warn(`AI attempt ${attempt + 1}/${runtime.retryCount + 1} failed: ${lastError.message}`);
        // Ключ не подходит или нет денег — повторять бессмысленно
        const status = (lastError as Error & { status?: number }).status;
        if (status === 401 || status === 402 || status === 403 || status === 404) break;
        if (attempt < runtime.retryCount) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
    throw lastError ?? new Error('Нейросеть не ответила');
  }
}
