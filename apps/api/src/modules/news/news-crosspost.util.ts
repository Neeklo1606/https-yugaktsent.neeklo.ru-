/**
 * Кросспостинг новостей: Telegram-канал, канал MAX, стена сообщества ВКонтакте, RSS для Дзена.
 * Здесь только чистые функции (без Nest и БД), чтобы формат постов, экранирование,
 * обрезка и разбор ошибок проверялись юнит-тестами.
 *
 * Правила:
 * - всё выключено, пока в «Ключах и подключениях» не включён переключатель и не заданы токен и канал;
 * - токен никогда не попадает в лог и в текст ошибки;
 * - ссылки в постах — только https.
 */
import { HttpChannelError, maxApiBase, type FetchLike } from '../requests/lead-channels';
import { normalizeVkGroupRef } from './news-vk.util';

export type CrosspostChannel = 'telegram' | 'max' | 'vk';
export const CROSSPOST_CHANNELS: CrosspostChannel[] = ['telegram', 'max', 'vk'];

/* ─────────────── Настройки ─────────────── */

export const NEWS_CROSSPOST_SETTING_KEYS = [
  'news_crosspost_tg_enabled',
  'news_crosspost_tg_chat_id',
  'news_crosspost_tg_bot_token',
  'news_crosspost_max_enabled',
  'news_crosspost_max_chat_id',
  'news_crosspost_vk_enabled',
  'news_crosspost_vk_group_id',
  'news_crosspost_vk_token',
  // Токены ботов заявок — переиспользуются, если отдельный не задан
  'telegram_bot_token',
  'max_bot_token',
] as const;

export type NewsCrosspostSettings = Partial<Record<(typeof NEWS_CROSSPOST_SETTING_KEYS)[number], string>>;

const isOn = (v?: string | null) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
const filled = (v?: string | null) => Boolean(v && v.trim());

/**
 * Канал Telegram: «@username», ссылка t.me/username или числовой id (-100…).
 * Приватные ссылки-приглашения (t.me/+…) боту не подходят — возвращаем null.
 */
export function normalizeTelegramChatId(raw?: string | null): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^-?\d{5,20}$/.test(s)) return s;
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t|telegram)\.me\//i, '').replace(/\/+$/, '');
  s = s.replace(/^@/, '');
  if (/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s)) return `@${s}`;
  return null;
}

/** Канал MAX: числовой chat_id (у каналов и групп — отрицательный). */
export function normalizeMaxChatId(raw?: string | null): string | null {
  const s = String(raw ?? '').trim();
  return /^-?\d{1,20}$/.test(s) ? s : null;
}

export function telegramToken(s: NewsCrosspostSettings): string {
  return String(s.news_crosspost_tg_bot_token || s.telegram_bot_token || '').trim();
}

export function telegramCrosspostEnabled(s: NewsCrosspostSettings): boolean {
  return isOn(s.news_crosspost_tg_enabled) && filled(telegramToken(s)) && normalizeTelegramChatId(s.news_crosspost_tg_chat_id) != null;
}

export function maxCrosspostEnabled(s: NewsCrosspostSettings): boolean {
  return isOn(s.news_crosspost_max_enabled) && filled(s.max_bot_token) && normalizeMaxChatId(s.news_crosspost_max_chat_id) != null;
}

export function vkGroupRef(s: NewsCrosspostSettings): string | null {
  return normalizeVkGroupRef(s.news_crosspost_vk_group_id);
}

export function vkCrosspostEnabled(s: NewsCrosspostSettings): boolean {
  return isOn(s.news_crosspost_vk_enabled) && filled(s.news_crosspost_vk_token) && vkGroupRef(s) != null;
}

