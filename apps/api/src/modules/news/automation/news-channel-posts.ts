/**
 * Тексты новости под каналы: короткий для Telegram и MAX, подлиннее для ВКонтакте, с хэштегами и ссылкой на сайт.
 * Нейросеть пишет текст; если её нет или ответ плохой — собираем пост из анонса без неё.
 */
import { extractJsonObject, BRAND } from './news-ai-article';
import { truncateText } from '../news-crosspost.util';

export interface ChannelTexts {
  /** Telegram и MAX: 2–4 предложения. */
  short: string;
  /** ВКонтакте: 1–3 абзаца. */
  long: string;
  hashtags: string[];
  /** true — написано нейросетью. */
  byAi: boolean;
}

export const BRAND_HASHTAG = '#ЮжныйАкцент';
export const DEFAULT_HASHTAGS = ['#недвижимость', '#Краснодар', BRAND_HASHTAG];

export const SHORT_MAX = 600;
export const LONG_MAX = 1500;

export function buildChannelSystemPrompt(): string {
  return [
    `Ты ведёшь соцсети агентства недвижимости «${BRAND}» (Краснодарский край).`,
    'По готовой новости с сайта напиши два поста. Факты, цифры и даты — строго как в новости, ничего не добавляй.',
    `short — для Telegram и MAX: 2–4 коротких предложения, до ${SHORT_MAX - 100} знаков, главное в первом предложении.`,
    `long — для ВКонтакте: 1–3 абзаца, до ${LONG_MAX - 200} знаков, простым языком.`,
    'Без ссылок (ссылку на сайт добавим сами), без эмодзи в начале каждой строки, без восклицательных знаков подряд.',
    `hashtags — 3–5 хэштегов на русском по теме (город, ипотека, новостройки и т. п.), последним — ${BRAND_HASHTAG}.`,
    'Ответ — строго JSON без пояснений: {"short": "…", "long": "…", "hashtags": ["#…"]}',
  ].join('\n');
}

export function buildChannelUserPrompt(input: { title: string; text: string }): string {
  return `Заголовок: ${input.title}\n\nТекст новости:\n${truncateText(input.text, 6000)}`;
}

/** «#Новостройки Кубани» → «#НовостройкиКубани»; только буквы, цифры и «_». */
export function normalizeHashtag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const body = raw
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}_ ]+/gu, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1)))
    .join('');
  if (body.length < 2 || body.length > 40 || /^\d+$/.test(body)) return null;
  return `#${body}`;
}

export function normalizeHashtags(list: unknown, max = 5): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(list) ? list : []) {
    const tag = normalizeHashtag(raw);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  if (!seen.has(BRAND_HASHTAG.toLowerCase())) out.push(BRAND_HASHTAG);
  // бренд всегда остаётся последним, лишние темы отрезаем
  const brandless = out.filter((t) => t !== BRAND_HASHTAG).slice(0, max - 1);
  return [...brandless, BRAND_HASHTAG];
}

/** Убирает ссылки и лишние пробелы из текста поста (ссылку на сайт ставим сами). */
function cleanPostText(s: unknown, max: number): string {
  if (typeof s !== 'string') return '';
  const t = s
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncateText(t, max);
}

export function parseChannelTexts(aiText: string): ChannelTexts | null {
  const json = extractJsonObject(aiText);
  if (!json) return null;
  const short = cleanPostText(json.short, SHORT_MAX);
  const long = cleanPostText(json.long, LONG_MAX) || short;
  if (short.length < 40) return null;
  return { short, long, hashtags: normalizeHashtags(json.hashtags), byAi: true };
}

/** Без нейросети: анонс новости + теги статьи. */
export function fallbackChannelTexts(summary: string, tags: string[] = []): ChannelTexts {
  const fromTags = tags.map((t) => normalizeHashtag(t)).filter((t): t is string => Boolean(t));
  return {
    short: truncateText(summary, SHORT_MAX),
    long: truncateText(summary, LONG_MAX),
    hashtags: normalizeHashtags(fromTags.length ? fromTags : DEFAULT_HASHTAGS),
    byAi: false,
  };
}

/** Пост ВКонтакте — обычный текст: заголовок, текст, хэштеги, ссылка. */
export function buildVkPostText(input: { title: string; text: string; hashtags: string[]; url: string | null }): string {
  const parts = [input.title.replace(/\s+/g, ' ').trim(), input.text.trim()];
  if (input.hashtags.length) parts.push(input.hashtags.join(' '));
  if (input.url) parts.push(`Подробнее на сайте: ${input.url}`);
  return parts.filter(Boolean).join('\n\n');
}
