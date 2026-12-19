/**
 * Переписывание новости нейросетью: инструкция, разбор ответа, сборка HTML для сайта.
 * Ответ нейросети — недоверенный текст: всё экранируется, ссылки только на первоисточник.
 */
import { escapeHtml, newsHtmlToPlain, truncateText } from '../news-crosspost.util';
import type { NewsAutomationConfig } from './news-automation.config';

export const BRAND = 'Южный акцент';

export interface SourceNewsItem {
  title: string;
  body: string | null;
  sourceUrl: string;
  sourceName: string;
  publishedAt: Date | null;
  imageUrl?: string | null;
}

export interface GeneratedArticle {
  /** Нейросеть считает новость подходящей для сайта агентства. */
  relevant: boolean;
  title: string;
  lead: string;
  paragraphs: string[];
  advice: string;
  seoTitle: string;
  seoDescription: string;
  tags: string[];
}

const LENGTH_HINT: Record<NewsAutomationConfig['style']['length'], string> = {
  short: '600–900 знаков, 2–3 абзаца',
  medium: '1200–1800 знаков, 3–5 абзацев',
  long: '2000–3000 знаков, 5–7 абзацев',
};

const TONE_HINT: Record<NewsAutomationConfig['style']['tone'], string> = {
  neutral: 'нейтральный, деловой, как в хорошем новостном издании',
  friendly: 'простой и дружелюбный, без канцелярита, как объяснил бы опытный риелтор знакомому',
  expert: 'экспертный, с аккуратными пояснениями терминов, без воды',
};

