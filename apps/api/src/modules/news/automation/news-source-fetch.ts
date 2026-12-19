/**
 * Загрузка лент-источников и полного текста статьи.
 * Ограничения: только http(s) на публичные адреса, таймаут, не больше 5 МБ ответа.
 */
import { parseFeedXml, type ParsedNewsItem } from '../news-rss.parser';
import { newsHtmlToPlain } from '../news-crosspost.util';
import { normalizeSourceUrl } from './news-automation.config';

export type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;

const UA = 'Mozilla/5.0 (compatible; YuzhnyAkcentNewsBot/1.0; +https://www.ugakcent.ru)';
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class SourceFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceFetchError';
  }
}

async function readLimited(res: Response): Promise<string> {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) throw new SourceFetchError('ответ слишком большой');
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) throw new SourceFetchError('ответ слишком большой');
  const type = res.headers.get('content-type') ?? '';
  const charset = /charset=([\w-]+)/i.exec(type)?.[1]?.toLowerCase();
  const head = new TextDecoder('ascii').decode(buf.slice(0, 200));
  const xmlCharset = /encoding=["']([\w-]+)["']/i.exec(head)?.[1]?.toLowerCase();
  const enc = charset || xmlCharset || 'utf-8';
  try {
    return new TextDecoder(enc === 'windows-1251' || enc === 'cp1251' ? 'windows-1251' : enc).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export async function fetchText(url: string, fetchImpl: HttpFetch, timeoutMs = 20_000): Promise<string> {
  let safe = normalizeSourceUrl(url);
  if (!safe) throw new SourceFetchError('адрес не подходит (нужен публичный http/https)');
  const signal = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    for (let hop = 0; ; hop++) {
      res = await fetchImpl(safe, {
        headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5' },
        redirect: 'manual',
        signal,
      });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) break;
      // Каждый переход проверяем заново: источник не должен увести сервер на внутренний адрес
      safe = URL.canParse(location, safe) ? normalizeSourceUrl(new URL(location, safe).toString()) : null;
      if (!safe) throw new SourceFetchError('сайт перенаправляет на недопустимый адрес');
      if (hop >= MAX_REDIRECTS) throw new SourceFetchError('слишком много перенаправлений');
    }
  } catch (e) {
    if (e instanceof SourceFetchError) throw e;
    const name = e instanceof Error ? e.name : '';
    throw new SourceFetchError(name === 'TimeoutError' || name === 'AbortError' ? 'сайт не ответил вовремя' : 'нет связи с сайтом');
  }
  if (!res.ok) throw new SourceFetchError(res.status === 404 ? 'лента не найдена (404)' : `сайт ответил ошибкой ${res.status}`);
  return readLimited(res);
}

export async function fetchFeedItems(url: string, fetchImpl: HttpFetch): Promise<ParsedNewsItem[]> {
  const xml = await fetchText(url, fetchImpl);
  let items: ParsedNewsItem[];
  try {
    items = parseFeedXml(xml);
  } catch {
    throw new SourceFetchError('это не RSS/Atom-лента');
  }
  if (!items.length && !/<(rss|feed)\b/i.test(xml.slice(0, 3000))) throw new SourceFetchError('это не RSS/Atom-лента');
  return items;
}

/**
 * Основной текст статьи со страницы: абзацы внутри <article> (или всей страницы),
 * без меню, подвалов и коротких подписей. Нужен, когда в ленте только анонс.
 */
export function extractArticleText(html: string): string {
  const cleaned = html
    .replace(/<(script|style|noscript|svg|header|footer|nav|aside|form|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const article = /<article[^>]*>([\s\S]*?)<\/article>/i.exec(cleaned)?.[1] ?? cleaned;
  const paragraphs: string[] = [];
  const re = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(article))) {
    const text = newsHtmlToPlain(m[1]).replace(/\s+/g, ' ').trim();
    if (text.length >= 60 && !/cookie|подпис(ывайтесь|аться)|©|все права защищены/i.test(text)) paragraphs.push(text);
    if (paragraphs.join(' ').length > 15_000) break;
  }
  return paragraphs.join('\n\n');
}
