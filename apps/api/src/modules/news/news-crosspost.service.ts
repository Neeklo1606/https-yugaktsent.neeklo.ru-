import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { News } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { HttpChannelError, maxApiBase, type FetchLike } from '../requests/lead-channels';
import { makeTelegramFetch } from '../requests/telegram-proxy';
import {
  CROSSPOST_CHANNELS,
  NEWS_CROSSPOST_SETTING_KEYS,
  RSS_ITEMS_LIMIT,
  absoluteImageUrl,
  buildNewsPostHtml,
  buildNewsRss,
  checkTelegramChannel,
  crosspostStatus,
  maxCrosspostEnabled,
  maxErrorRu,
  MAX_POST_LIMIT,
  newsPublicUrl,
  newsSummary,
  normalizeMaxChatId,
  normalizeTelegramChatId,
  scrubSecret,
  sendMaxNewsPost,
  sendTelegramNewsPost,
  shouldSend,
  siteBaseUrl,
  summarizeCrosspostLogs,
  telegramCrosspostEnabled,
  telegramErrorRu,
  telegramToken,
  type CrosspostChannel,
  type NewsCrosspostSettings,
  vkCrosspostEnabled,
  vkGroupRef,
} from './news-crosspost.util';
import { buildNewsSitemap, buildZenRss, type FeedNewsItem } from './news-feeds.util';
import { resolveVkGroup, sendVkNewsPost, vkErrorRu } from './news-vk.util';
import { buildVkPostText, fallbackChannelTexts, type ChannelTexts } from './automation/news-channel-posts';

/** Готовит тексты под каналы (нейросетью). Регистрирует сервис автоматизации; без него — анонс без нейросети. */
export type ChannelTextAdapter = (news: { id: number; title: string; summary: string; tags: string[] }) => Promise<ChannelTexts | null>;

const allSkipped = (): Record<CrosspostChannel, CrosspostResult> =>
  Object.fromEntries(CROSSPOST_CHANNELS.map((c) => [c, { status: 'skipped' as const }])) as Record<CrosspostChannel, CrosspostResult>;

export type CrosspostResult = { status: 'ok' | 'failed' | 'skipped' | 'already'; error?: string; withPhoto?: boolean };

/**
 * Публикация новостей в Telegram-канал, канал MAX и на стену сообщества ВКонтакте + RSS-ленты для Дзена.
 * Журнал отправок — таблица news_publish_logs (target = telegram | max | vk), отдельная миграция не нужна.
 * Ошибки отправки никогда не ломают публикацию новости на сайте.
 */
@Injectable()
export class NewsCrosspostService {
  private readonly logger = new Logger(NewsCrosspostService.name);
  readonly siteUrl = siteBaseUrl();
  /** Подменяется в тестах. */
  fetchImpl: FetchLike = makeTelegramFetch();
  /** Защита от двойной отправки, если «Опубликовать» нажали дважды подряд. */
  private readonly inFlight = new Set<string>();
  private textAdapter: ChannelTextAdapter | null = null;

  registerTextAdapter(fn: ChannelTextAdapter | null): void {
    this.textAdapter = fn;
  }

  constructor(private readonly prisma: PrismaService) {}

  async loadSettings(): Promise<NewsCrosspostSettings> {
    const rows = await this.prisma.siteSetting.findMany({
      where: { key: { in: [...NEWS_CROSSPOST_SETTING_KEYS] } },
      select: { key: true, value: true },
    });
    return Object.fromEntries(rows.map((r) => [r.key, r.value ?? ''])) as NewsCrosspostSettings;
  }

  get rssUrl(): string {
    return `${this.siteUrl}/api/v1/news/rss.xml`;
  }

  get zenRssUrl(): string {
    return `${this.siteUrl}/api/v1/news/zen.rss`;
  }

  get newsSitemapUrl(): string {
    return `${this.siteUrl}/api/v1/news/sitemap.xml`;
  }

  async status() {
    return {
      ...crosspostStatus(await this.loadSettings()),
      rssUrl: this.rssUrl,
      zenRssUrl: this.zenRssUrl,
      newsSitemapUrl: this.newsSitemapUrl,
    };
  }

  /** После публикации: отправить во включённые каналы, не задерживая ответ админке. Не бросает исключений. */
  dispatchAuto(newsId: number): void {
    void this.crosspost(newsId, { force: false, auto: true }).catch((e) => {
      this.logger.warn(`News crosspost failed for news ${newsId}: ${e instanceof Error ? e.name : 'error'}`);
    });
  }

