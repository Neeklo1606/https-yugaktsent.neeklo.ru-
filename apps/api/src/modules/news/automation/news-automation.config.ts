/**
 * Настройки автоматизации новостей (мастер «Новости: автоматизация»).
 * Хранятся одним JSON в site_settings (ключ news_automation_config) — без новой миграции.
 * Здесь только разбор и проверка значений: всё, что пришло из админки или из базы,
 * приводится к безопасному виду (длины, количество, диапазоны).
 */

export const NEWS_AUTOMATION_CONFIG_KEY = 'news_automation_config';
export const NEWS_AUTOMATION_STATE_KEY = 'news_automation_state';
export const NEWS_AUTOMATION_GROUP = 'news_automation';

export type NewsAutomationMode = 'moderation' | 'auto';
export type NewsTone = 'neutral' | 'friendly' | 'expert';
export type NewsLength = 'short' | 'medium' | 'long';

export interface NewsSource {
  url: string;
  name: string;
  enabled: boolean;
}

export interface NewsAutomationConfig {
  /** Запускать по расписанию. Кнопка «Сгенерировать сейчас» работает и при выключенном. */
  enabled: boolean;
  /** moderation — черновик ждёт проверки; auto — сразу на сайт и в каналы. */
  mode: NewsAutomationMode;
  sources: NewsSource[];
  /** О чём новости: хотя бы одно слово должно встретиться. */
  topicKeywords: string[];
  /** География: Краснодарский край и города. */
  regionKeywords: string[];
  /** Общероссийские темы, которые важны и без упоминания региона (ставка ЦБ, ипотечные программы). */
  federalKeywords: string[];
  /** Если включено — тема + регион, либо общероссийская тема. Иначе достаточно темы. */
  requireRegion: boolean;
  /** Такие новости пропускаем. */
  excludeKeywords: string[];
  style: {
    tone: NewsTone;
    length: NewsLength;
    /** Свои пожелания к тексту. */
    instructions: string;
    /** Абзац «что это значит для покупателя» + приглашение на консультацию. */
    addAdvice: boolean;
  };
  channels: {
    /** Отдельный короткий текст с хэштегами для Telegram, MAX и ВКонтакте. */
    adaptWithAi: boolean;
    /** Дзен забирает новости из RSS черновиками — редактор публикует их вручную. */
    zenDraft: boolean;
  };
  schedule: {
    /** Раз в сколько часов проверять источники. */
    intervalHours: number;
    /** Окно публикации по Москве, часы [fromHour; toHour). */
    fromHour: number;
    toHour: number;
    /** Сколько новостей максимум за один запуск. */
    maxPerRun: number;
    /** Не старше стольких часов. */
    maxAgeHours: number;
  };
  /** Город для новостей (feed_regions.id), необязательно. */
  regionId: number | null;
}

export interface NewsAutomationState {
  lastRunAt: string | null;
  lastResult: {
    ok: boolean;
    checked: number;
    matched: number;
    created: number;
    published: number;
    errors: string[];
    finishedAt: string;
  } | null;
  /** Ссылки, которые нейросеть сочла неподходящими, — чтобы не тратить на них запросы повторно. */
  rejected: string[];
}

export const DEFAULT_NEWS_SOURCES: NewsSource[] = [
  { url: 'https://realty.ria.ru/export/rss2/index.xml', name: 'РИА Недвижимость', enabled: true },
  { url: 'https://www.cbr.ru/rss/eventrss', name: 'Банк России — события', enabled: true },
  { url: 'https://kubnews.ru/rss/', name: 'Кубанские новости', enabled: true },
  { url: 'https://93.ru/rss/', name: '93.ru — Краснодар', enabled: true },
  { url: 'https://www.interfax.ru/rss.asp', name: 'Интерфакс', enabled: false },
];

export const DEFAULT_TOPIC_KEYWORDS = [
  'недвижимост',
  'жиль',
  'жилой',
  'жилищн',
  'квартир',
  'новостройк',
  'застройщик',
  'девелопер',
  'ипотек',
  'ключев ставк',
  'ключевую ставку',
  'ставк цб',
  'эскроу',
  'долев',
  'жилой комплекс',
  'земельн участ',
  'участок ижс',
  'ижс',
  'аренд жиль',
  'вторичн рын',
  'первичн рын',
  'ввод жиль',
  'стройк',
  'росреестр',
  'материнск капитал',
];