export function buildArticleSystemPrompt(style: NewsAutomationConfig['style']): string {
  return [
    `Ты — редактор новостей агентства недвижимости «${BRAND}» (Краснодарский край: Краснодар, Анапа, Новороссийск, Геленджик, Сочи, Майкоп).`,
    'Тебе дают новость из другого источника. Напиши по ней собственную заметку для сайта агентства.',
    '',
    'Правила:',
    '1. Пиши своими словами, не копируй фразы источника дольше 5–6 слов подряд. Текст должен быть уникальным.',
    '2. Сохрани все факты точно: цифры, проценты, даты, суммы, названия, имена, должности. Ничего не выдумывай — ни фактов, ни цитат, ни прогнозов, которых нет в источнике.',
    '3. Если в источнике есть прямая цитата, можно передать её смысл своими словами со ссылкой на автора.',
    '4. Без рекламы, без восклицательных знаков, без кликбейта и эмодзи. Пиши по-русски, грамотно, «ё» не обязательна.',
    `5. Объём основного текста: ${LENGTH_HINT[style.length]}. Тон: ${TONE_HINT[style.tone]}.`,
    style.addAdvice
      ? `6. В поле advice — 1–2 предложения: что эта новость значит для тех, кто покупает или продаёт жильё в Краснодарском крае. Только выводы, которые прямо следуют из фактов. Можно мягко предложить консультацию специалистов «${BRAND}».`
      : '6. Поле advice оставь пустой строкой.',
    '7. Если новость не про недвижимость, жильё, ипотеку, ставки, строительство или земельные участки — верни relevant: false.',
    style.instructions.trim() ? `8. Пожелания редакции: ${style.instructions.trim()}` : '',
    '',
    'Ответ — строго один JSON-объект без пояснений и без markdown:',
    '{"relevant": true, "title": "заголовок до 90 знаков", "lead": "одно-два предложения — главное", "paragraphs": ["абзац", "абзац"], "advice": "…", "seoTitle": "до 60 знаков", "seoDescription": "до 160 знаков", "tags": ["3–5 тегов строчными буквами"]}',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

export function buildArticleUserPrompt(item: SourceNewsItem): string {
  const date = item.publishedAt ? item.publishedAt.toISOString().slice(0, 10) : 'не указана';
  const text = truncateText(newsHtmlToPlain(item.body) || item.title, 12_000);
  return [`Источник: ${item.sourceName}`, `Дата: ${date}`, `Заголовок: ${item.title}`, '', 'Текст:', text].join('\n');
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** Вырезает JSON-объект из ответа (модели иногда оборачивают его в ```json или добавляют фразу). */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/i, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(cleaned.slice(start, end + 1));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Ответ нейросети → статья. Если JSON не пришёл, берём текст: первая строка — заголовок. */
export function parseArticleResponse(text: string, fallbackTitle: string): GeneratedArticle {
  const json = extractJsonObject(text);
  if (json) {
    const paragraphs = (Array.isArray(json.paragraphs) ? json.paragraphs : typeof json.body === 'string' ? String(json.body).split(/\n{2,}/) : [])
      .map((p) => str(p, 2000))
      .filter(Boolean)
      .slice(0, 12);
    const title = str(json.title, 200) || fallbackTitle;
    const lead = str(json.lead, 600);
    const tags = (Array.isArray(json.tags) ? json.tags : [])
      .map((t) => str(t, 40).toLowerCase().replace(/^#/, ''))
      .filter((t) => t.length >= 2)
      .slice(0, 6);
    return {
      relevant: json.relevant !== false,
      title,
      lead,
      paragraphs,
      advice: str(json.advice, 600),
      seoTitle: str(json.seoTitle, 70) || truncateText(title, 70),
      seoDescription: str(json.seoDescription, 200) || truncateText(lead || paragraphs[0] || title, 160),
      tags,
    };
  }
  const lines = text
    .replace(/\r/g, '')
    .split(/\n{2,}|\n/)
    .map((l) => l.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim())
    .filter(Boolean);
  const title = lines.length > 1 && lines[0].length <= 200 ? lines.shift()! : fallbackTitle;
  return {
    relevant: true,
    title,
    lead: '',
    paragraphs: lines.slice(0, 12),
    advice: '',
    seoTitle: truncateText(title, 70),
    seoDescription: truncateText(lines[0] ?? title, 160),
    tags: [],
  };
}

export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Статья → HTML для сайта: абзацы, вывод для покупателя и ссылка на первоисточник. */
export function articleToHtml(article: GeneratedArticle, source: { url: string; name: string }): string {
  const parts: string[] = [];
  if (article.lead) parts.push(`<p><strong>${escapeHtml(article.lead)}</strong></p>`);
  for (const p of article.paragraphs) parts.push(`<p>${escapeHtml(p)}</p>`);
  if (article.advice) {
    parts.push('<h2>Что это значит для покупателя</h2>');
    parts.push(`<p>${escapeHtml(article.advice)}</p>`);
  }
  const name = source.name || sourceHost(source.url);
  if (source.url && /^https?:\/\//i.test(source.url)) {
    const href = escapeHtml(source.url);
    parts.push(`<p>Источник: <a href="${href}" target="_blank" rel="nofollow noopener noreferrer">${escapeHtml(name || 'первоисточник')}</a></p>`);
  }
  return parts.join('\n');
}

/** Простая проверка, что факты не потерялись: все числа из заголовка источника есть в статье. */
export function missingNumbers(sourceTitle: string, article: GeneratedArticle): string[] {
  const nums = (sourceTitle.match(/\d+(?:[.,]\d+)?/g) ?? []).filter((n) => n.length >= 2 || /[.,]/.test(n));
  const text = [article.title, article.lead, ...article.paragraphs].join(' ').replace(/(\d)\s+(?=\d{3}\b)/g, '$1');
  return nums.filter((n) => !text.includes(n) && !text.includes(n.replace(',', '.')) && !text.includes(n.replace('.', ',')));
}

export function isUsableArticle(a: GeneratedArticle): boolean {
  const plain = [a.lead, ...a.paragraphs].join(' ');
  return a.title.length >= 10 && plain.length >= 300;
}

