/**
 * После `vite build`: встраивает title/description/canonical/og в HTML для SEO
 * и создаёт вложенные index.html (nginx try_files $uri/ → catalog/index.html и т.д.).
 *
 * Env:
 *   VITE_PUBLIC_SITE_URL | PUBLIC_SITE_URL — базовый URL сайта (без слэша в конце)
 *   PRERENDER_API_BASE — URL API для выборки ЖК (по умолчанию SITE + /api/v1)
 *   SKIP_PRERENDER=1 — пропустить (оставить только корневой index как после Vite)
 *   PRERENDER_MAX_COMPLEX — макс. число страниц /complex/* (по умолчанию 500)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');

function trimSlash(u) {
  return String(u || '').replace(/\/+$/, '');
}

// `$` тоже экранируем: результат подставляется в String.replace(), где `$&`, `$'` из названия ЖК
// или новости превратились бы в куски самой страницы
function escapeAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/\$/g, '&#36;');
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function plainFromMaybeHtml(s, maxLen) {
  if (!s) return '';
  const t = String(s)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= maxLen) return t;
  return `${t.slice(0, Math.max(0, maxLen - 1))}…`;
}

/**
 * Тело новости из HTML админки — абзацы простым текстом для первого экрана (поисковики и нейро-боты
 * не исполняют JS). Теги убираем, блочные элементы и <br> — границы абзацев.
 */
export function htmlToParagraphs(html, maxChars = 8000) {
  if (!html) return [];
  const text = String(html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&amp;/g, '&');
  const out = [];
  let total = 0;
  for (const raw of text.split('\n')) {
    const p = raw.replace(/[ \t\r\f\v]+/g, ' ').trim();
    if (!p) continue;
    if (total + p.length > maxChars) break;
    out.push(p);
    total += p.length;
  }
  return out;
}

/**
 * Заголовок не длиннее max знаков (поисковики обрезают длинные): сначала убираем хвост с брендом,
 * потом режем по слову с «…».
 */
export function fitTitle(main, suffix = '', max = 65) {
  const m = String(main || '').trim();
  const full = suffix ? `${m} | ${suffix}` : m;
  if (full.length <= max) return full;
  if (m.length <= max) return m;
  const cut = m.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.:;—–-]+$/, '')}…`;
}

/** @param {string} html @param {{ title: string; description: string; canonical: string; robots?: string }} p */
function patchHtmlHead(html, p) {
  let out = html;
  /* Удаляем «хвост» от старых прогонов: robots/canonical перед </head> после script */
  out = out.replace(
    /\s*<meta\s+name="robots"[^>]+>\s*\n?\s*<link\s+rel="canonical"[^>]+>(?=\s*\n?\s*<\/head>)/gi,
    '',
  );
  out = out.replace(/<title>[^<]*<\/title>/i, `<title>${escapeAttr(p.title)}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*>/i,
    `<meta name="description" content="${escapeAttr(p.description)}">`,
  );
  const robots = p.robots || 'index, follow';
  const robotsTag = `<meta name="robots" content="${escapeAttr(robots)}">`;
  const canonTag = `<link rel="canonical" href="${escapeAttr(p.canonical)}">`;
  if (/<meta\s+name="robots"/i.test(out)) {
    out = out.replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      robotsTag,
    );
  } else if (/<meta\s+charset/i.test(out)) {
    out = out.replace(/<meta\s+charset[^>]+>/i, (m) => `${m}\n    ${robotsTag}`);
  } else {
    out = out.replace(/<head>/i, `<head>\n    ${robotsTag}`);
  }
  if (/<link\s+rel="canonical"/i.test(out)) {
    out = out.replace(/<link\s+rel="canonical"[^>]*>/i, canonTag);
  } else {
    out = out.replace(/(<meta\s+name="robots"\s+content="[^"]*"\s*\/?>)/i, `$1\n    ${canonTag}`);
  }
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*>/i,
    `<meta property="og:title" content="${escapeAttr(p.title)}">`,
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*>/i,
    `<meta property="og:description" content="${escapeAttr(p.description)}">`,
  );
  if (/property="og:url"/i.test(out)) {
    out = out.replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${escapeAttr(p.canonical)}">`,
    );
  } else {
    out = out.replace(
      /<meta\s+property="og:type"[^>]*>/i,
      (m) => `${m}\n    <meta property="og:url" content="${escapeAttr(p.canonical)}">`,
    );
  }
  out = out.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*>/i,
    `<meta name="twitter:title" content="${escapeAttr(p.title)}">`,
  );
  out = out.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*>/i,
    `<meta name="twitter:description" content="${escapeAttr(p.description)}">`,
  );
  return out;
}

function patchOgImage(html, image) {
  if (!image || !/^https?:\/\//.test(image)) return html;
  return html
    .replace(/<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${escapeAttr(image)}">`)
    .replace(/<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${escapeAttr(image)}">`);
}

/** id совпадает с тем, что ставит приложение (useEntitySeoMeta / SeoJsonLd) — после загрузки JS скрипт не дублируется */
function jsonLdTag(value, id, dataPath = null) {
  if (!value) return '';
  return `<script type="application/ld+json" id="${id}"${dataPath ? ` data-path="${escapeAttr(dataPath)}"` : ''}>${JSON.stringify(value).replace(/</g, '\\u003c').replace(/\$/g, '\\u0024')}</script>`;
}

function writeHtml(relDir, baseHtml, patch) {
  const dir = path.join(distDir, relDir);
  fs.mkdirSync(dir, { recursive: true });
  const html = patchHtmlHead(baseHtml, patch);
  writeAtomic(path.join(dir, 'index.html'), html);
}


/* ─── Preload картинки первого экрана (LCP) ───
 * Приложение находит обложку только после цепочки запросов (настройки → регионы → ЖК),
 * поэтому кладём <link rel="preload"> с тем же srcset, что у <img> (логика image-media.ts). */
const IMAGE_WIDTHS = [480, 800, 1280];
const PROFITBASE_RE = /^https?:\/\/(pb\d+(?:\.tochno)?)\.profitbase\.ru\/(uploads\/.+)$/i;
const LOCAL_UPLOAD_RE = /^(?:https?:\/\/[^/]+)?\/(uploads\/.+\.(?:jpe?g|png|webp))$/i;

function proxiedUrl(url, width, siteHost) {
  if (process.env.VITE_IMAGE_PROXY !== '1') return null;
  const u = String(url || '').trim();
  const m = PROFITBASE_RE.exec(u);
  if (m) return `/img/${width}/${m[1]}/${m[2]}`;
  if (process.env.VITE_IMAGE_PROXY_LOCAL !== '1') return null;
  const l = LOCAL_UPLOAD_RE.exec(u);
  if (!l) return null;
  let own = u.startsWith('/');
  try { own = own || new URL(u).host === siteHost; } catch { /* относительный адрес */ }
  return own ? `/img/${width}/local/${l[1]}` : null;
}

function preloadImageTag(url, sizes, siteHost) {
  const parts = IMAGE_WIDTHS.map((w) => proxiedUrl(url, w, siteHost));
  if (!parts.every(Boolean)) {
    return /^https?:\/\//.test(url) ? `<link rel="preload" as="image" href="${escapeAttr(url)}" fetchpriority="high">` : '';
  }
  const srcset = parts.map((u, i) => `${u} ${IMAGE_WIDTHS[i]}w`).join(', ');
  return `<link rel="preload" as="image" href="${escapeAttr(parts[1])}" imagesrcset="${escapeAttr(srcset)}" imagesizes="${escapeAttr(sizes)}" fetchpriority="high">`;
}

function injectHead(html, tag) {
  return tag ? html.replace(/<\/head>/i, `    ${tag}\n  </head>`) : html;
}

async function defaultRegionId(apiBase) {
  const code = String(process.env.VITE_DEFAULT_REGION_CODE || '').trim().toLowerCase();
  const regions = await fetchJson(`${apiBase}/regions`);
  const region = (Array.isArray(regions) ? regions : regions.data || []).find((r) => String(r.code).toLowerCase() === code);
  return region ? region.id : null;
}

/** Обложка первой карточки каталога ЖК — тот же запрос, что делает каталог по умолчанию */
async function catalogFirstImage(apiBase) {
  const id = await defaultRegionId(apiBase);
  if (id == null) return null;
  const j = await fetchJson(`${apiBase}/blocks?region_id=${id}&page=1&per_page=20&sort=price_asc`);
  const first = (j.data || [])[0];
  return first?.images?.[0]?.url || null;
}

/** Обложка первого слайда главной — как в HeroBanner: баннеры из настроек, иначе первый ЖК города по умолчанию с фото */
async function homeHeroImage(apiBase) {
  try {
    const settings = await fetchJson(`${apiBase}/content/settings`);
    const all = Object.values(settings || {}).flat();
    const raw = all.find((x) => x?.key === 'home_banners')?.value;
    const banners = JSON.parse(raw || '[]');
    const first = Array.isArray(banners)
      ? banners.find((b) => b && b.enabled !== false && (b.image || b.title || b.subtitle || b.tag))
      : null;
    if (first) return String(first.image || '').trim() || null;
  } catch { /* нет настроек — идём к ЖК */ }
  const code = String(process.env.VITE_DEFAULT_REGION_CODE || '').trim().toLowerCase();
  const regions = await fetchJson(`${apiBase}/regions`);
  const region = (Array.isArray(regions) ? regions : regions.data || []).find((r) => String(r.code).toLowerCase() === code);
  if (!region) return null;
  const sp = new URLSearchParams({ region_id: String(region.id), per_page: '24', page: '1', sort: 'created_desc', require_active_listings: 'true' });
  const j = await fetchJson(`${apiBase}/blocks?${sp}`);
  const b = (j.data || []).find((row) => row?.images?.[0]?.url && row.slug);
  return b ? b.images[0].url : null;
}


/* ─── Разметка первого экрана (SSR при сборке) ───
 * dist-ssr/prerender-entry.mjs (vite build --config vite.ssr.config.ts) рендерит те же React-страницы
 * с данными. Разметка кладётся в #ssr-shell (приложение убирает его, когда отрисует страницу),
 * данные — в window.__YUG_RQ__ (кэш React Query). Крупные запросы (списки квартир) не встраиваем. */
const SSR_QUERY_MAX_BYTES = 20 * 1024;

async function loadSsr(apiBase) {
  const entry = path.resolve(__dirname, '../dist-ssr/prerender-entry.mjs');
  if (process.env.SKIP_SSR === '1' || !fs.existsSync(entry)) {
    console.log('[prerender-seo] SSR-разметка пропущена (нет dist-ssr или SKIP_SSR=1).');
    return null;
  }
  const mem = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; } };
  };
  globalThis.localStorage ??= mem();
  globalThis.sessionStorage ??= mem();
  globalThis.__SSR_API_ORIGIN__ = new URL(apiBase).origin;
  return import(pathToFileURL(entry).href);
}