export const DEFAULT_REGION_KEYWORDS = [
  'краснодар',
  'кубан',
  'краснодарск кра',
  'анап',
  'новороссийск',
  'геленджик',
  'сочи',
  'майкоп',
  'адыге',
  'туапсе',
  'темрюк',
  'ейск',
  'армавир',
  'горячий ключ',
  'юг росси',
  'черноморск побереж',
];

export const DEFAULT_FEDERAL_KEYWORDS = [
  'ключев ставк',
  'ключевую ставку',
  'семейн ипотек',
  'льготн ипотек',
  'ипотечн ставк',
  'ипотечн программ',
  'ипотечн кредит',
  'рыночн ипотек',
  'дом.рф',
  'эскроу',
];

export const DEFAULT_EXCLUDE_KEYWORDS = [
  'дтп',
  'погиб',
  'убийств',
  'мошенни',
  'футбол',
  'хоккей',
  'гороскоп',
  'erid',
];

export const DEFAULT_NEWS_AUTOMATION_CONFIG: NewsAutomationConfig = {
  enabled: false,
  mode: 'moderation',
  sources: DEFAULT_NEWS_SOURCES,
  topicKeywords: DEFAULT_TOPIC_KEYWORDS,
  regionKeywords: DEFAULT_REGION_KEYWORDS,
  federalKeywords: DEFAULT_FEDERAL_KEYWORDS,
  requireRegion: true,
  excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
  style: { tone: 'neutral', length: 'medium', instructions: '', addAdvice: true },
  channels: { adaptWithAi: true, zenDraft: false },
  schedule: { intervalHours: 6, fromHour: 9, toHour: 21, maxPerRun: 2, maxAgeHours: 72 },
  regionId: null,
};

const MAX_SOURCES = 20;
const MAX_KEYWORDS = 80;

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function bool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === '1' || v === 1) return true;
  if (v === 'false' || v === '0' || v === 0) return false;
  return fallback;
}