  async crosspost(
    newsId: number,
    opts: { force?: boolean; auto?: boolean; channels?: CrosspostChannel[] } = {},
  ): Promise<Record<CrosspostChannel, CrosspostResult>> {
    const news = await this.prisma.news.findFirst({
      where: { id: newsId, deletedAt: null },
      include: { telegramChannel: { select: { channelRef: true } } },
    });
    if (!news) {
      if (opts.auto) return allSkipped();
      throw new NotFoundException(`Новость ${newsId} не найдена`);
    }
    if (!news.isPublished) {
      if (opts.auto) return allSkipped();
      throw new BadRequestException('Сначала опубликуйте новость на сайте');
    }
    const s = await this.loadSettings();
    const logs = await this.prisma.newsPublishLog.findMany({
      where: { newsId, target: { in: CROSSPOST_CHANNELS } },
      select: { target: true, success: true, errorMessage: true, createdAt: true },
    });
    const wanted = opts.channels?.length ? opts.channels : CROSSPOST_CHANNELS;
    const cover = await this.coverUrl(news);
    const url = newsPublicUrl(this.siteUrl, news.slug);
    const summary = newsSummary(news);
    let texts: ChannelTexts | null = null;
    const getTexts = async (): Promise<ChannelTexts> => {
      if (texts) return texts;
      if (this.textAdapter) {
        try {
          texts = await this.textAdapter({ id: news.id, title: news.title, summary, tags: news.tags ?? [] });
        } catch (e) {
          this.logger.warn(`News ${newsId}: тексты для каналов без нейросети (${e instanceof Error ? e.message.slice(0, 120) : 'error'})`);
        }
      }
      texts ??= fallbackChannelTexts(summary, news.tags ?? []);
      return texts;
    };

    const out = {} as Record<CrosspostChannel, CrosspostResult>;
    for (const ch of CROSSPOST_CHANNELS) {
      if (!wanted.includes(ch)) {
        out[ch] = { status: 'skipped' };
        continue;
      }
      const enabled = ch === 'telegram' ? telegramCrosspostEnabled(s) : ch === 'max' ? maxCrosspostEnabled(s) : vkCrosspostEnabled(s);
      if (!enabled) {
        out[ch] = { status: 'skipped', error: 'Канал не подключён в «Ключах и подключениях»' };
        continue;
      }
      if (!shouldSend(logs, ch, Boolean(opts.force))) {
        out[ch] = { status: 'already' };
        continue;
      }
      // Новость импортирована из того же Telegram-канала — не отправляем её обратно автоматически
      if (opts.auto && ch === 'telegram' && news.telegramChannel?.channelRef) {
        const source = normalizeTelegramChatId(news.telegramChannel.channelRef);
        if (source && source.toLowerCase() === normalizeTelegramChatId(s.news_crosspost_tg_chat_id)?.toLowerCase()) {
          out[ch] = { status: 'skipped', error: 'Новость взята из этого же канала' };
          continue;
        }
      }
      const lock = `${newsId}:${ch}`;
      if (this.inFlight.has(lock)) {
        out[ch] = { status: 'already' };
        continue;
      }
      this.inFlight.add(lock);
      try {
        // Журнал читали до блокировки: за это время параллельный вызов мог уже отправить новость.
        // Перепроверяем по базе прямо перед отправкой, чтобы в канале не было дубля.
        if (!opts.force && (await this.alreadySent(newsId, ch))) {
          out[ch] = { status: 'already' };
          continue;
        }
        out[ch] = await this.sendOne(ch, s, { title: news.title, url, texts: await getTexts() }, cover, newsId);
      } finally {
        this.inFlight.delete(lock);
      }
    }
    return out;
  }