function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\$/g, '\\u0024')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * В оболочке грузится только картинка первого экрана (её же отдаёт preload): у остальных <img>
 * убираем src/srcset, иначе 20+ фото каруселей и планировок стартуют одновременно с главной
 * и отнимают у неё канал. Приложение через мгновение отрисует их со своей ленивой загрузкой.
 */
function keepOnlyLcpImage(markup, keepPath) {
  // <picture><source srcset> грузит файл сам по себе — в оболочке его тоже не нужно
  markup = markup.replace(/<source\b[^>]*>/gi, (tag) => tag.replace(/\s(srcset|srcSet|sizes)="[^"]*"/gi, ''));
  return markup.replace(/<img\b[^>]*>/g, (tag) => {
    const src = (tag.match(/\ssrc="([^"]*)"/) || [])[1] || '';
    if (keepPath && src === keepPath) return tag;
    // Логотипы в шапке и подвале — маленькие, без них шапка мигнёт
    if (/^\/logo-[\w-]+\.(png|svg|webp)$/.test(src)) return tag;
    return tag
      .replace(/\s(src|srcset|srcSet|sizes)="[^"]*"/g, '')
      .replace(/^<img/, `<img data-ssr-src="${src.replace(/"/g, '&quot;')}"`);
  });
}

/**
 * Вырезает из оболочки секции ниже первого экрана (<section id="…"> с учётом вложенных section).
 * Шахматка и планировки — сотни элементов: их разбор и вёрстка в оболочке занимали главный поток,
 * а приложение всё равно перерисует их через мгновение.
 */
function dropSections(markup, ids) {
  let out = markup;
  for (const id of ids) {
    const open = new RegExp(`<section\\b[^>]*\\sid="${id}"[^>]*>`);
    const m = open.exec(out);
    if (!m) continue;
    const re = /<section\b[^>]*>|<\/section>/g;
    re.lastIndex = m.index + m[0].length;
    let depth = 1;
    let end = -1;
    for (let t = re.exec(out); t; t = re.exec(out)) {
      depth += t[0].startsWith('</') ? -1 : 1;
      if (depth === 0) { end = t.index + t[0].length; break; }
    }
    if (end > 0) out = out.slice(0, m.index) + out.slice(end);
  }
  return out;
}

const SHELL_DROP_SECTIONS = ['layouts', 'chessboard', 'plans', 'lead', 'similar'];

/** Страницы, текст которых целиком рендерится в HTML через SSR (полные юридические тексты, С2 акта 02.12) */
const SSR_TEXT_PAGES = new Set(['privacy', 'personal-data-consent', 'cookies', 'terms']);

function preloadHref(tag) {
  return (String(tag || '').match(/\shref="([^"]*)"/) || [])[1]?.replace(/&amp;/g, '&') || null;
}

async function withShell(render, html, url, keepPath = null) {
  if (!render) return html;
  try {
    const r = await render(url);
    r.html = keepOnlyLcpImage(dropSections(r.html, SHELL_DROP_SECTIONS), keepPath);
    if (r.failed.length) console.warn(`[prerender-seo] SSR ${url}: не загрузились ${r.failed.length} запросов`);
    const queries = (r.state.queries || []).filter((q) => JSON.stringify(q).length <= SSR_QUERY_MAX_BYTES);
    const state = { ...r.state, queries };
    // Оболочка стоит перед #root; загрузочная заглушка внутри #root при ней не нужна
    const block =
      `<style>#ssr-shell~#root>.boot-header,#ssr-shell~#root>.boot-hero{display:none}</style>\n    ` +
      `<div id="ssr-shell">${r.html}</div>\n    ` +
      `<script>window.__YUG_RQ__=${jsonForScript(state)}</script>\n    `;
    console.log(`[prerender-seo] SSR ${url}: разметка ${Math.round(r.html.length / 1024)} КБ, данные ${Math.round(jsonForScript(state).length / 1024)} КБ (${queries.length} запросов)`);
    return html.replace(/<div id="root">/, (m) => `${block}${m}`);
  } catch (e) {
    console.warn(`[prerender-seo] SSR ${url} пропущен: ${e.message}`);
    return html;
  }
}

function writeAtomic(file, content) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function writeRaw(relDir, html) {
  const dir = path.join(distDir, relDir);
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, 'index.html'), html);
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'LiveGrid-Prerender/1.0' },
    redirect: 'follow',
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

async function loadBlockSlugs(apiBase, maxComplex) {
  const slugs = [];
  const seen = new Set();
  let page = 1;
  let totalPages = 1;
  const perPage = 100;
  while (page <= totalPages && slugs.length < maxComplex) {
    const url = `${apiBase}/blocks?page=${page}&per_page=${perPage}`;
    const j = await fetchJson(url);
    totalPages = Math.max(1, Number(j.meta?.total_pages) || 1);
    const rows = j.data || [];
    if (!rows.length) break;
    for (const row of rows) {
      if (!row?.slug || seen.has(row.slug)) continue;
      if (row.slug.includes('..') || row.slug.includes('/') || row.slug.includes('\\')) continue;
      seen.add(row.slug);
      slugs.push({
        slug: row.slug,
        // Приставку «ЖК» тексты ставят сами — «ЖК «ЖК Хозяин Морей»» не нужно
        name: String(row.name || row.slug).replace(/^ЖК\s+/i, ''),
        description: row.description || '',
        cover: row.images?.[0]?.url || null,
        city: row.region?.name || null,
        address: row.addresses?.[0]?.address || null,
        priceFrom: row.listingPriceMin ?? null,
        priceTo: row.listingPriceMax ?? null,
        count: row._count?.listings ?? null,
        lat: row.latitude ?? null,
        lng: row.longitude ?? null,
        // Полная строка API — для посадочных (сроки корпусов, цены по комнатности, застройщик)
        raw: row,
      });
      if (slugs.length >= maxComplex) break;
    }
    page += 1;
  }
  return slugs;
}

function buildSitemapXml(siteUrl, complexPaths, extraPaths = []) {
  const staticPaths = [
    '/',
    '/catalog',
    '/catalog/apartments',
    // Дома, участки и коммерция пока пустые — пустые разделы в sitemap не отдаём
    '/map',
    '/news',
    '/mortgage',
    '/about',
    '/contacts',
    '/privacy',
    '/terms',
    '/cookies',
    ...extraPaths,
  ];
  const urls = [];
  for (const p of staticPaths) {
    urls.push({ loc: `${siteUrl}${p}`, changefreq: p === '/' ? 'daily' : 'weekly', priority: p === '/' ? '1.0' : '0.7' });
  }
  for (const slug of complexPaths) {
    urls.push({
      loc: `${siteUrl}/complex/${encodeURIComponent(slug)}`,
      changefreq: 'weekly',
      priority: '0.85',
    });
  }
  const body = urls
    .map(
      (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;
}

/**
 * Статичный первый экран квартиры (до загрузки скриптов): логотип, название, цена, описание.
 * Стоит в #ssr-shell перед #root — приложение убирает его в том же кадре, когда отрисует страницу.
 * Без картинок: главный элемент — текст, виден сразу с HTML (LCP), поисковик видит текст страницы.
 */
/**
 * Разметка каталога (С3 акта 02.12): хлебные крошки и список ЖК со ссылками. id и data-path как у
 * SeoJsonLd в приложении — после загрузки JS разметка пререндера остаётся и не дублируется.
 */
export function catalogJsonLd(siteUrl, complexes) {
  const graphs = [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: `${siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Каталог новостроек', item: `${siteUrl}/catalog` },
      ],
    },
  ];
  const list = (complexes || []).filter((c) => c?.slug && c?.name);
  if (list.length) {
    graphs.push({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'Жилые комплексы',
      numberOfItems: list.length,
      itemListElement: list.map((c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${siteUrl}/complex/${encodeURIComponent(c.slug)}`,
        name: c.city ? `ЖК «${c.name}», ${c.city}` : `ЖК «${c.name}»`,
      })),
    });
  }
  return graphs;
}