/** Состояние для админки: только «задано / не задано», без значений секретов. */
export function crosspostStatus(s: NewsCrosspostSettings) {
  return {
    telegram: {
      enabled: telegramCrosspostEnabled(s),
      switchOn: isOn(s.news_crosspost_tg_enabled),
      tokenSet: filled(telegramToken(s)),
      ownToken: filled(s.news_crosspost_tg_bot_token),
      chatSet: filled(s.news_crosspost_tg_chat_id),
      chatValid: normalizeTelegramChatId(s.news_crosspost_tg_chat_id) != null,
    },
    max: {
      enabled: maxCrosspostEnabled(s),
      switchOn: isOn(s.news_crosspost_max_enabled),
      tokenSet: filled(s.max_bot_token),
      chatSet: filled(s.news_crosspost_max_chat_id),
      chatValid: normalizeMaxChatId(s.news_crosspost_max_chat_id) != null,
    },
    vk: {
      enabled: vkCrosspostEnabled(s),
      switchOn: isOn(s.news_crosspost_vk_enabled),
      tokenSet: filled(s.news_crosspost_vk_token),
      chatSet: filled(s.news_crosspost_vk_group_id),
      chatValid: vkGroupRef(s) != null,
    },
  };
}

/* ─────────────── Текст ─────────────── */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…' };

