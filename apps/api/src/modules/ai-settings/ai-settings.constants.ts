export const DEFAULT_NEWS_SYSTEM_PROMPT = `Ты редактор новостей по недвижимости.
Перепиши новость своими словами.
Сохрани факты.
Убери рекламный тон.
Сделай текст читаемым и нейтральным.
Верни только готовый текст без пояснений.`;

/**
 * Модели по провайдерам (декабрь 2026). Первая в списке — по умолчанию.
 * OpenRouter — основной вариант: один ключ, оплата из РФ, доступ к моделям Google/OpenAI/Anthropic.
 * Список OpenRouter можно обновить «вживую» кнопкой в админке (GET openrouter.ai/api/v1/models).
 */
export const AI_PROVIDER_MODELS: Record<string, string[]> = {
  OPENROUTER: [
    'google/gemini-2.5-flash',
    'google/gemini-2.5-pro',
    'openai/gpt-4.1-mini',
    'openai/gpt-5-mini',
    'anthropic/claude-sonnet-4.5',
    'deepseek/deepseek-chat',
  ],
  OPENAI: ['gpt-4.1-mini', 'gpt-5-mini', 'gpt-4.1', 'gpt-5'],
  GEMINI: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'],
  CLAUDE: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  /** YandexGPT (Yandex AI Studio): имя модели без префикса; адрес собирается как gpt://<каталог>/<модель>. */
  YANDEXGPT: ['yandexgpt/latest', 'yandexgpt-lite/latest'],
  /** GigaChat (Сбер). */
  GIGACHAT: ['GigaChat-2', 'GigaChat-2-Pro', 'GigaChat-2-Max'],
};

/** DALL-E models for news cover generation (OpenAI Images API). */
export const DALL_E_IMAGE_MODELS = ['dall-e-3', 'dall-e-2'] as const;

export const DALL_E_IMAGE_SIZES: Record<(typeof DALL_E_IMAGE_MODELS)[number], string[]> = {
  'dall-e-3': ['1024x1024', '1792x1024', '1024x1792'],
  'dall-e-2': ['256x256', '512x512', '1024x1024'],
};

export const DEFAULT_IMAGE_MODEL = 'dall-e-3';
export const DEFAULT_IMAGE_SIZE = '1792x1024';
export const DEFAULT_IMAGE_TIMEOUT_MS = 120_000;