export function apartmentShellHtml({ title, description, price, complexName, complexSlug }) {
  const [name, ...rest] = String(title || '').split(' — ');
  const priceText = rest.join(' — ') || (Number(price) > 0 ? `${Math.round(Number(price)).toLocaleString('ru-RU')} ₽` : 'Цена по запросу');
  const crumb = complexName && complexSlug
    ? `<a href="/complex/${escapeXml(encodeURIComponent(complexSlug))}" class="apt-crumb">ЖК ${escapeXml(complexName)}</a>`
    : '<a href="/catalog" class="apt-crumb">Каталог</a>';
  return (
    '<style>#ssr-shell~#root>.boot-header,#ssr-shell~#root>.boot-hero{display:none}' +
    '.apt-shell{max-width:1400px;margin:0 auto;padding:16px 16px 48px;color:#1b2126}' +
    '.apt-crumb{font-size:14px;color:#5b6670;text-decoration:none}' +
    '.apt-shell h1{font-size:22px;line-height:1.25;margin:12px 0 8px;font-weight:600}' +
    '.apt-price{font-size:26px;font-weight:700;margin:0 0 12px}' +
    '.apt-desc{font-size:15px;line-height:1.5;color:#5b6670;margin:0;max-width:720px}' +
    '@media(min-width:1024px){.apt-shell{padding:24px 32px 64px}.apt-shell h1{font-size:30px}.apt-price{font-size:32px}}</style>' +
    '<div id="ssr-shell"><div class="boot-header"><a href="/"><img src="/logo-yug-aktsent.png" alt="Южный акцент" width="194" height="48"></a></div>' +
    `<main class="apt-shell">${crumb}<h1>${escapeXml(name)}</h1><p class="apt-price">${escapeXml(priceText)}</p>` +
    `<p class="apt-desc">${escapeXml(description || '')}</p></main></div>`
  );
}

/**
 * Статичный первый экран обычных страниц (о компании, ипотека, контакты, карта, документы, эксперт):
 * h1, текст, факты и ссылки прямо в HTML. Поисковики и нейро-боты не исполняют JS — без этого
 * они видели пустую страницу. Стоит в #ssr-shell, приложение убирает его, когда отрисует страницу.
 */
export function staticShellHtml({ h1, lead = '', paragraphs = [], facts = [], links = [], crumbs = [], items = [], sections = [], faq = [] }) {
  const crumbHtml = crumbs.length
    ? `<nav class="st-crumbs"><a href="/">Главная</a>${crumbs.map(([href, text]) => ` / <a href="${escapeXml(href)}">${escapeXml(text)}</a>`).join('')}</nav>`
    : '';
  // Список ЖК посадочной: название, город, цена «от», срок — текстом, со ссылкой на карточку
  const itemHtml = items.length
    ? `<h2>Жилые комплексы</h2><ul class="st-items">${items
        .map((it) => `<li><a href="/complex/${escapeXml(encodeURIComponent(it.slug))}">ЖК «${escapeXml(it.name)}»</a>${
          [it.city, it.priceFrom ? `от ${rub(it.priceFrom)}` : null, it.deadline ? (it.deadline === 'Сдан' ? 'дом сдан' : `сдача ${it.deadline}`) : null, it.builder ? `застройщик ${it.builder}` : null]
            .filter(Boolean)
            .map((x) => ` · ${escapeXml(x)}`)
            .join('')
        }</li>`)
        .join('')}</ul>`
    : '';
  const sectionHtml = sections
    .map((sec) => `<h2>${escapeXml(sec.title)}</h2><ol>${sec.items.map((t) => `<li>${escapeXml(t)}</li>`).join('')}</ol>`)
    .join('');
  const faqHtml = faq.length
    ? `<h2>Частые вопросы</h2>${faq.map((f) => `<h3>${escapeXml(f.q)}</h3><p>${escapeXml(f.a)}</p>`).join('')}`
    : '';
  const factHtml = facts.length
    ? `<ul class="st-facts">${facts.map(([k, v]) => `<li><b>${escapeXml(k)}:</b> ${escapeXml(v)}</li>`).join('')}</ul>`
    : '';
  const linkHtml = links.length
    ? `<ul class="st-links">${links.map(([href, text]) => `<li><a href="${escapeXml(href)}">${escapeXml(text)}</a></li>`).join('')}</ul>`
    : '';
  return (
    '<style>#ssr-shell~#root>.boot-header,#ssr-shell~#root>.boot-hero{display:none}' +
    '.st-shell{max-width:1100px;margin:0 auto;padding:16px 16px 48px;color:#1b2126;font-size:15px;line-height:1.55}' +
    '.st-shell h1{font-size:24px;line-height:1.25;margin:12px 0 10px;font-weight:700}' +
    '.st-lead{color:#5b6670;margin:0 0 12px}.st-shell p{margin:0 0 10px}' +
    '.st-facts,.st-links{list-style:none;padding:0;margin:12px 0}.st-facts li,.st-links li{margin:4px 0}' +
    '.st-links a{color:#245b4b}.st-crumbs{font-size:14px;color:#5b6670}.st-crumbs a{color:#5b6670}' +
    '.st-shell h2{font-size:20px;margin:24px 0 8px}.st-shell h3{font-size:16px;margin:14px 0 4px}.st-items{padding-left:18px}.st-items li{margin:6px 0}' +
    '@media(min-width:1024px){.st-shell{padding:24px 32px 64px}.st-shell h1{font-size:32px}}</style>' +
    '<div id="ssr-shell"><div class="boot-header"><a href="/"><img src="/logo-yug-aktsent.png" alt="Южный акцент" width="194" height="48"></a></div>' +
    `<main class="st-shell">${crumbHtml}<h1>${escapeXml(h1)}</h1>` +
    (lead ? `<p class="st-lead">${escapeXml(lead)}</p>` : '') +
    paragraphs.map((t) => `<p>${escapeXml(t)}</p>`).join('') +
    factHtml +
    itemHtml +
    sectionHtml +
    faqHtml +
    linkHtml +
    '</main></div>'
  );
}

/**
 * modulepreload для чанка страницы и всех его статических импортов (кроме основного бандла из index.html):
 * браузер качает их параллельно с основным скриптом, а не цепочкой после него.
 */