/** HTML новости → обычный текст с абзацами (теги убираются, сущности раскрываются). */
export function newsHtmlToPlain(html?: string | null): string {
  if (!html) return '';
  return html
    .replace(/\r\n?/g, '\n')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
      if (code[0] === '#') {
        const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Экранирование для parse_mode=HTML (Telegram, MAX) и для XML. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Обрезает по границе слова и ставит «…». Длина считается в UTF-16 — так же или строже, чем у Telegram. */
export function truncateText(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  if (max <= 1) return '…'.slice(0, Math.max(max, 0));
  let cut = t.slice(0, max - 1);
  // не разрезаем эмодзи (суррогатную пару)
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const space = cut.search(/\s\S*$/);
  if (space > max * 0.6) cut = cut.slice(0, space);
  return `${cut.replace(/[\s,;:.\-–—]+$/, '')}…`;
}

export function isHttpsUrl(u?: string | null): boolean {
  if (!u) return false;
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
}

export function siteBaseUrl(raw = process.env.PUBLIC_SITE_URL): string {
  return (raw?.trim() || 'https://www.ugakcent.ru').replace(/\/+$/, '');
}

/** Ссылка на новость на сайте; null, если адрес сайта не https. */
export function newsPublicUrl(siteUrl: string, slug: string): string | null {
  const url = `${siteUrl.replace(/\/+$/, '')}/news/${encodeURIComponent(slug)}`;
  return isHttpsUrl(url) ? url : null;
}

/** Обложка как абсолютный https-адрес (Telegram и MAX скачивают её сами). */
export function absoluteImageUrl(siteUrl: string, image?: string | null): string | null {
  const v = String(image ?? '').trim();
  if (!v) return null;
  let abs: string;
  if (/^https?:\/\//i.test(v)) abs = v;
  else if (v.startsWith('//')) abs = `https:${v}`;
  else if (v.startsWith('/')) abs = `${siteUrl.replace(/\/+$/, '')}${v}`;
  else return null;
  try {
    const u = new URL(abs);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface NewsPostInput {
  title: string;
  /** SEO-описание или начало текста. */
  summary: string;
  url: string | null;
  /** Хэштеги в конце поста (например, «#недвижимость #ЮжныйАкцент»). */
  hashtags?: string[];
}

/** Анонс: SEO-описание, если заполнено, иначе текст новости. */
export function newsSummary(row: { seoDescription?: string | null; body?: string | null; rewrittenText?: string | null }): string {
  const seo = row.seoDescription?.trim();
  if (seo) return seo;
  return newsHtmlToPlain(row.body || row.rewrittenText || '');
}

/** Подпись к фото в Telegram — до 1024 символов после разбора разметки. */
export const TELEGRAM_CAPTION_LIMIT = 1024;
export const READ_ON_SITE = 'Читать на сайте';

/**
 * Пост: заголовок жирным, анонс, ссылка «Читать на сайте».
 * Лимит считается по видимому тексту (без тегов), как у Telegram; обрезается только анонс.
 */
export function buildNewsPostHtml(input: NewsPostInput, limit = TELEGRAM_CAPTION_LIMIT): string {
  const title = truncateText(input.title.replace(/\s+/g, ' '), Math.min(250, limit));
  const url = isHttpsUrl(input.url) ? input.url : null;
  const linkVisible = url ? 2 + READ_ON_SITE.length : 0;
  let tags = (input.hashtags ?? []).filter((t) => /^#[\p{L}\p{N}_]{2,40}$/u.test(t)).join(' ');
  if (tags && limit - title.length - linkVisible - tags.length - 4 < 80) tags = '';
  const budget = limit - title.length - linkVisible - 2 - (tags ? tags.length + 2 : 0);
  const summary = budget >= 40 ? truncateText(input.summary, budget) : '';
  let html = `<b>${escapeHtml(title)}</b>`;
  if (summary) html += `\n\n${escapeHtml(summary)}`;
  if (tags) html += `\n\n${escapeHtml(tags)}`;
  if (url) html += `\n\n<a href="${escapeHtml(url)}">${READ_ON_SITE}</a>`;
  return html;
}

/** Видимая длина HTML-поста (как её считает Telegram). */
export function visibleLength(html: string): number {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot);/g, 'x').length;
}

/* ─────────────── Ошибки ─────────────── */

export class TelegramApiError extends Error {
  constructor(
    readonly code: number,
    readonly description: string,
  ) {
    super(`Telegram ${code}: ${description}`);
    this.name = 'TelegramApiError';
  }
}

/** Понятный текст ошибки Telegram для админки (по коду и описанию ответа Bot API). */
export function telegramErrorRu(e: unknown): string {
  if (e instanceof TelegramApiError) {
    const d = e.description.toLowerCase();
    if (e.code === 401 || d.includes('unauthorized')) return 'Неверный токен бота — проверьте токен в «Ключах и подключениях»';
    if (e.code === 404) return 'Неверный токен бота — Telegram не узнал бота';
    if (d.includes('chat not found')) return 'Канал не найден — проверьте адрес канала (например, @ug_akcent) и что бот добавлен в канал';
    if (d.includes('bot is not a member') || d.includes('bot was kicked') || d.includes('not a member'))
      return 'Бот не добавлен в канал — добавьте его администратором канала';
    if (d.includes('not enough rights') || d.includes('administrator') || d.includes('chat_write_forbidden') || d.includes('have no rights') || e.code === 403)
      return 'Бот не админ канала или у него нет права публиковать сообщения';
    if (e.code === 429) return 'Telegram просит подождать (слишком часто) — попробуйте через минуту';
    if (d.includes("can't parse entities")) return 'Telegram не принял оформление текста — сообщите разработчику';
    if (d.includes('too long')) return 'Текст слишком длинный для Telegram';
    if (e.code >= 500) return 'Telegram временно недоступен — попробуйте позже';
    return `Telegram отклонил сообщение: ${e.description.slice(0, 160)}`;
  }
  return networkErrorRu(e, 'Telegram');
}

function networkErrorRu(e: unknown, service: string): string {
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return `${service} не ответил вовремя — попробуйте позже`;
  if (e instanceof HttpChannelError) {
    const s = e.status ?? 0;
    if (s === 401) return 'Неверный токен бота — проверьте токен в «Ключах и подключениях»';
    if (s === 403) return 'Бот не админ канала или у него нет права публиковать сообщения';
    if (s === 404) return 'Канал не найден — проверьте chat_id канала и что бот добавлен в канал';
    if (s === 429) return `${service} просит подождать (слишком часто) — попробуйте через минуту`;
    if (s >= 500) return `${service} временно недоступен — попробуйте позже`;
    if (s) return `${service} отклонил сообщение (код ${s})`;
  }
  return `Нет связи с ${service} — попробуйте позже`;
}

export function maxErrorRu(e: unknown): string {
  return networkErrorRu(e, 'MAX');
}

/** Убирает токен из любого текста перед логом/сохранением. */
export function scrubSecret(text: string, ...secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join('***');
  return out;
}

/* ─────────────── Telegram Bot API ─────────────── */

const TIMEOUT_MS = 10_000;

export async function telegramCall<T = unknown>(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: FetchLike,
): Promise<T> {
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; error_code?: number; description?: string } | null;
  if (!res.ok || !data?.ok) {
    throw new TelegramApiError(data?.error_code ?? res.status, String(data?.description ?? `HTTP ${res.status}`));
  }
  return data.result as T;
}

/** Ошибка из-за картинки (Telegram не смог скачать или разобрать фото) — тогда шлём без фото. */
export function isTelegramPhotoProblem(e: unknown): boolean {
  if (!(e instanceof TelegramApiError) || e.code !== 400) return false;
  const d = e.description.toLowerCase();
  return /photo|image|http url|file identifier|web page content|failed to get|wrong type|dimensions/.test(d);
}

export interface NewsPost {
  html: string;
  photoUrl: string | null;
}

export async function sendTelegramNewsPost(
  token: string,
  chatId: string,
  post: NewsPost,
  fetchImpl: FetchLike,
): Promise<{ messageId: number | null; withPhoto: boolean }> {
  if (post.photoUrl) {
    try {
      const r = await telegramCall<{ message_id?: number }>(token, 'sendPhoto', { chat_id: chatId, photo: post.photoUrl, caption: post.html, parse_mode: 'HTML' }, fetchImpl);
      return { messageId: r?.message_id ?? null, withPhoto: true };
    } catch (e) {
      if (!isTelegramPhotoProblem(e)) throw e;
    }
  }
  const r = await telegramCall<{ message_id?: number }>(token, 'sendMessage', { chat_id: chatId, text: post.html, parse_mode: 'HTML' }, fetchImpl);
  return { messageId: r?.message_id ?? null, withPhoto: false };
}

/** Проверка без публикации: бот существует, канал найден, бот — админ с правом публиковать. */
export async function checkTelegramChannel(token: string, chatId: string, fetchImpl: FetchLike): Promise<{ bot: string; chat: string }> {
  const me = await telegramCall<{ id: number; username?: string }>(token, 'getMe', {}, fetchImpl);
  const chat = await telegramCall<{ title?: string; username?: string }>(token, 'getChat', { chat_id: chatId }, fetchImpl);
  const member = await telegramCall<{ status?: string; can_post_messages?: boolean }>(token, 'getChatMember', { chat_id: chatId, user_id: me.id }, fetchImpl);
  const isAdmin = member?.status === 'creator' || (member?.status === 'administrator' && member.can_post_messages !== false);
  if (!isAdmin) throw new TelegramApiError(403, 'not enough rights: bot is not an administrator with post rights');
  return { bot: me.username ? `@${me.username}` : 'бот', chat: chat?.title || chat?.username || chatId };
}

/* ─────────────── MAX Bot API ─────────────── */

export const MAX_POST_LIMIT = 4000;

async function maxPost(url: URL, token: string, body: unknown, fetchImpl: FetchLike): Promise<unknown> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpChannelError(`HTTP ${res.status}`, res.status);
  return res.json().catch(() => null);
}

export async function sendMaxNewsPost(
  token: string,
  chatId: string,
  post: NewsPost,
  fetchImpl: FetchLike,
  base = maxApiBase(),
): Promise<{ withPhoto: boolean }> {
  const url = new URL(`${base}/messages`);
  url.searchParams.set('chat_id', chatId);
  const body = { text: post.html, format: 'html', notify: true };
  if (post.photoUrl) {
    try {
      await maxPost(url, token, { ...body, attachments: [{ type: 'image', payload: { url: post.photoUrl } }] }, fetchImpl);
      return { withPhoto: true };
    } catch (e) {
      // 400 — MAX не смог взять картинку: отправляем текстом
      if (!(e instanceof HttpChannelError && e.status === 400)) throw e;
    }
  }
  await maxPost(url, token, body, fetchImpl);
  return { withPhoto: false };
}

/* ─────────────── Журнал и идемпотентность ─────────────── */

export interface CrosspostLogRow {
  target: string;
  success: boolean;
  errorMessage: string | null;
  createdAt: Date;
}

export interface ChannelState {
  ok: boolean;
  at: string;
  error: string | null;
  /** Когда новость впервые успешно ушла в канал. */
  sentAt: string | null;
}

/** Последняя попытка и первая успешная отправка по каждому каналу. */
export function summarizeCrosspostLogs(logs: CrosspostLogRow[]): Partial<Record<CrosspostChannel, ChannelState>> {
  const out: Partial<Record<CrosspostChannel, ChannelState>> = {};
  const sorted = [...logs].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const ch of CROSSPOST_CHANNELS) {
    const mine = sorted.filter((l) => l.target === ch);
    if (!mine.length) continue;
    const last = mine[mine.length - 1];
    const firstOk = mine.find((l) => l.success);
    out[ch] = { ok: last.success, at: last.createdAt.toISOString(), error: last.success ? null : last.errorMessage, sentAt: firstOk ? firstOk.createdAt.toISOString() : null };
  }
  return out;
}

/** Автоматически в канал, куда новость уже успешно ушла, повторно не шлём. Кнопка «Отправить ещё раз» — force. */
export function shouldSend(logs: CrosspostLogRow[], channel: CrosspostChannel, force: boolean): boolean {
  if (force) return true;
  return !logs.some((l) => l.target === channel && l.success);
}

/* ─────────────── RSS для Дзена и агрегаторов ─────────────── */

/** Удаляет символы, недопустимые в XML 1.0. */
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

/** Текст → безопасный HTML: только абзацы, переносы и https-ссылки. Никаких тегов из исходника. */
export function plainToSafeHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const esc = escapeHtml(p);
      const linked = esc.replace(/https:\/\/[^\s<"]+[^\s<".,;:!?)»]/g, (u) => `<a href="${u}">${u}</a>`);
      return `<p>${linked.replace(/\n/g, '<br/>')}</p>`;
    })
    .join('\n');
}