/** Ключевые слова: строки или текст через запятую/перенос; нижний регистр, без дублей. */
export function normalizeKeywords(v: unknown, fallback: string[]): string[] {
  let list: unknown[];
  if (Array.isArray(v)) list = v;
  else if (typeof v === 'string') list = v.split(/[,\n;]+/);
  else return [...fallback];
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const k = raw.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (k.length >= 2 && !out.includes(k)) out.push(k);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

/** Адрес ленты: только http(s), без учётных данных и локальных адресов. */
export function normalizeSourceUrl(raw: unknown): string | null {
  let s = String(raw ?? '').trim();
  if (!s || s.length > 500) return null;
  // «kubnews.ru/rss/» без https:// — частая ошибка при вставке адреса
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '[::1]' ||
    /^\[(fc|fd|fe80|::ffff:)/i.test(host) ||
    !host.includes('.')
  ) {
    return null;
  }
  return u.toString();
}

export function normalizeSources(v: unknown): NewsSource[] {
  if (!Array.isArray(v)) return DEFAULT_NEWS_SOURCES.map((s) => ({ ...s }));
  const out: NewsSource[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const url = normalizeSourceUrl(r.url);
    if (!url || out.some((s) => s.url === url)) continue;
    const name = String(r.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || new URL(url).hostname.replace(/^www\./, '');
    out.push({ url, name, enabled: bool(r.enabled, true) });
    if (out.length >= MAX_SOURCES) break;
  }
  return out;
}

/** Любое значение (из базы или из админки) → полный корректный конфиг. */
export function normalizeNewsAutomationConfig(input: unknown, base: NewsAutomationConfig = DEFAULT_NEWS_AUTOMATION_CONFIG): NewsAutomationConfig {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const style = v.style && typeof v.style === 'object' ? (v.style as Record<string, unknown>) : {};
  const channels = v.channels && typeof v.channels === 'object' ? (v.channels as Record<string, unknown>) : {};
  const schedule = v.schedule && typeof v.schedule === 'object' ? (v.schedule as Record<string, unknown>) : {};
  const tone = ['neutral', 'friendly', 'expert'].includes(String(style.tone)) ? (style.tone as NewsTone) : base.style.tone;
  const length = ['short', 'medium', 'long'].includes(String(style.length)) ? (style.length as NewsLength) : base.style.length;
  const fromHour = clampInt(schedule.fromHour, 0, 23, base.schedule.fromHour);
  let toHour = clampInt(schedule.toHour, 1, 24, base.schedule.toHour);
  if (toHour <= fromHour) toHour = Math.min(24, fromHour + 1);
  const regionIdRaw = v.regionId;
  const regionId = regionIdRaw == null || regionIdRaw === '' ? null : clampInt(regionIdRaw, 1, 2_000_000_000, 0) || null;
  return {
    enabled: bool(v.enabled, base.enabled),
    mode: v.mode === 'auto' || v.mode === 'moderation' ? v.mode : base.mode,
    sources: v.sources === undefined ? base.sources.map((s) => ({ ...s })) : normalizeSources(v.sources),
    topicKeywords: v.topicKeywords === undefined ? [...base.topicKeywords] : normalizeKeywords(v.topicKeywords, base.topicKeywords),
    regionKeywords: v.regionKeywords === undefined ? [...base.regionKeywords] : normalizeKeywords(v.regionKeywords, base.regionKeywords),
    federalKeywords: v.federalKeywords === undefined ? [...base.federalKeywords] : normalizeKeywords(v.federalKeywords, base.federalKeywords),
    requireRegion: bool(v.requireRegion, base.requireRegion),
    excludeKeywords: v.excludeKeywords === undefined ? [...base.excludeKeywords] : normalizeKeywords(v.excludeKeywords, base.excludeKeywords),
    style: {
      tone,
      length,
      instructions: String(style.instructions ?? base.style.instructions ?? '').slice(0, 1500),
      addAdvice: bool(style.addAdvice, base.style.addAdvice),
    },
    channels: {
      adaptWithAi: bool(channels.adaptWithAi, base.channels.adaptWithAi),
      zenDraft: bool(channels.zenDraft, base.channels.zenDraft),
    },
    schedule: {
      intervalHours: clampInt(schedule.intervalHours, 1, 48, base.schedule.intervalHours),
      fromHour,
      toHour,
      maxPerRun: clampInt(schedule.maxPerRun, 1, 10, base.schedule.maxPerRun),
      maxAgeHours: clampInt(schedule.maxAgeHours, 6, 24 * 14, base.schedule.maxAgeHours),
    },
    regionId,
  };
}

export function parseStoredConfig(raw: string | null | undefined): NewsAutomationConfig {
  if (!raw?.trim()) return normalizeNewsAutomationConfig({});
  try {
    return normalizeNewsAutomationConfig(JSON.parse(raw));
  } catch {
    return normalizeNewsAutomationConfig({});
  }
}

export function parseStoredState(raw: string | null | undefined): NewsAutomationState {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<NewsAutomationState>) : {};
    return {
      lastRunAt: typeof v.lastRunAt === 'string' ? v.lastRunAt : null,
      lastResult: v.lastResult ?? null,
      rejected: Array.isArray(v.rejected) ? v.rejected.filter((x): x is string => typeof x === 'string').slice(-300) : [],
    };
  } catch {
    return { lastRunAt: null, lastResult: null, rejected: [] };
  }
}

/** Час по Москве (сервер может жить в UTC). */
export function moscowHour(now: Date): number {
  return (now.getUTCHours() + 3) % 24;
}

/** Пора ли запускать по расписанию. */
export function isRunDue(config: NewsAutomationConfig, state: NewsAutomationState, now: Date): boolean {
  if (!config.enabled) return false;
  const h = moscowHour(now);
  if (h < config.schedule.fromHour || h >= config.schedule.toHour) return false;
  if (!state.lastRunAt) return true;
  const last = Date.parse(state.lastRunAt);
  if (!Number.isFinite(last)) return true;
  // Небольшой запас, чтобы проверка раз в 10 минут не сдвигала запуск на целый интервал
  return now.getTime() - last >= config.schedule.intervalHours * 3_600_000 - 5 * 60_000;
}
