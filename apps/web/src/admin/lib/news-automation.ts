/** Типы и подсказки мастера «Автоматизация новостей» (API: /admin/news/automation). */
import type { CrosspostStatus } from './news-crosspost';

export type AiEngineId = 'OPENROUTER' | 'YANDEXGPT' | 'GIGACHAT' | 'OPENAI' | 'CLAUDE' | 'GEMINI';

export type EngineState = {
  engine: AiEngineId;
  label: string;
  keySet: boolean;
  keyMasked: string | null;
  model: string | null;
  availableModels: string[];
  folderId?: string | null;
  scope?: string | null;
  baseUrl?: string | null;
};

export type NewsConfig = {
  enabled: boolean;
  mode: 'moderation' | 'auto';
  sources: Array<{ url: string; name: string; enabled: boolean }>;
  topicKeywords: string[];
  regionKeywords: string[];
  federalKeywords: string[];
  requireRegion: boolean;
  excludeKeywords: string[];
  style: { tone: 'neutral' | 'friendly' | 'expert'; length: 'short' | 'medium' | 'long'; instructions: string; addAdvice: boolean };
  channels: { adaptWithAi: boolean; zenDraft: boolean };
  schedule: { intervalHours: number; fromHour: number; toHour: number; maxPerRun: number; maxAgeHours: number };
  regionId: number | null;
};

export type AutomationOverview = {
  config: NewsConfig;
  state: {
    lastRunAt: string | null;
    lastResult: { ok: boolean; checked: number; matched: number; created: number; published: number; errors: string[] } | null;
  };
  ai: { activeEngine: AiEngineId | null; engines: EngineState[] };
  channels: CrosspostStatus & { values: { tgChatId: string; maxChatId: string; vkGroupId: string } };
  counts: { drafts: number; published: number };
  schedulerEnabled: boolean;
};

/** Где взять ключ: без этого первый шаг не пройти. */
export const ENGINE_HELP: Record<AiEngineId, string> = {
  OPENROUTER: 'Одна регистрация и один ключ для разных нейросетей. Ключ: openrouter.ai → Keys.',
  YANDEXGPT: 'Оплата в рублях. Нужны API-ключ сервисного аккаунта и ID каталога из Yandex Cloud.',
  GIGACHAT: 'Нейросеть Сбера. Нужен «Авторизационный ключ» из кабинета developers.sber.ru. На сервере должен стоять сертификат Минцифры.',
  OPENAI: 'Ключ: platform.openai.com. Если сервер в России, понадобится адрес прокси.',
  CLAUDE: 'Ключ: console.anthropic.com. Из России доступ может быть закрыт.',
  GEMINI: 'Ключ: aistudio.google.com. Из России доступ может быть закрыт.',
};

export const keywordsToText = (list: string[]) => list.join(', ');
export const textToKeywords = (text: string) => [...new Set(text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean))];

/** Чего не хватает, чтобы автоматизация заработала. Пусто — можно включать. */
export function automationBlockers(o: Pick<AutomationOverview, 'config' | 'ai' | 'schedulerEnabled'>): string[] {
  const out: string[] = [];
  const engine = o.ai.engines.find((e) => e.engine === o.ai.activeEngine);
  if (!engine) out.push('Выберите нейросеть (шаг 1).');
  else if (!engine.keySet) out.push(`Добавьте ключ ${engine.label} (шаг 1).`);
  else if (engine.engine === 'YANDEXGPT' && !engine.folderId) out.push('Укажите ID каталога Yandex Cloud (шаг 1).');
  if (!o.config.sources.some((s) => s.enabled)) out.push('Включите хотя бы один источник (шаг 2).');
  if (!o.schedulerEnabled) out.push('Расписание отключено на сервере (NEWS_AUTOMATION_DISABLE). Запуск вручную работает.');
  return out;
}

/** Строка «что было в прошлый раз». */
export function lastRunText(state: AutomationOverview['state']): string {
  if (!state.lastRunAt || !state.lastResult) return 'Ещё не запускалась.';
  const at = new Date(state.lastRunAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const r = state.lastResult;
  return `${at} по Москве. Просмотрено: ${r.checked}, подошло: ${r.matched}, написано: ${r.created}, опубликовано: ${r.published}.`;
}
