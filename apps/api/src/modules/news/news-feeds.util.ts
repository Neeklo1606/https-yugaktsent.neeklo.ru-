/**
 * Ленты новостей для поисковиков и площадок:
 * - RSS для Дзена (/api/v1/news/zen.rss): полный текст в content:encoded, обложка в enclosure, рубрика;
 * - sitemap новостей (/api/v1/news/sitemap.xml): все опубликованные новости с датой изменения — для Яндекса и Google;
 *   свежие (до 2 суток) помечены news:news — так Google News находит новые заметки.
 * Только чистые функции — проверяются юнит-тестами.
 */
import { absoluteImageUrl, escapeHtml, imageMimeType, newsHtmlToPlain, plainToSafeHtml, truncateText } from './news-crosspost.util';

export const ZEN_ITEMS_LIMIT = 50;
/** Дзен не принимает материалы короче 300 знаков. */
export const ZEN_MIN_TEXT = 300;
/** Рубрика Дзена для новостей рынка недвижимости. */
export const ZEN_CATEGORY = 'Экономика';
export const DEFAULT_OG_IMAGE_PATH = '/og-yugaktsent.jpg';

function xmlSafe(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
}

function xmlText(s: string): string {
  return escapeHtml(xmlSafe(s)).replace(/'/g, '&apos;');
}

function cdata(s: string): string {
  return `<![CDATA[${xmlSafe(s).split(']]>').join(']]]]><![CDATA[>')}]]>`;
}

const ALLOWED_TAGS = new Set(['p', 'a', 'b', 'strong', 'i', 'em', 'u', 's', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'br', 'figure', 'img', 'figcaption']);

function safeHttpUrl(raw: string, siteUrl: string): string | null {
  const v = raw.trim().replace(/&amp;/g, '&');
  try {
    const u = new URL(v, `${siteUrl}/`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * HTML новости → HTML, который принимает Дзен: только разрешённые теги,
 * из атрибутов — только href у ссылок и src/alt у картинок (абсолютные http/https).
 */
export function sanitizeFeedHtml(html: string, siteUrl: string): string {
  const withoutDanger = html.replace(/<(script|style|iframe|object|embed|noscript)[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const out = withoutDanger.replace(/<\s*(\/?)\s*([a-z][a-z0-9]*)\b([^>]*)>/gi, (_m, slash: string, tagRaw: string, attrs: string) => {
    const tag = tagRaw.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return tag === 'div' || tag === 'section' ? (slash ? '</p>' : '<p>') : '';
    if (slash) return tag === 'br' || tag === 'img' ? '' : `</${tag}>`;
    if (tag === 'a') {
      const href = attrs.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)')/i);
      const url = href ? safeHttpUrl(href[2] ?? href[3] ?? '', siteUrl) : null;
      return url ? `<a href="${escapeHtml(url)}">` : '<a>';
    }
    if (tag === 'img') {
      const src = attrs.match(/\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i);
      const url = src ? safeHttpUrl(src[2] ?? src[3] ?? '', siteUrl) : null;
      if (!url) return '';
      const alt = attrs.match(/\balt\s*=\s*("([^"]*)"|'([^']*)')/i);
      return `<img src="${escapeHtml(url)}"${alt ? ` alt="${escapeHtml(alt[2] ?? alt[3] ?? '')}"` : ''}/>`;
    }
    if (tag === 'br') return '<br/>';
    return `<${tag}>`;
  });
  return out.replace(/<p>\s*<\/p>/g, '').trim();
}

export interface FeedNewsItem {
  title: string;
  slug: string;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt?: Date | null;
  seoDescription?: string | null;
  body?: string | null;
  imageUrl?: string | null;
  tags?: string[] | null;
}

export function buildZenRss(opts: {
  siteUrl: string;
  selfUrl: string;
  title: string;
  description: string;
  items: FeedNewsItem[];
  /** Публиковать в Дзене черновиками (редактор проверит вручную). */
  asDraft?: boolean;
  now?: Date;
}): string {
  const site = opts.siteUrl.replace(/\/+$/, '');
  const fallbackImage = `${site}${DEFAULT_OG_IMAGE_PATH}`;
  const items: string[] = [];
  for (const it of opts.items.slice(0, ZEN_ITEMS_LIMIT)) {
    const plain = newsHtmlToPlain(it.body);
    if (plain.length < ZEN_MIN_TEXT) continue;
    const link = `${site}/news/${encodeURIComponent(it.slug)}`;
    const image = absoluteImageUrl(site, it.imageUrl) ?? fallbackImage;
    const bodyHtml = /<\w/.test(it.body ?? '') ? sanitizeFeedHtml(it.body ?? '', site) : plainToSafeHtml(plain);
    const content = [`<figure><img src="${escapeHtml(image)}" alt="${escapeHtml(it.title)}"/><figcaption>${escapeHtml(it.title)}</figcaption></figure>`, bodyHtml].join('\n');
    const description = truncateText(it.seoDescription?.trim() || plain, 300);
    const date = (it.publishedAt ?? it.createdAt).toUTCString();
    items.push(
      [
        '    <item>',
        `      <title>${xmlText(it.title)}</title>`,
        `      <link>${xmlText(link)}</link>`,
        `      <pdalink>${xmlText(link)}</pdalink>`,
        `      <guid isPermaLink="true">${xmlText(link)}</guid>`,
        `      <pubDate>${date}</pubDate>`,
        '      <media:rating scheme="urn:simple">nonadult</media:rating>',
        `      <category>${xmlText(ZEN_CATEGORY)}</category>`,
        opts.asDraft ? '      <category>native-draft</category>' : null,
        `      <enclosure url="${xmlText(image)}" type="${imageMimeType(image)}"/>`,
        `      <description>${xmlText(description)}</description>`,
        `      <content:encoded>${cdata(content)}</content:encoded>`,
        '    </item>',
      ]
        .filter((l): l is string => l != null)
        .join('\n'),
    );
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:georss="http://www.georss.org/georss">',
    '  <channel>',
    `    <title>${xmlText(opts.title)}</title>`,
    `    <link>${xmlText(`${site}/news`)}</link>`,
    `    <description>${xmlText(opts.description)}</description>`,
    '    <language>ru</language>',
    `    <lastBuildDate>${(opts.now ?? new Date()).toUTCString()}</lastBuildDate>`,
    `    <atom:link href="${xmlText(opts.selfUrl)}" rel="self" type="application/rss+xml"/>`,
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

/** Новость свежая для news-sitemap (Google: не старше 2 суток). */
const NEWS_SITEMAP_FRESH_MS = 2 * 24 * 3_600_000;

export function buildNewsSitemap(opts: { siteUrl: string; publicationName: string; items: FeedNewsItem[]; now?: Date }): string {
  const site = opts.siteUrl.replace(/\/+$/, '');
  const now = (opts.now ?? new Date()).getTime();
  const urls = opts.items.map((it) => {
    const loc = `${site}/news/${encodeURIComponent(it.slug)}`;
    const published = it.publishedAt ?? it.createdAt;
    const lastmod = (it.updatedAt && it.updatedAt > published ? it.updatedAt : published).toISOString();
    const image = absoluteImageUrl(site, it.imageUrl);
    const lines = ['  <url>', `    <loc>${xmlText(loc)}</loc>`, `    <lastmod>${lastmod}</lastmod>`];
    if (now - published.getTime() <= NEWS_SITEMAP_FRESH_MS) {
      lines.push(
        '    <news:news>',
        '      <news:publication>',
        `        <news:name>${xmlText(opts.publicationName)}</news:name>`,
        '        <news:language>ru</news:language>',
        '      </news:publication>',
        `      <news:publication_date>${published.toISOString()}</news:publication_date>`,
        `      <news:title>${xmlText(it.title)}</news:title>`,
        '    </news:news>',
      );
    }
    if (image) lines.push('    <image:image>', `      <image:loc>${xmlText(image)}</image:loc>`, '    </image:image>');
    lines.push('  </url>');
    return lines.join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}