  private async sendOne(
    ch: CrosspostChannel,
    s: NewsCrosspostSettings,
    input: { title: string; url: string | null; texts: ChannelTexts },
    cover: string | null,
    newsId: number,
  ): Promise<CrosspostResult> {
    const token = ch === 'telegram' ? telegramToken(s) : ch === 'max' ? String(s.max_bot_token ?? '').trim() : String(s.news_crosspost_vk_token ?? '').trim();
    const post = { title: input.title, summary: input.texts.short, url: input.url, hashtags: input.texts.hashtags };
    try {
      let withPhoto: boolean;
      if (ch === 'telegram') {
        const chatId = normalizeTelegramChatId(s.news_crosspost_tg_chat_id)!;
        ({ withPhoto } = await sendTelegramNewsPost(token, chatId, { html: buildNewsPostHtml(post), photoUrl: cover }, this.fetchImpl));
      } else if (ch === 'max') {
        const chatId = normalizeMaxChatId(s.news_crosspost_max_chat_id)!;
        ({ withPhoto } = await sendMaxNewsPost(token, chatId, { html: buildNewsPostHtml(post, MAX_POST_LIMIT), photoUrl: cover }, this.fetchImpl));
      } else {
        const text = buildVkPostText({ title: input.title, text: input.texts.long, hashtags: input.texts.hashtags, url: input.url });
        ({ withPhoto } = await sendVkNewsPost(token, vkGroupRef(s)!, { text, url: input.url, photoUrl: cover }, this.fetchImpl));
      }
      await this.writeLog(newsId, ch, true, null);
      return { status: 'ok', withPhoto };
    } catch (e) {
      const ru = scrubSecret(ch === 'telegram' ? telegramErrorRu(e) : ch === 'max' ? maxErrorRu(e) : vkErrorRu(e), token);
      this.logger.warn(`News ${newsId} → ${ch}: ${ru}`);
      await this.writeLog(newsId, ch, false, ru);
      return { status: 'failed', error: ru };
    }
  }

  private async alreadySent(newsId: number, target: CrosspostChannel): Promise<boolean> {
    const row = await this.prisma.newsPublishLog.findFirst({
      where: { newsId, target, success: true },
      select: { id: true },
    });
    return row != null;
  }

  private async writeLog(newsId: number, target: CrosspostChannel, success: boolean, errorMessage: string | null) {
    try {
      await this.prisma.newsPublishLog.create({ data: { newsId, target, success, errorMessage } });
    } catch (e) {
      this.logger.warn(`News ${newsId}: не удалось записать журнал отправки (${e instanceof Error ? e.name : 'error'})`);
    }
  }

  private async coverUrl(news: Pick<News, 'id' | 'imageUrl'>): Promise<string | null> {
    const media = await this.prisma.mediaFile.findFirst({
      where: { entityType: 'NEWS', entityId: news.id },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { url: true },
    });
    return absoluteImageUrl(this.siteUrl, media?.url ?? news.imageUrl);
  }

