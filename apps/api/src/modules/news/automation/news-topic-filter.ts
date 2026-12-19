/**
 * Отбор новостей по теме: недвижимость, ипотека, ставка ЦБ, Краснодарский край.
 * Ключевое слово — основы слов через пробел: «ключев ставк» найдёт «ключевую ставку» и «ключевой ставки».
 * Каждая основа должна совпасть с началом слова, основы — подряд идущими словами.
 */
import type { NewsAutomationConfig } from './news-automation.config';

export interface TopicCandidate {
  title: string;
  body?: string | null;
}

export interface TopicVerdict {
  ok: boolean;
  /** Чем больше совпадений, тем выше в очереди. */
  score: number;
  topic: string[];
  region: string[];
  federal: string[];
  excluded: string[];
  /** Почему пропущена — для журнала в админке. */
  reason: string | null;
}

/** Нижний регистр, ё→е, без тегов и пунктуации, одиночные пробелы. */
export function normalizeForMatch(s: string): string {
  return ` ${s
    .replace(/<[^>]+>/g, ' ')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/&[a-z#0-9]+;/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

const cache = new Map<string, RegExp>();

function keywordRegex(keyword: string): RegExp | null {
  const k = normalizeForMatch(keyword).trim();
  if (!k) return null;
  let re = cache.get(k);
  if (!re) {
    const parts = k.split(' ').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    re = new RegExp(`\\s${parts.join('[\\p{L}\\p{N}]*\\s')}`, 'u');
    if (cache.size > 2000) cache.clear();
    cache.set(k, re);
  }
  return re;
}

export function matchKeywords(normalizedText: string, keywords: string[]): string[] {
  const out: string[] = [];
  for (const kw of keywords) {
    const re = keywordRegex(kw);
    if (re && re.test(normalizedText)) out.push(kw);
  }
  return out;
}

export function classifyNews(item: TopicCandidate, config: Pick<NewsAutomationConfig, 'topicKeywords' | 'regionKeywords' | 'federalKeywords' | 'excludeKeywords' | 'requireRegion'>): TopicVerdict {
  const title = normalizeForMatch(item.title ?? '');
  const text = normalizeForMatch(`${item.title ?? ''} ${(item.body ?? '').slice(0, 20_000)}`);
  const excluded = matchKeywords(text, config.excludeKeywords);
  const topic = matchKeywords(text, config.topicKeywords);
  const region = matchKeywords(text, config.regionKeywords);
  const federal = matchKeywords(text, config.federalKeywords);
  // Совпадение в заголовке весит больше, чем в тексте
  const titleHits = matchKeywords(title, [...config.topicKeywords, ...config.federalKeywords]).length + matchKeywords(title, config.regionKeywords).length;
  const score = topic.length + region.length * 2 + federal.length * 2 + titleHits * 3;

  const base = { score, topic, region, federal, excluded };
  if (excluded.length) return { ...base, ok: false, reason: `стоп-слово: ${excluded[0]}` };
  if (!topic.length && !federal.length) return { ...base, ok: false, reason: 'не про недвижимость и ипотеку' };
  if (config.requireRegion && !region.length && !federal.length) return { ...base, ok: false, reason: 'не про Краснодарский край' };
  return { ...base, ok: true, reason: null };
}