export function imageMimeType(url: string): string {
  const path = url.split('?')[0].toLowerCase();
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

export interface RssItemInput {
  title: string;
  slug: string;
  publishedAt: Date | null;
  createdAt: Date;
  seoDescription?: string | null;
  body?: string | null;
  imageUrl?: string | null;
}

export const RSS_ITEMS_LIMIT = 30;

export function buildNewsRss(opts: { siteUrl: string; selfUrl: string; title: string; description: string; items: RssItemInput[]; now?: Date }): string {
  const site = opts.siteUrl.replace(/\/+$/, '');
  const items = opts.items.slice(0, RSS_ITEMS_LIMIT).map((it) => {
    const link = `${site}/news/${encodeURIComponent(it.slug)}`;
    const plain = newsHtmlToPlain(it.body);
    const description = truncateText(it.seoDescription?.trim() || plain, 300);
    const image = absoluteImageUrl(site, it.imageUrl);
    const date = (it.publishedAt ?? it.createdAt).toUTCString();
    const content = [image ? `<figure><img src="${escapeHtml(image)}" alt="${escapeHtml(it.title)}"/></figure>` : '', plainToSafeHtml(plain)]
      .filter(Boolean)
      .join('\n');
    return [
      '    <item>',
      `      <title>${xmlText(it.title)}</title>`,
      `      <link>${xmlText(link)}</link>`,
      `      <guid isPermaLink="true">${xmlText(link)}</guid>`,
      `      <pubDate>${date}</pubDate>`,
      `      <description>${xmlText(description)}</description>`,
      '      <media:rating scheme="urn:simple">nonadult</media:rating>',
      image ? `      <enclosure url="${xmlText(image)}" type="${imageMimeType(image)}" length="0"/>` : null,
      `      <content:encoded>${cdata(content)}</content:encoded>`,
      '    </item>',
    ]
      .filter((l): l is string => l != null)
      .join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">',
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