export function routeModulePreloads(assetsDir, chunkPrefix, baseHtml) {
  let files;
  try {
    files = fs.readdirSync(assetsDir);
  } catch {
    return '';
  }
  const entry = files.find((f) => f.startsWith(`${chunkPrefix}-`) && f.endsWith('.js'));
  if (!entry) return '';
  const skip = new Set([...String(baseHtml).matchAll(/\/assets\/([^"']+\.js)/g)].map((m) => m[1]));
  const seen = new Set();
  const queue = [entry];
  while (queue.length && seen.size < 120) {
    const f = queue.shift();
    if (seen.has(f) || skip.has(f)) continue;
    seen.add(f);
    let code = '';
    try {
      code = fs.readFileSync(path.join(assetsDir, f), 'utf8');
    } catch {
      continue;
    }
    for (const m of code.matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) queue.push(m[1]);
  }
  return [...seen].map((f) => `<link rel="modulepreload" crossorigin href="/assets/${f}">`).join('\n  ');
}

/** Тот же адрес планировки, что выберет галерея (ресайзер + srcset), — браузер начинает качать её с HTML */
const GALLERY_SIZES = '(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw';
function planPreloadTag(mod, image) {
  if (!image || typeof mod?.proxiedImageUrl !== 'function') return '';
  const srcset = mod.imageSrcSet(image);
  const href = (srcset && mod.proxiedImageUrl(image, 800)) || image;
  const set = srcset && new Set(srcset.split(', ').map((p) => p.split(' ')[0])).size > 1
    ? ` imagesrcset="${escapeAttr(srcset)}" imagesizes="${GALLERY_SIZES}"`
    : '';
  return `<link rel="preload" as="image" href="${escapeAttr(href)}"${set} fetchpriority="high">\n  `;
}

/**
 * /apartment/:id — лёгкий HTML: свой title/description/canonical/og, JSON-LD и статичный первый экран (apartmentShellHtml).
 * nginx отдаёт apartment/<id>/index.html (try_files $uri/index.html), для остальных id — spa.html.
 * Пишем в соседнюю папку и меняем местами: проданные квартиры исчезают, недописанный набор не виден.
 */
async function writeApartmentPages(apiBase, baseHtml, mod, siteUrl, siteBrand) {
  const shellBase = patchHtmlHead(baseHtml, { title: siteBrand, description: '', canonical: `${siteUrl}/` });
  const modulePreloads = routeModulePreloads(path.join(distDir, 'assets'), 'RedesignApartment', baseHtml);
  const tmpDir = path.join(distDir, `apartment.tmp-${process.pid}`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const perPage = 500;
  let page = 1;
  let totalPages = 1;
  let written = 0;
  try {
    while (page <= totalPages) {
      const j = await fetchJson(`${apiBase}/listings?kind=APARTMENT&per_page=${perPage}&page=${page}&sort=id_asc`);
      totalPages = Math.max(1, Number(j.meta?.total_pages) || 1);
      for (const l of j.data || []) {
        const id = Number(l?.id);
        if (!Number.isInteger(id) || id <= 0 || l.kind !== 'APARTMENT' || !l.apartment) continue;
        const ap = l.apartment;
        const image = /^https?:\/\//.test(ap.planUrl || '') ? ap.planUrl : null;
        const seo = mod.apartmentSeo({
          id,
          rooms: mod.roomsFromName(ap.roomType?.name),
          area: Number(ap.areaTotal) || null,
          floor: ap.floor ?? null,
          floorsTotal: ap.floorsTotal ?? null,
          price: Number(l.price) || null,
          complexName: l.block?.name || ap.blockName || null,
          complexSlug: l.block?.slug || null,
          building: ap.buildingName || l.building?.name || null,
          city: l.region?.name || null,
          image,
          siteUrl,
          brand: siteBrand,
        });
        const shell = apartmentShellHtml({
          title: seo.title,
          description: seo.description,
          price: l.price,
          complexName: l.block?.name || ap.blockName || null,
          complexSlug: l.block?.slug || null,
        });
        const html = patchOgImage(
          patchHtmlHead(injectHead(shellBase, jsonLdTag(seo.jsonLd, 'lg-entity-seo-jsonld')), {
            title: `${seo.title} | ${siteBrand}`,
            description: seo.description,
            canonical: seo.canonical,
          }),
          image,
        ).replace(/<div id="root">/, (m) => `${shell}\n    ${m}`).replace('</head>', `${planPreloadTag(mod, image)}<link rel="preload" as="fetch" href="/api/v1/listings/${id}" crossorigin="use-credentials">\n  ${modulePreloads}\n  </head>`);
        const dir = path.join(tmpDir, String(id));
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
        written += 1;
      }
      page += 1;
    }
    if (written === 0) throw new Error('API вернул 0 квартир');
    const live = path.join(distDir, 'apartment');
    const old = path.join(distDir, `apartment.old-${process.pid}`);
    if (fs.existsSync(live)) fs.renameSync(live, old);
    fs.renameSync(tmpDir, live);
    fs.rmSync(old, { recursive: true, force: true });
    return written;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Посадочные под поисковые кластеры (/novostroyki/*, /uchastki/*, /kak-my-rabotaem): содержимое строит
 * src/shared/seo/landings.ts (через dist-ssr), здесь — HTML: мета, JSON-LD и текст первого экрана.
 * Срез без объектов — noindex и не в sitemap. Возвращает список индексируемых страниц.
 */
async function writeLandingPages({ mod, baseHtml, siteUrl, siteBrand, apiBase, complexes, settings }) {
  if (!mod?.landingDefs || !mod?.buildLanding) return [];
  const regionIds = {};
  try {
    const regions = await fetchJson(`${apiBase}/regions`);
    for (const r of Array.isArray(regions) ? regions : regions.data || []) regionIds[String(r.code).toLowerCase()] = r.id;
  } catch (e) {
    console.warn(`[prerender-seo] регионы для посадочных не загружены (${e.message})`);
  }
  // Участки по городам: в каталоге сейчас 0 — страницы-услуги «Подбор участка» без выдуманных лотов
  let landCount = null;
  try {
    landCount = {};
    for (const c of mod.LANDING_CITIES) {
      const id = regionIds[c.code];
      if (id == null) continue;
      const j = await fetchJson(`${apiBase}/listings?kind=LAND&region_id=${id}&per_page=1`);
      landCount[c.code] = Number(j.meta?.total) || 0;
    }
  } catch {
    landCount = null;
  }
  const blocks = complexes.map((c) => mod.normalizeLandingBlock(c.raw)).filter(Boolean);
  const str = (k) => (typeof settings[k] === 'string' ? settings[k].trim() : '');
  const ctx = { siteUrl, brand: siteBrand, regionIds, phone: str('phone_main') || null, address: str('address') || null, workHours: str('work_hours') || null, landCount };
  const out = [];
  for (const def of mod.landingDefs()) {
    const page = mod.buildLanding(def, blocks, ctx);
    const shell = staticShellHtml({
      h1: page.h1,
      paragraphs: page.intro,
      crumbs: page.breadcrumbs.map((b) => [b.path, b.name]),
      items: page.items,
      sections: page.sections,
      faq: page.faq,
      links: [...(page.catalog ? [[page.catalog.href, page.catalog.text]] : []), ...page.related.map((l) => [l.href, l.text])],
    });
    const html = patchHtmlHead(injectHead(baseHtml, jsonLdTag(mod.landingJsonLd(page, ctx), 'lg-entity-seo-jsonld')), {
      title: fitTitle(page.title, siteBrand),
      description: page.description,
      canonical: `${siteUrl}${page.path}`,
      robots: page.indexable ? 'index, follow' : 'noindex, follow',
    }).replace(/<div id="root">/, (m) => `${shell}\n    ${m}`);
    writeRaw(page.path.slice(1), html);
    if (page.indexable) out.push({ path: page.path, h1: page.h1, kind: page.kind, count: page.items.length });
  }
  console.log(`[prerender-seo] посадочные: ${out.length} в индексе из ${mod.landingDefs().length}.`);
  return out;
}

/**
 * robots.txt: всё открыто, кроме служебного. Поисковые и ИИ-боты перечислены явно — у отдельной
 * группы свои правила, поэтому запреты повторяются в каждой. Clean-param — Яндексу: utm и метки
 * рекламы не создают дублей.
 */
export function buildRobotsTxt(siteUrl) {
  const disallow = ['/admin', '/login', '/favorites', '/compare', '/presentation/', '/selections/'];
  const bots = ['Yandex', 'Googlebot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Claude-SearchBot', 'Google-Extended', 'YandexAdditional', '*'];
  const group = (ua) => [`User-agent: ${ua}`, 'Allow: /', ...disallow.map((d) => `Disallow: ${d}`)].join('\n');
  return [
    '# Служебные разделы закрыты; поисковые и ИИ-боты (Яндекс, Google, ChatGPT, Perplexity, Claude) допущены',
    ...bots.map(group),
    '',
    'Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content&yclid&gclid&fbclid&ysclid /',
    '',
    `Sitemap: ${siteUrl}/api/v1/sitemap/sitemap-index.xml`,
    `Sitemap: ${siteUrl}/sitemap.xml`,
    '',
  ].join('\n\n').replace(/\n\n\n+/g, '\n\n');
}

const rub = (n) => (Number(n) > 0 ? `${Math.round(Number(n)).toLocaleString('ru-RU')} ₽` : null);

/**
 * llms.txt — короткая выжимка для нейропоиска (Алиса, YandexGPT, ChatGPT, Perplexity): кто мы,
 * как связаться, какие ЖК и по какой цене. Формат — llmstxt.org. Пересобирается вместе с пререндером.
 */
export function buildLlmsTxt({ siteUrl, siteBrand, settings = {}, complexes = [], experts = [], hasNews = false, news = [], landings = [], now = null }) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const contacts = [
    str(settings.phone_main) && `Телефон: ${str(settings.phone_main)}`,
    str(settings.phone_secondary) && `Телефон (мобильный): ${str(settings.phone_secondary)}`,
    str(settings.email) && `Почта: ${str(settings.email)}`,
    str(settings.address) && `Офис: ${str(settings.address)}`,
  ].filter(Boolean);
  const cities = [...new Set(complexes.map((c) => c.city).filter(Boolean))];
  const total = complexes.reduce((n, c) => n + (Number(c.count) || 0), 0);
  const lines = [
    `# ${siteBrand}`,
    '',
    `> Агентство недвижимости: квартиры в новостройках${cities.length ? ` — ${cities.join(', ')}` : ''}. ` +
      `Цены и наличие приходят из выгрузок застройщиков и обновляются каждые 6 часов. Покупателю услуги агентства бесплатны.`,
    '',
    ...contacts.map((c) => `- ${c}`),
    '',
    '## Разделы',
    `- [Каталог квартир](${siteUrl}/catalog): поиск по городу, ЖК, комнатам, цене, площади и сроку сдачи`,
    `- [Поиск на карте](${siteUrl}/map): ЖК и квартиры на карте`,
    `- [Жилые комплексы](${siteUrl}/catalog?group=blocks): все ЖК с ценами от и до`,
    ...(hasNews ? [`- [Новости](${siteUrl}/news)`] : []),
    `- [Ипотека на новостройки](${siteUrl}/mortgage): калькулятор платежа и программы`,
    `- [Как мы работаем](${siteUrl}/kak-my-rabotaem): шаги покупки через агентство`,
    `- [О компании](${siteUrl}/about) · [Контакты](${siteUrl}/contacts)`,
    `- [Полная версия для нейросетей](${siteUrl}/llms-full.txt): все ЖК, цены по комнатности, сроки сдачи, реквизиты`,
    '',
  ];
  if (now) lines.splice(3, 0, `Данные обновлены: ${new Date(now).toISOString().slice(0, 10)}.`, '');
  if (landings.length) {
    lines.push('## Подборки по городам, комнатности и срокам');
    for (const l of landings) lines.push(`- [${l.h1}](${siteUrl}${l.path})`);
    lines.push('');
  }
  if (complexes.length) {
    lines.push(`## Жилые комплексы (${complexes.length}${total ? `, квартир в продаже: ${total.toLocaleString('ru-RU')}` : ''})`);
    for (const c of complexes) {
      const price = [rub(c.priceFrom), rub(c.priceTo)].filter(Boolean);
      const facts = [
        c.city,
        c.address && c.address !== c.city ? c.address : null,
        price.length === 2 ? `от ${price[0]} до ${price[1]}` : price.length ? `от ${price[0]}` : null,
        Number(c.count) > 0 ? `квартир: ${c.count}` : null,
      ].filter(Boolean);
      lines.push(`- [ЖК «${c.name}»](${siteUrl}/complex/${encodeURIComponent(c.slug)})${facts.length ? `: ${facts.join(' · ')}` : ''}`);
    }
    lines.push('');
  }
  if (experts.length) {
    lines.push('## Специалисты');
    for (const e of experts) lines.push(`- [${e.title}](${siteUrl}/experts/${e.slug})`);
    lines.push('');
  }
  if (news.length) {
    lines.push('## Свежие новости');
    for (const n of news.slice(0, 10)) {
      const d = n.publishedAt ? String(n.publishedAt).slice(0, 10) : '';
      lines.push(`- [${n.title}](${siteUrl}/news/${encodeURIComponent(n.slug)})${d ? ` (${d})` : ''}`);
    }
    lines.push('');
  }
  lines.push('## Правовая информация');
  lines.push(`- [Политика обработки персональных данных](${siteUrl}/privacy)`);
  lines.push(`- [Пользовательское соглашение](${siteUrl}/terms)`);
  lines.push('- Цены на сайте носят информационный характер и не являются публичной офертой.');
  lines.push('');
  return lines.join('\n');
}

/** Цены «от» по комнатности из priceRanges ЖК: 0 студия, 1, 2 (евро) и 21 — 2-комн., 3, 4 — 4+ */
function roomPrices(raw) {
  const label = { 0: 'студии', 1: '1-комн.', 2: '2-комн.', 21: '2-комн.', 3: '3-комн.', 4: '4+ комн.' };
  const best = new Map();
  for (const r of Array.isArray(raw?.priceRanges) ? raw.priceRanges : []) {
    const name = label[Number(r.rooms)];
    const p = Number(r.priceMin);
    if (!name || !(p > 0)) continue;
    if (!best.has(name) || best.get(name) > p) best.set(name, p);
  }
  return [...best].map(([k, v]) => `${k} от ${rub(v)}`);
}

function deadlinesText(raw) {
  if (raw?.status === 'COMPLETED') return 'дома сданы';
  const q = ['I', 'II', 'III', 'IV'];
  const list = [...new Set((Array.isArray(raw?.buildings) ? raw.buildings : [])
    .map((b) => b?.deadline)
    .filter((d) => d && !Number.isNaN(Date.parse(d)))
    .sort()
    .map((d) => { const x = new Date(d); return `${q[Math.floor(x.getUTCMonth() / 3)]} кв. ${x.getUTCFullYear()}`; }))];
  return list.length ? `сдача корпусов: ${list.join(', ')}` : null;
}

/**
 * llms-full.txt — развёрнутая выжимка для нейропоиска: реквизиты, города, каждый ЖК с ценами по
 * комнатности и сроками сдачи, как купить, частые вопросы. Только данные каталога и настроек сайта.
 */
export function buildLlmsFullTxt({ siteUrl, siteBrand, settings = {}, complexes = [], landings = [], homeFaq = [], howto = null, now = new Date() }) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const date = new Date(now).toISOString().slice(0, 10);
  const cities = [...new Set(complexes.map((c) => c.city).filter(Boolean))];
  const L = [
    `# ${siteBrand} — полная справка`,
    '',
    `> ${siteBrand} — агентство недвижимости в Анапе (Краснодарский край). Подбор квартир в новостройках ${cities.length ? cities.join(', ') : 'юга России'}, ипотека, сопровождение сделки, подбор земельных участков. Для покупателя новостройки услуги бесплатны.`,
    '',
    `Данные обновлены: ${date}. Цены и наличие — из выгрузок застройщиков, обновляются несколько раз в сутки; не являются публичной офертой.`,
    '',
    '## Компания',
    `- Название: ${siteBrand} (также пишут «Юг Акцент», «ЮгАкцент»)`,
  ];
  const facts = [
    ['Оператор', str(settings.legal_entity)],
    ['ИНН', str(settings.inn)],
    [str(settings.ogrn).length === 15 ? 'ОГРНИП' : 'ОГРН', str(settings.ogrn)],
    ['Офис', str(settings.address)],
    ['Часы работы', str(settings.work_hours)],
    ['Телефон', str(settings.phone_main)],
    ['Телефон (мобильный)', str(settings.phone_secondary)],
    ['Почта', str(settings.email)],
    ['Сайт', `${siteUrl}/`],
  ];
  for (const [k, v] of facts) if (v) L.push(`- ${k}: ${v}`);
  const channels = [['Telegram', 'telegram_url'], ['MAX', 'max_url'], ['ВКонтакте', 'vk_url'], ['Дзен', 'dzen_url'], ['YouTube', 'youtube_url'], ['Rutube', 'rutube_url']]
    .map(([n, k]) => [n, str(settings[k])])
    .filter(([, v]) => /^https?:\/\//.test(v));
  if (channels.length) L.push(`- Каналы: ${channels.map(([n, v]) => `${n} ${v}`).join(' · ')}`);
  L.push('');

  if (complexes.length) {
    L.push('## Города');
    for (const city of cities) {
      const list = complexes.filter((c) => c.city === city);
      const prices = list.map((c) => Number(c.priceFrom)).filter((x) => x > 0);
      const flats = list.reduce((n, c) => n + (Number(c.count) || 0), 0);
      const hub = landings.find((l) => l.h1 === `Новостройки ${{ Анапа: 'Анапы', Новороссийск: 'Новороссийска', Краснодар: 'Краснодара', Майкоп: 'Майкопа' }[city] || city}`);
      L.push(`- ${city}: ${list.length} ЖК, квартир в продаже: ${flats.toLocaleString('ru-RU')}${prices.length ? `, цены от ${rub(Math.min(...prices))}` : ''}${hub ? ` — ${siteUrl}${hub.path}` : ''}`);
    }
    L.push('');
    L.push('## Жилые комплексы');
    for (const c of complexes) {
      const raw = c.raw || {};
      const builder = str(raw.content?.builderName) || str(raw.builder?.name);
      L.push(`### ЖК «${c.name}», ${c.city || ''}`.trim());
      L.push(`- Страница: ${siteUrl}/complex/${encodeURIComponent(c.slug)}`);
      if (c.address) L.push(`- Адрес: ${c.address}`);
      if (builder) L.push(`- Застройщик: ${builder}`);
      if (raw.housingType === 'aparthotel') L.push('- Формат: апартаменты (гостиничный комплекс)');
      const dl = deadlinesText(raw);
      if (dl) L.push(`- Срок: ${dl}`);
      if (Number(c.priceFrom) > 0) L.push(`- Цены: от ${rub(c.priceFrom)}${Number(c.priceTo) > Number(c.priceFrom) ? ` до ${rub(c.priceTo)}` : ''}`);
      const rp = roomPrices(raw);
      if (rp.length) L.push(`- По комнатности: ${rp.join('; ')}`);
      if (Number(c.count) > 0) L.push(`- Квартир в продаже: ${c.count}`);
      const tagline = str(raw.content?.tagline);
      if (tagline) L.push(`- Коротко: ${tagline}`);
      const highlights = Array.isArray(raw.content?.highlights) ? raw.content.highlights.map(str).filter(Boolean) : [];
      if (highlights.length) L.push(`- Особенности: ${highlights.slice(0, 6).join('; ')}`);
      L.push('');
    }
  }

  if (howto?.steps?.length) {
    L.push('## Как купить квартиру через агентство');
    howto.steps.forEach((t, i) => L.push(`${i + 1}. ${t}`));
    L.push(`Подробно: ${siteUrl}/kak-my-rabotaem`, '');
  }
  L.push('## Ипотека');
  L.push(`- Для новостроек доступны семейная и базовая ипотека; ипотечный калькулятор и программы: ${siteUrl}/mortgage. Точную ставку подтверждает банк.`);
  L.push('- На апартаменты льготные программы, как правило, не распространяются.', '');
  L.push('## Земельные участки');
  L.push(`- Подбор участков под ИЖС, садоводство и вложение по заявке: ${siteUrl}/uchastki`, '');

  const faq = [...homeFaq, ...(howto?.faq || [])].filter((f) => f?.q && f?.a);
  if (faq.length) {
    L.push('## Частые вопросы');
    for (const f of faq) L.push(`### ${f.q}`, f.a, '');
  }
  if (landings.length) {
    L.push('## Подборки');
    for (const l of landings) L.push(`- ${l.h1}: ${siteUrl}${l.path}`);
    L.push('');
  }
  L.push('## Правовая информация');
  L.push(`- Политика обработки персональных данных: ${siteUrl}/privacy`);
  L.push(`- Пользовательское соглашение: ${siteUrl}/terms`);
  L.push('');
  return L.join('\n');
}

async function main() {
  if (process.env.SKIP_PRERENDER === '1') {
    console.log('[prerender-seo] SKIP_PRERENDER=1 — пропуск.');
    return;
  }

  // На сервере домен передаёт deploy/yugaktsent/scripts/prerender-web.sh (из api.env); запасной — основной домен
  const siteUrl = trimSlash(process.env.VITE_PUBLIC_SITE_URL || process.env.PUBLIC_SITE_URL || 'https://www.ugakcent.ru');
  const siteBrand = (process.env.VITE_DEFAULT_BRAND || process.env.SITE_BRAND || 'Южный акцент').trim();
  const apiBase = trimSlash(process.env.PRERENDER_API_BASE || `${siteUrl}/api/v1`);
  const maxComplex = Math.max(1, Math.min(5000, Number(process.env.PRERENDER_MAX_COMPLEX) || 500));

  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    console.error('[prerender-seo] Нет dist/index.html. Сначала выполните vite build.');
    process.exit(1);
  }
  // Чистый шаблон Vite храним отдельно: скрипт перезапускается на сервере после синхронизации
  // фидов, а index.html к тому моменту уже пропатчен
  const templatePath = path.join(distDir, 'spa-template.html');
  if (!fs.existsSync(templatePath)) fs.copyFileSync(indexPath, templatePath);
  let baseHtml = fs.readFileSync(templatePath, 'utf8');
  // Шаблон, собранный до переезда (старый адрес в og:url/og:image) или без подстановки домена, — приводим к siteUrl
  for (const legacy of ['https://yugaktsent.neeklo.ru', '__LG_SITE_URL__']) {
    if (legacy !== siteUrl) baseHtml = baseHtml.split(legacy).join(siteUrl);
  }
  const ssrMod = await loadSsr(apiBase);
  let settings = {};
  try {
    const raw = await fetchJson(`${apiBase}/content/settings`);
    for (const x of Object.values(raw || {}).flat()) if (x?.key) settings[x.key] = x.value;
  } catch { /* без настроек — без телефона, адреса и кодов подтверждения */ }
  // Подтверждение Яндекс Вебмастера и Search Console из «Интеграций» — во всех страницах
  const verify = [
    ['yandex-verification', settings.yandex_verification],
    ['google-site-verification', settings.google_site_verification],
  ]
    .filter(([, v]) => typeof v === 'string' && /^[\w-]{6,80}$/.test(v.trim()))
    .map(([name, v]) => `<meta name="${name}" content="${escapeAttr(v.trim())}">`)
    .join('\n    ');
  if (verify) baseHtml = baseHtml.replace(/<meta\s+charset[^>]+>/i, (m) => `${m}\n    ${verify}`);
  const ssr = ssrMod?.render ?? null;

  // Копия src/shared/lib/service-area.ts — менять вместе
  const SERVICE_AREA_GENITIVE = 'Анапы, Новороссийска, Краснодара и Майкопа';
  const SERVICE_AREA_PREPOSITIONAL = 'Анапе, Новороссийске, Краснодаре и Майкопе';
  // ≤ 65 знаков: длинные заголовки поисковики обрезают (аудит 10.12, п. 22)
  const homeTitle = fitTitle(`${siteBrand} — новостройки ${SERVICE_AREA_GENITIVE}`);
  const homeDesc = `Агентство недвижимости «Южный акцент» в Анапе: новостройки ${SERVICE_AREA_GENITIVE} с актуальными ценами застройщиков, подбор, консультация и показ.`;
  // Главную собираем в памяти и пишем одним атомарным rename — nginx не отдаст полуготовый файл
  let homeHtml = patchHtmlHead(baseHtml, {
    title: homeTitle,
    description: homeDesc,
    canonical: `${siteUrl}/`,
  });
  const siteHost = new URL(siteUrl).host;
  // Реквизиты организации — одно имя во всей разметке (копия src/shared/seo/org.ts — менять вместе)
  const ORG_NAME = 'Южный акцент';
  const ORG_TAX_ID = '860322641351';
  const orgEmail = (typeof settings.email === 'string' && settings.email.trim()) || 'ug.akcent@gmail.com';
  // Каналы из настроек сайта; нет строки в базе — адрес заказчика по умолчанию, пустая строка — канал скрыт
  const defaultSocial = ssrMod?.DEFAULT_SOCIAL_URLS || {};
  const orgSameAs = ['max_url', 'telegram_url', 'youtube_url', 'vk_url', 'dzen_url', 'rutube_url']
    .map((k) => (k in settings ? settings[k] : defaultSocial[k]))
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter((v) => /^https?:\/\//i.test(v));
  const sv = (k) => (typeof settings[k] === 'string' ? settings[k].trim() : '');
  // Вход для orgJsonLd (src/shared/seo/structured-seo.ts): реквизиты ИП, часы работы, весь регион
  const orgInput = {
    siteUrl,
    brand: siteBrand,
    legalName: ORG_NAME,
    alternateNames: ['Юг Акцент', 'ЮгАкцент'],
    legalEntity: sv('legal_entity') || null,
    ogrn: /^\d{13,15}$/.test(sv('ogrn')) ? sv('ogrn') : null,
    taxID: /^\d{10,12}$/.test(sv('inn')) ? sv('inn') : ORG_TAX_ID,
    email: orgEmail,
    sameAs: orgSameAs,
    logo: `${siteUrl}/logo-yug-aktsent.png`,
    phone: sv('phone_main') || null,
    address: sv('address') || null,
    city: 'Анапа',
    areaServed: ['Анапа', 'Новороссийск', 'Краснодар', 'Майкоп'],
    workHours: sv('work_hours') || null,
  };
  if (ssrMod?.homeJsonLd) {
    homeHtml = injectHead(homeHtml, jsonLdTag(ssrMod.homeJsonLd(orgInput), 'lg-seo-jsonld', '/'));
  }
  // Частые вопросы главной (текст из настроек home_faq, пусто — стандартный список) — для поиска и ИИ-ответов
  if (ssrMod?.parseHomeFaq && ssrMod?.faqJsonLd) {
    homeHtml = injectHead(homeHtml, jsonLdTag(ssrMod.faqJsonLd(ssrMod.parseHomeFaq(settings.home_faq)), 'lg-home-faq-jsonld', '/'));
  }
  let homeKeep = null;
  try {
    const hero = await homeHeroImage(apiBase);
    const tag = hero ? preloadImageTag(hero, '100vw', siteHost) : '';
    homeKeep = preloadHref(tag);
    if (tag) {
      homeHtml = injectHead(homeHtml, tag);
      console.log(`[prerender-seo] preload героя главной: ${hero}`);
    }
  } catch (e) {
    console.warn(`[prerender-seo] preload героя пропущен (${e.message}).`);
  }
  writeAtomic(indexPath, await withShell(ssr, homeHtml, '/', homeKeep));

  let catalogPreload = '';
  try {
    const img = await catalogFirstImage(apiBase);
    catalogPreload = img ? preloadImageTag(img, '(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 640px) 46vw, 86vw', siteHost) : '';
  } catch (e) {
    console.warn(`[prerender-seo] preload каталога пропущен (${e.message}).`);
  }
  writeRaw(
    'catalog',
    await withShell(
      ssr,
      patchHtmlHead(injectHead(baseHtml, catalogPreload), {
        title: fitTitle(`Каталог новостроек ${SERVICE_AREA_GENITIVE}`, siteBrand),
        description: `Жилые комплексы и квартиры ${SERVICE_AREA_GENITIVE}: подбор по городу, цене, комнатности и сроку сдачи, цены и планировки застройщиков.`,
        canonical: `${siteUrl}/catalog`,
      }),
      '/catalog',
      preloadHref(catalogPreload),
    ),
  );

  // Статические страницы: свой title/description/canonical прямо в HTML, без JS
  const STATIC_PAGES = [
    ['about', `О компании «${siteBrand}» — агентство недвижимости в Анапе`, `${siteBrand}, агентство недвижимости в Анапе: подбор новостроек ${SERVICE_AREA_GENITIVE}, проверка документов, сопровождение сделки и помощь с ипотекой.`],
    ['mortgage', `Ипотека на новостройки юга | ${siteBrand}`, `Ипотечный калькулятор и подбор программы: семейная ипотека (от 6 до 10% — по числу детей) и базовая на новостройки ${SERVICE_AREA_GENITIVE}. Поможем с одобрением.`],
    ['contacts', `Контакты агентства недвижимости в Анапе | ${siteBrand}`, `Офис «${siteBrand}» в Анапе: адрес на карте, телефоны, мессенджеры. Консультация по подбору новостроек бесплатная.`],
    ['news', `Новости недвижимости | ${siteBrand}`, `Новости рынка недвижимости ${SERVICE_AREA_GENITIVE}, проектов и застройщиков.`],
    ['map', `Новостройки на карте | ${siteBrand}`, `Жилые комплексы ${SERVICE_AREA_GENITIVE} на карте: цены, сроки сдачи и квартиры в продаже.`],
    ['privacy', `Политика обработки персональных данных | ${siteBrand}`, `Какие персональные данные обрабатывает сайт «${siteBrand}», зачем, сколько хранит и как отозвать согласие.`],
    ['personal-data-consent', `Согласие на обработку персональных данных | ${siteBrand}`, `Текст согласия на обработку персональных данных при отправке заявки на сайте «${siteBrand}».`],
    ['cookies', `Cookie и аналитика на сайте | ${siteBrand}`, `Какие записи сайт «${siteBrand}» хранит в браузере и какие сторонние сервисы загружает.`],
    ['terms', `Пользовательское соглашение | ${siteBrand}`, `Условия использования сайта «${siteBrand}»: статус сведений об объектах, права и ответственность.`],
  ];
  STATIC_PAGES.push([
    'catalog/apartments',
    fitTitle('Квартиры в новостройках: Анапа, Новороссийск, Краснодар, Майкоп', siteBrand),
    `Квартиры в новостройках ${SERVICE_AREA_GENITIVE} списком: студии, 1-, 2- и 3-комнатные, цены застройщиков и планировки.`,
  ]);
  // Страницы пишутся ниже, когда загружен список ЖК (ссылки и разметка в теле страницы)
  // Служебные и личные страницы: в индекс не нужны
  for (const rel of ['favorites', 'login', 'admin']) {
    writeHtml(rel, baseHtml, {
      title: rel === 'favorites' ? `Избранное | ${siteBrand}` : `Вход для сотрудников | ${siteBrand}`,
      description: `Служебная страница сайта «${siteBrand}».`,
      canonical: `${siteUrl}/${rel}`,
      robots: 'noindex, nofollow',
    });
  }

  // Оболочки для nginx: spa.html — известные динамические маршруты (/apartment/:id и т.п.):
  // без canonical и без noindex (мета ставит приложение; noindex в исходном HTML Google
  // может счесть окончательным). 404.html — неизвестные адреса, отдаются с кодом 404.
  const shell = patchHtmlHead(baseHtml, {
    title: siteBrand,
    description: homeDesc,
    canonical: `${siteUrl}/`,
  })
    .replace(/\s*<link\s+rel="canonical"[^>]*>/i, '')
    .replace(/\s*<meta\s+name="robots"[^>]*>/i, '')
    .replace(/\s*<meta\s+property="og:url"[^>]*>/i, '');
  writeAtomic(path.join(distDir, 'spa.html'), shell);
  fs.writeFileSync(
    path.join(distDir, '404.html'),
    shell
      .replace(/<title>[^<]*<\/title>/i, `<title>Страница не найдена | ${escapeAttr(siteBrand)}</title>`)
      .replace(/<meta\s+charset[^>]+>/i, (m) => `${m}\n    <meta name="robots" content="noindex, follow">`),
    'utf8',
  );

  let complexes = [];
  try {
    complexes = await loadBlockSlugs(apiBase, maxComplex);
    console.log(`[prerender-seo] API: ${complexes.length} ЖК (лимит ${maxComplex}).`);
  } catch (e) {
    console.warn(`[prerender-seo] Не удалось загрузить список ЖК (${e.message}). Только / и /catalog.`);
  }

  // Каталог записан раньше списка ЖК — дописываем ему разметку сейчас (С3)
  {
    const catalogFile = path.join(distDir, 'catalog', 'index.html');
    if (fs.existsSync(catalogFile)) {
      const cur = fs.readFileSync(catalogFile, 'utf8');
      if (!cur.includes('id="lg-seo-jsonld"')) {
        writeAtomic(catalogFile, injectHead(cur, jsonLdTag(catalogJsonLd(siteUrl, complexes), 'lg-seo-jsonld', '/catalog')));
      }
    }
  }

  for (const c of complexes) {
    const cText = ssrMod?.complexSeoText
      ? ssrMod.complexSeoText({ name: c.name, city: c.city, priceFrom: c.priceFrom, offerCount: c.count, description: c.description, brand: siteBrand })
      : { title: `${c.name} — ЖК`, description: plainFromMaybeHtml(c.description, 200) || `ЖК ${c.name}: квартиры, планировки, инфраструктура.` };
    const coverTag = c.cover ? preloadImageTag(c.cover, '(min-width: 1024px) 66vw, 100vw', siteHost) : '';
    writeRaw(
      `complex/${c.slug}`,
      await withShell(
        ssr,
        patchOgImage(
          patchHtmlHead(
            injectHead(
              injectHead(baseHtml, coverTag),
              ssrMod?.complexJsonLd
                ? jsonLdTag(
                    ssrMod.complexJsonLd({
                      slug: c.slug,
                      name: c.name,
                      description: plainFromMaybeHtml(c.description, 300) || null,
                      address: c.address,
                      city: c.city,
                      image: c.cover,
                      priceFrom: c.priceFrom,
                      priceTo: c.priceTo,
                      offerCount: c.count,
                      lat: c.lat,
                      lng: c.lng,
                      siteUrl,
                      brand: siteBrand,
                    }),
                    'lg-entity-seo-jsonld',
                  )
                : '',
            ),
            {
              title: fitTitle(cText.title, siteBrand),
              description: cText.description,
              canonical: `${siteUrl}/complex/${encodeURIComponent(c.slug)}`,
            },
          ),
          c.cover,
        ),
        `/complex/${encodeURIComponent(c.slug)}`,
        preloadHref(coverTag),
      ),
    );
  }

  let landings = [];
  try {
    landings = await writeLandingPages({ mod: ssrMod, baseHtml, siteUrl, siteBrand, apiBase, complexes, settings });
  } catch (e) {
    console.warn(`[prerender-seo] посадочные пропущены (${e.message}).`);
  }

  if (ssrMod?.apartmentSeo && process.env.SKIP_APARTMENTS !== '1') {
    try {
      const n = await writeApartmentPages(apiBase, baseHtml, ssrMod, siteUrl, siteBrand);
      console.log(`[prerender-seo] квартиры: ${n} страниц.`);
    } catch (e) {
      console.warn(`[prerender-seo] квартиры пропущены (${e.message}) — остаются прежние страницы.`);
    }
  }

  let newsSlugs = [];
  const newsItems = [];
  try {
    const j = await fetchJson(`${apiBase}/news?page=1&per_page=100`);
    const rows = Array.isArray(j) ? j : j.data || [];
    for (const n of rows) {
      if (!n?.slug || String(n.slug).includes('/') || String(n.slug).includes('..')) continue;
      newsSlugs.push(n.slug);
      newsItems.push({ slug: n.slug, title: n.title || n.slug, publishedAt: n.publishedAt || n.createdAt || null });
      // SEO-поля из админки, иначе заголовок и начало текста; та же разметка NewsArticle, что ставит NewsDetail.tsx
      const description =
        (typeof n.seoDescription === 'string' && n.seoDescription.trim()) ||
        plainFromMaybeHtml(n.excerpt || n.summary || n.body || n.content || '', 200) ||
        `Новость «${siteBrand}».`;
      const image = typeof n.imageUrl === 'string' && n.imageUrl
        ? (n.imageUrl.startsWith('/') ? `${siteUrl}${n.imageUrl}` : n.imageUrl)
        : null;
      const canonical = `${siteUrl}/news/${encodeURIComponent(n.slug)}`;
      const published = n.publishedAt || n.createdAt || undefined;
      const jsonLd = jsonLdTag(
        {
          '@context': 'https://schema.org',
          '@type': 'NewsArticle',
          headline: n.title || n.slug,
          description,
          datePublished: published,
          dateModified: n.updatedAt || published,
          mainEntityOfPage: canonical,
          ...(image ? { image: [image] } : {}),
          publisher: { '@type': 'Organization', '@id': `${siteUrl}/#org`, name: ORG_NAME, url: `${siteUrl}/` },
        },
        'lg-entity-seo-jsonld',
      );
      const newsTitle = n.title || n.slug;
      const crumbsLd = jsonLdTag(
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Главная', item: `${siteUrl}/` },
            { '@type': 'ListItem', position: 2, name: 'Новости', item: `${siteUrl}/news` },
            { '@type': 'ListItem', position: 3, name: newsTitle, item: canonical },
          ],
        },
        'lg-static-jsonld',
      );
      let dateText = '';
      if (published) {
        const d = new Date(published);
        if (!Number.isNaN(d.getTime())) {
          dateText = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' });
        }
      }
      // h1, дата и текст новости прямо в HTML — без JS поисковик видел пустую страницу
      const shell = staticShellHtml({
        h1: newsTitle,
        lead: dateText,
        paragraphs: htmlToParagraphs(n.body || n.content || ''),
        links: [['/news', 'Все новости'], ['/catalog', 'Новостройки']],
      });
      const newsHtml = patchOgImage(
        patchHtmlHead(injectHead(injectHead(baseHtml, jsonLd), crumbsLd), {
          title: fitTitle((typeof n.seoTitle === 'string' && n.seoTitle.trim()) || newsTitle, siteBrand),
          description,
          canonical,
        }),
        image,
      )
        .replace(/<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i, '<meta property="og:type" content="article" />')
        .replace(/<div id="root">/, (m) => `${shell}\n    ${m}`);
      writeRaw(`news/${n.slug}`, newsHtml);
    }
    console.log(`[prerender-seo] API: ${newsSlugs.length} новостей.`);
  } catch (e) {
    console.warn(`[prerender-seo] Новости не загружены (${e.message}).`);
  }

  // Статические страницы: title/description/canonical + тело страницы и разметка прямо в HTML
  {
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const phone = str(settings.phone_main);
    const email = str(settings.email);
    const office = str(settings.address);
    const contactFacts = [
      phone && ['Телефон', phone],
      str(settings.phone_secondary) && ['Телефон (мобильный)', str(settings.phone_secondary)],
      email && ['Почта', email],
      office && ['Офис', office],
      str(settings.work_hours) && ['Часы работы', str(settings.work_hours)],
    ].filter(Boolean);
    const catalogStats = {
      complexes: complexes.length,
      flats: complexes.reduce((n, c) => n + (Number(c.count) || 0), 0),
      cities: [...new Set(complexes.map((c) => c.city).filter(Boolean))],
      date: new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' }),
    };
    // Город и общие посадочные — в ссылки статических страниц (перелинковка)
    const landingLinks = landings.filter((l) => /^\/novostroyki(\/[a-z]+)?$/.test(l.path) || l.path === '/uchastki').map((l) => [l.path, l.h1]);
    const complexLinks = complexes.slice(0, 40).map((c) => [`/complex/${encodeURIComponent(c.slug)}`, `ЖК «${c.name}»${c.city ? `, ${c.city}` : ''}`]);
    const org = ssrMod?.orgJsonLd
      ? { '@context': 'https://schema.org', ...ssrMod.orgJsonLd(orgInput) }
      : {
          '@context': 'https://schema.org',
          '@type': 'RealEstateAgent',
          '@id': `${siteUrl}/#org`,
          name: ORG_NAME,
          alternateName: ['Юг Акцент', 'ЮгАкцент'],
          url: `${siteUrl}/`,
          taxID: ORG_TAX_ID,
          email: orgEmail,
          ...(orgSameAs.length ? { sameAs: orgSameAs } : {}),
          areaServed: ['Анапа', 'Новороссийск', 'Краснодар', 'Майкоп'],
          ...(phone ? { telephone: phone } : {}),
          ...(office ? { address: { '@type': 'PostalAddress', streetAddress: office, addressLocality: 'Анапа', addressCountry: 'RU' } } : {}),
        };
    const BODIES = {
      about: {
        h1: 'О компании «Южный акцент»',
        lead: `Агентство недвижимости в Анапе. Подбираем квартиры в новостройках ${SERVICE_AREA_GENITIVE}.`,
        paragraphs: [
          'Помогаем выбрать жилой комплекс и квартиру под бюджет и цель покупки, показываем объекты, проверяем документы застройщика и сопровождаем сделку.',
          'Подбираем ипотечную программу и помогаем с одобрением. Консультация бесплатная.',
          // Факты для нейропоиска — только из данных каталога и реквизитов в настройках
          ...(catalogStats.complexes
            ? [`В каталоге ${catalogStats.complexes} жилых комплексов${catalogStats.flats ? ` и ${catalogStats.flats.toLocaleString('ru-RU')} квартир в продаже` : ''} (${catalogStats.cities.join(', ')}); данные застройщиков на ${catalogStats.date}.`]
            : []),
        ],
        facts: [
          ...contactFacts,
          ...(str(settings.legal_entity) ? [['Оператор', str(settings.legal_entity)]] : []),
          ...(str(settings.inn) ? [['ИНН', str(settings.inn)]] : []),
          ...(str(settings.ogrn) ? [[str(settings.ogrn).length === 15 ? 'ОГРНИП' : 'ОГРН', str(settings.ogrn)]] : []),
        ],
        links: [['/catalog', 'Новостройки'], ['/kak-my-rabotaem', 'Как мы работаем'], ['/mortgage', 'Ипотека'], ['/contacts', 'Контакты'], ...landingLinks],
        ld: org,
      },
      contacts: {
        h1: 'Контакты',
        lead: `Офис «${siteBrand}» в Анапе. Консультация по подбору новостроек бесплатная.`,
        // Тот же смысл, что на странице «Контакты» (С2: без JS поисковик видел ~300 знаков)
        paragraphs: [
          'Приезжайте в офис: покажем подборку на большом экране, разберём планировки и документы. Консультация бесплатная, записываться заранее не нужно.',
          `Подбираем квартиры в новостройках ${SERVICE_AREA_GENITIVE}, записываем на показ, помогаем с ипотекой и сопровождаем сделку.`,
        ],
        facts: contactFacts,
        links: [['/catalog', 'Новостройки'], ['/mortgage', 'Ипотека'], ['/about', 'О компании'], ['/kak-my-rabotaem', 'Как мы работаем'], ...landingLinks, ...complexLinks.slice(0, 16)],
        ld: org,
      },
      mortgage: {
        h1: 'Ипотека на новостройки',
        lead: `Рассчитайте платёж и подберите программу для покупки квартиры в новостройке ${SERVICE_AREA_GENITIVE}.`,
        paragraphs: [
          'Калькулятор считает ежемесячный платёж, сумму кредита и переплату по стоимости квартиры, первому взносу и сроку.',
          'Программы: семейная ипотека (ставка зависит от числа детей: 10% — один ребёнок, 8% — двое, 6% — трое и больше) и базовая ипотека. Точную ставку подтверждает банк — менеджер поможет подать заявку.',
        ],
        facts: contactFacts.slice(0, 1),
        links: [['/catalog', 'Новостройки с ценами'], ...landingLinks],
      },
      map: {
        h1: 'Новостройки на карте',
        lead: `Жилые комплексы ${SERVICE_AREA_GENITIVE} на карте с ценами и сроками сдачи.`,
        links: complexLinks,
      },
      news: {
        h1: 'Новости недвижимости',
        lead: `Новости рынка недвижимости ${SERVICE_AREA_GENITIVE}.`,
        // Список новостей ссылками — без JS поисковик находит статьи и с /news, не только из sitemap
        links: [
          ...newsItems.map((n) => [`/news/${encodeURIComponent(n.slug)}`, n.title]),
          ['/catalog', 'Новостройки'],
        ],
      },
      'catalog/apartments': {
        h1: 'Квартиры в новостройках',
        lead: `Квартиры в новостройках ${SERVICE_AREA_GENITIVE}: студии, 1-, 2- и 3-комнатные с ценами застройщиков.`,
        links: [...landings.filter((l) => l.kind === 'rooms').map((l) => [l.path, l.h1]), ...complexLinks],
      },
    };
    for (const [rel, title, description] of STATIC_PAGES) {
      const body = BODIES[rel] || { h1: title.split(' | ')[0], lead: description };
      const crumbs = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Главная', item: `${siteUrl}/` },
          { '@type': 'ListItem', position: 2, name: body.h1, item: `${siteUrl}/${rel}` },
        ],
      };
      const ld = [crumbs, ...(body.ld ? [body.ld] : [])];
      const head = patchHtmlHead(injectHead(baseHtml, jsonLdTag(ld, 'lg-static-jsonld')), {
        title,
        description,
        canonical: `${siteUrl}/${rel}`,
      });
      // Юридические страницы — полный текст той же React-страницей (С2); без SSR — короткая оболочка
      let html = SSR_TEXT_PAGES.has(rel) && ssr ? await withShell(ssr, head, `/${rel}`) : head;
      if (html === head) {
        const shell = staticShellHtml(body);
        html = head.replace(/<div id="root">/, (m) => `${shell}\n    ${m}`);
      }
      const dir = path.join(distDir, rel);
      fs.mkdirSync(dir, { recursive: true });
      writeAtomic(path.join(dir, 'index.html'), html);
    }
  }

  // Визитки экспертов: превью ссылки в Telegram/MAX должно работать без JS
  const experts = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../src/shared/experts/expert-seo.json'), 'utf8'),
  );
  for (const e of experts) {
    const person = {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: String(e.title).split(/[—|–,]/)[0].trim(),
      description: e.description,
      url: `${siteUrl}/experts/${e.slug}`,
      worksFor: { '@type': 'RealEstateAgent', '@id': `${siteUrl}/#org`, name: ORG_NAME, url: `${siteUrl}/` },
    };
    const shell = staticShellHtml({ h1: e.title, lead: e.description, links: [['/catalog', 'Новостройки'], ['/contacts', 'Контакты']] });
    const html = patchHtmlHead(injectHead(baseHtml, jsonLdTag(person, 'lg-static-jsonld')), {
      title: fitTitle(e.title, siteBrand),
      description: e.description,
      canonical: `${siteUrl}/experts/${e.slug}`,
    }).replace(/<div id="root">/, (m) => `${shell}\n    ${m}`);
    const dir = path.join(distDir, `experts/${e.slug}`);
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, 'index.html'), html);
  }

  const sitemap = buildSitemapXml(
    siteUrl,
    complexes.map((c) => c.slug),
    [
      '/personal-data-consent',
      ...experts.map((e) => `/experts/${e.slug}`),
      ...newsSlugs.map((slug) => `/news/${encodeURIComponent(slug)}`),
      ...landings.map((l) => l.path),
    ],
  );
  writeAtomic(path.join(distDir, 'sitemap.xml'), sitemap);

  const llmsInput = { siteUrl, siteBrand, settings, complexes, experts, hasNews: newsSlugs.length > 0, news: newsItems, landings, now: new Date() };
  writeAtomic(path.join(distDir, 'llms.txt'), buildLlmsTxt(llmsInput));
  let howto = null;
  try {
    const def = ssrMod?.landingDefs?.().find((d) => d.kind === 'howto');
    const p = def ? ssrMod.buildLanding(def, [], { siteUrl, brand: siteBrand, address: settings.address || null, workHours: settings.work_hours || null }) : null;
    howto = p ? { steps: p.sections[0]?.items || [], faq: p.faq } : null;
  } catch { /* без раздела «Как купить» */ }
  writeAtomic(path.join(distDir, 'llms-full.txt'), buildLlmsFullTxt({ ...llmsInput, howto, homeFaq: ssrMod?.parseHomeFaq ? ssrMod.parseHomeFaq(settings.home_faq) : [] }));

  // IndexNow (Яндекс, Bing): файл ключа в корне сайта — ключ из настройки indexnow_key («Аналитика»)
  const indexNowKey = typeof settings.indexnow_key === 'string' ? settings.indexnow_key.trim() : '';
  if (/^[A-Za-z0-9-]{8,128}$/.test(indexNowKey)) writeAtomic(path.join(distDir, `${indexNowKey}.txt`), indexNowKey);

  const robots = buildRobotsTxt(siteUrl);
  writeAtomic(path.join(distDir, 'robots.txt'), robots);

  console.log('[prerender-seo] Готово: index.html, catalog/, complex/*/, experts/*/, novostroyki/*, uchastki/*, sitemap.xml, robots.txt, llms.txt, llms-full.txt');
}

// Запуск только как скрипта: при импорте (тесты) main не выполняется
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // SSR-модуль оставляет открытые таймеры (react-query) — без явного выхода процесс висел до таймаута 300 с
  main().then(
    () => process.exit(0),
    (e) => {
      console.error('[prerender-seo]', e);
      process.exit(1);
    },
  );
}