  /** Журнал по одной новости (для админки). */
  async journal(newsId: number) {
    const logs = await this.prisma.newsPublishLog.findMany({
      where: { newsId, target: { in: CROSSPOST_CHANNELS } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { target: true, success: true, errorMessage: true, createdAt: true },
    });
    return { items: logs, summary: summarizeCrosspostLogs(logs) };
  }

  /** Добавляет к строкам админского списка состояние отправки в каналы. */
  async attachStatus<T extends { id: number }>(rows: T[]): Promise<Array<T & { crosspost: ReturnType<typeof summarizeCrosspostLogs> }>> {
    if (!rows.length) return [];
    let logs: Array<{ newsId: number; target: string; success: boolean; errorMessage: string | null; createdAt: Date }> = [];
    try {
      logs = await this.prisma.newsPublishLog.findMany({
        where: { newsId: { in: rows.map((r) => r.id) }, target: { in: CROSSPOST_CHANNELS } },
        select: { newsId: true, target: true, success: true, errorMessage: true, createdAt: true },
      });
    } catch (e) {
      this.logger.warn(`crosspost status failed: ${e instanceof Error ? e.name : 'error'}`);
    }
    return rows.map((r) => ({ ...r, crosspost: summarizeCrosspostLogs(logs.filter((l) => l.newsId === r.id)) }));
  }

  async checkTelegram(): Promise<{ ok: boolean; bot?: string; error?: string }> {
    const s = await this.loadSettings();
    const token = telegramToken(s);
    const chatId = normalizeTelegramChatId(s.news_crosspost_tg_chat_id);
    if (!token) return { ok: false, error: 'Не задан токен бота' };
    if (!chatId) return { ok: false, error: 'Не задан канал или адрес неверный (нужно @имя_канала или -100…)' };
    try {
      const r = await checkTelegramChannel(token, chatId, this.fetchImpl);
      return { ok: true, bot: `${r.bot} — админ канала «${r.chat}»` };
    } catch (e) {
      return { ok: false, error: scrubSecret(telegramErrorRu(e), token) };
    }
  }

  /** Проверка ВКонтакте без публикации: ключ рабочий, сообщество найдено. */
  async checkVk(): Promise<{ ok: boolean; bot?: string; error?: string }> {
    const s = await this.loadSettings();
    const token = String(s.news_crosspost_vk_token ?? '').trim();
    const ref = vkGroupRef(s);
    if (!token) return { ok: false, error: 'Не задан ключ доступа сообщества' };
    if (!ref) return { ok: false, error: 'Не задано сообщество (ссылка vk.com/… или ID)' };
    try {
      const g = await resolveVkGroup(token, ref, this.fetchImpl);
      return { ok: true, bot: `Сообщество «${g.name}» (id ${g.id})` };
    } catch (e) {
      return { ok: false, error: scrubSecret(vkErrorRu(e), token) };
    }
  }

  /** Проверка MAX без публикации: бот отвечает и состоит в канале. */
  async checkMax(): Promise<{ ok: boolean; bot?: string; error?: string }> {
    const s = await this.loadSettings();
    const token = String(s.max_bot_token ?? '').trim();
    const chatId = normalizeMaxChatId(s.news_crosspost_max_chat_id);
    if (!token) return { ok: false, error: 'Не задан токен бота MAX (бот заявок)' };
    if (!chatId) return { ok: false, error: 'Не задан chat_id канала (число, у каналов отрицательное)' };
    try {
      const res = await this.fetchImpl(`${maxApiBase()}/chats/${encodeURIComponent(chatId)}`, {
        headers: { Authorization: token },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new HttpChannelError(`HTTP ${res.status}`, res.status);
      const chat = (await res.json().catch(() => null)) as { title?: string } | null;
      return { ok: true, bot: `Канал «${chat?.title || chatId}»` };
    } catch (e) {
      return { ok: false, error: scrubSecret(maxErrorRu(e), token) };
    }
  }

  /** RSS 2.0: последние опубликованные новости (для Дзена и агрегаторов). */
  async rssXml(): Promise<string> {
    const rows = await this.prisma.news.findMany({
      where: { isPublished: true, deletedAt: null },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: RSS_ITEMS_LIMIT,
      select: { id: true, slug: true, title: true, body: true, seoDescription: true, imageUrl: true, publishedAt: true, createdAt: true },
    });
    const media = rows.length
      ? await this.prisma.mediaFile.findMany({
          where: { entityType: 'NEWS', entityId: { in: rows.map((r) => r.id) } },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: { entityId: true, url: true },
        })
      : [];
    const firstMedia = new Map<number, string>();
    for (const m of media) if (m.entityId != null && !firstMedia.has(m.entityId)) firstMedia.set(m.entityId, m.url);
    return buildNewsRss({
      siteUrl: this.siteUrl,
      selfUrl: this.rssUrl,
      title: 'Южный акцент — новости недвижимости',
      description: 'Новости агентства недвижимости «Южный акцент»: новостройки, ипотека, рынок жилья юга России',
      items: rows.map((r) => ({ ...r, imageUrl: firstMedia.get(r.id) ?? r.imageUrl })),
    });
  }

  /** Опубликованные новости с обложкой (первое фото из медиатеки, иначе imageUrl). */
  private async publishedForFeeds(take: number): Promise<FeedNewsItem[]> {
    const rows = await this.prisma.news.findMany({
      where: { isPublished: true, deletedAt: null },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take,
      select: { id: true, slug: true, title: true, body: true, seoDescription: true, imageUrl: true, publishedAt: true, createdAt: true, updatedAt: true, tags: true },
    });
    const media = rows.length
      ? await this.prisma.mediaFile.findMany({
          where: { entityType: 'NEWS', entityId: { in: rows.map((r) => r.id) } },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: { entityId: true, url: true },
        })
      : [];
    const firstMedia = new Map<number, string>();
    for (const m of media) if (m.entityId != null && !firstMedia.has(m.entityId)) firstMedia.set(m.entityId, m.url);
    return rows.map((r) => ({ ...r, imageUrl: firstMedia.get(r.id) ?? r.imageUrl }));
  }

  /** RSS в формате Дзена: полный текст, обложка, рубрика. asDraft — Дзен сохранит черновиками. */
  async zenRssXml(asDraft = false): Promise<string> {
    return buildZenRss({
      siteUrl: this.siteUrl,
      selfUrl: this.zenRssUrl,
      title: 'Южный акцент — новости недвижимости Краснодарского края',
      description: 'Новостройки, ипотека, ключевая ставка и рынок жилья Краснодара, Анапы, Новороссийска и Майкопа',
      items: await this.publishedForFeeds(50),
      asDraft,
    });
  }

  /** Sitemap всех опубликованных новостей (для Яндекс.Вебмастера и Google Search Console). */
  async newsSitemapXml(): Promise<string> {
    return buildNewsSitemap({ siteUrl: this.siteUrl, publicationName: 'Южный акцент', items: await this.publishedForFeeds(5000) });
  }
}
