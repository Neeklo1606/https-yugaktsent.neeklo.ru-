import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SiteSettingFieldType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiSettingsService } from '../../ai-settings/ai-settings.service';
import { AiRewriteService } from '../../ai-settings/ai-rewrite.service';
import type { AiRuntimeConfig } from '../../ai-settings/ai-engines';
import { IndexNowService } from '../../sitemap/indexnow.service';
import { NewsCrosspostService } from '../news-crosspost.service';
import { NEWS_CROSSPOST_SETTING_KEYS, newsHtmlToPlain, normalizeTelegramChatId, normalizeMaxChatId } from '../news-crosspost.util';
import { normalizeVkGroupRef } from '../news-vk.util';
import { normalizeNewsSlug, uniqueNewsSlug } from '../news-slug.util';
import { INTEGRATIONS_SITE_SETTINGS_GROUP } from '../../content/content-defaults';
import {
  NEWS_AUTOMATION_CONFIG_KEY,
  NEWS_AUTOMATION_GROUP,
  NEWS_AUTOMATION_STATE_KEY,
  isRunDue,
  normalizeNewsAutomationConfig,
  parseStoredConfig,
  parseStoredState,
  type NewsAutomationConfig,
  type NewsAutomationState,
} from './news-automation.config';
import { classifyNews, type TopicVerdict } from './news-topic-filter';
import {
  articleToHtml,
  buildArticleSystemPrompt,
  buildArticleUserPrompt,
  isUsableArticle,
  missingNumbers,
  parseArticleResponse,
  sourceHost,
  type GeneratedArticle,
  type SourceNewsItem,
} from './news-ai-article';
import { buildChannelSystemPrompt, buildChannelUserPrompt, parseChannelTexts, type ChannelTexts } from './news-channel-posts';
import { extractArticleText, fetchFeedItems, fetchText, type HttpFetch } from './news-source-fetch';

const LOCK_KEY = 'news_automation_lock';
const LOCK_TTL_MS = 20 * 60_000;
const TICK_MS = 10 * 60_000;
/** Если в ленте только анонс — дочитываем статью со страницы источника. */
const SHORT_BODY = 700;

export interface Candidate extends SourceNewsItem {
  verdict: TopicVerdict;
}

export interface SourceReport {
  url: string;
  name: string;
  ok: boolean;
  items: number;
  matched: number;
  error: string | null;
}

export interface GeneratedPreview {
  source: { url: string; name: string; title: string; publishedAt: string | null; imageUrl: string | null };
  article: GeneratedArticle;
  html: string;
  warnings: string[];
  ai: { provider: string; model: string; tokens: number; costUsd: number; durationMs: number };
}

export interface RunResult {
  ok: boolean;
  checked: number;
  matched: number;
  created: number;
  published: number;
  errors: string[];
  finishedAt: string;
  news: Array<{ id: number; title: string; slug: string; published: boolean }>;
}

/** Каналы: какие настройки можно менять из мастера и как они называются в «Ключах и подключениях». */
const CHANNEL_SETTING_LABELS: Record<string, { label: string; secret?: boolean }> = {
  news_crosspost_tg_enabled: { label: 'Новости → Telegram: отправлять опубликованные новости в канал (1 — да)' },
  news_crosspost_tg_chat_id: { label: 'Новости → Telegram: канал (@имя_канала или -100…); бот должен быть админом канала' },
  news_crosspost_tg_bot_token: { label: 'Новости → Telegram: отдельный токен бота для канала (пусто — используется бот заявок)', secret: true },
  news_crosspost_max_enabled: { label: 'Новости → MAX: отправлять опубликованные новости в канал (1 — да); токен — бот заявок MAX' },
  news_crosspost_max_chat_id: { label: 'Новости → MAX: chat_id канала (число, у каналов отрицательное); бот должен быть админом канала' },
  news_crosspost_vk_enabled: { label: 'Новости → ВКонтакте: публиковать новости на стене сообщества (1 — да)' },
  news_crosspost_vk_group_id: { label: 'Новости → ВКонтакте: сообщество (ссылка vk.com/… или ID)' },
  news_crosspost_vk_token: { label: 'Новости → ВКонтакте: ключ доступа сообщества (права «Стена», «Фотографии»)', secret: true },
};

/**
 * Автоматизация новостей: источники → отбор по теме → переписывание нейросетью →
 * черновик на проверку или сразу публикация → сайт, Telegram, MAX, ВКонтакте, RSS для Дзена.
 */
@Injectable()
export class NewsAutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NewsAutomationService.name);
  private timer?: NodeJS.Timeout;
  /** Подменяется в тестах. */
  fetchImpl: HttpFetch = (url, init) => fetch(url, init);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly aiSettings: AiSettingsService,
    private readonly ai: AiRewriteService,
    private readonly crosspost: NewsCrosspostService,
    @Optional() private readonly indexNow?: IndexNowService,
  ) {}

  onModuleInit() {
    this.crosspost.registerTextAdapter((news) => this.channelTexts(news));
    if (this.config.get<string>('NEWS_AUTOMATION_DISABLE') === 'true') {
      this.log.log('News automation scheduler disabled (NEWS_AUTOMATION_DISABLE)');
      return;
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /* ─────────────── Настройки ─────────────── */

  async getConfig(): Promise<NewsAutomationConfig> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key: NEWS_AUTOMATION_CONFIG_KEY }, select: { value: true } });
    return parseStoredConfig(row?.value);
  }

  async getState(): Promise<NewsAutomationState> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key: NEWS_AUTOMATION_STATE_KEY }, select: { value: true } });
    return parseStoredState(row?.value);
  }

  async zenAsDraft(): Promise<boolean> {
    try {
      return (await this.getConfig()).channels.zenDraft;
    } catch {
      return false;
    }
  }

  /** Частичное обновление: шаги мастера присылают только свои поля. */
  async saveConfig(patch: Partial<NewsAutomationConfig>): Promise<NewsAutomationConfig> {
    const current = await this.getConfig();
    const merged = normalizeNewsAutomationConfig(
      {
        ...current,
        ...patch,
        style: { ...current.style, ...(patch.style ?? {}) },
        channels: { ...current.channels, ...(patch.channels ?? {}) },
        schedule: { ...current.schedule, ...(patch.schedule ?? {}) },
      },
      current,
    );
    if (Array.isArray(patch.sources) && patch.sources.length && !merged.sources.length) {
      throw new BadRequestException('Ни один адрес ленты не подошёл: нужен публичный адрес http(s)://…');
    }
    if (merged.regionId != null) {
      const region = await this.prisma.feedRegion.findUnique({ where: { id: merged.regionId }, select: { id: true } });
      if (!region) throw new BadRequestException('Город не найден');
    }
    await this.writeSetting(NEWS_AUTOMATION_CONFIG_KEY, JSON.stringify(merged), 'Новости: настройки автоматизации (мастер)');
    return merged;
  }

  private async saveState(state: NewsAutomationState) {
    await this.writeSetting(NEWS_AUTOMATION_STATE_KEY, JSON.stringify(state), 'Новости: последний запуск автоматизации');
  }

  private async writeSetting(key: string, value: string, label: string, group = NEWS_AUTOMATION_GROUP, secret = false) {
    await this.prisma.siteSetting.upsert({
      where: { key },
      create: { key, value, groupName: group, label, fieldType: secret ? SiteSettingFieldType.SECRET : SiteSettingFieldType.TEXT },
      update: { value },
    });
  }

  /** Сводка для мастера: настройки, нейросеть, каналы (без секретов), последний запуск. */
  async overview() {
    const [config, state, ai, channels] = await Promise.all([this.getConfig(), this.getState(), this.aiSettings.getEngineState(), this.channels()]);
    const [drafts, published] = await Promise.all([
      this.prisma.news.count({ where: { deletedAt: null, isPublished: false, workflowStatus: 'REWRITTEN' } }),
      this.prisma.news.count({ where: { deletedAt: null, isPublished: true } }),
    ]);
    return {
      config,
      state: { lastRunAt: state.lastRunAt, lastResult: state.lastResult },
      ai,
      channels,
      counts: { drafts, published },
      schedulerEnabled: this.config.get<string>('NEWS_AUTOMATION_DISABLE') !== 'true',
    };
  }

  /* ─────────────── Каналы ─────────────── */

  async channels() {
    const s = await this.crosspost.loadSettings();
    const status = await this.crosspost.status();
    return {
      ...status,
      values: {
        tgChatId: s.news_crosspost_tg_chat_id ?? '',
        maxChatId: s.news_crosspost_max_chat_id ?? '',
        vkGroupId: s.news_crosspost_vk_group_id ?? '',
      },
    };
  }

  /** Сохранение каналов. Пустой токен — «не менять»; clear* — удалить. */
  async saveChannels(dto: {
    telegram?: { enabled?: boolean; chatId?: string; botToken?: string; clearToken?: boolean };
    max?: { enabled?: boolean; chatId?: string };
    vk?: { enabled?: boolean; groupId?: string; token?: string; clearToken?: boolean };
  }) {
    const writes: Array<[string, string]> = [];
    const on = (v: boolean) => (v ? '1' : '0');
    if (dto.telegram) {
      const t = dto.telegram;
      if (t.chatId !== undefined) {
        const chat = t.chatId.trim();
        if (chat && !normalizeTelegramChatId(chat)) throw new BadRequestException('Канал Telegram: укажите @имя_канала, ссылку t.me/… или числовой ID (-100…)');
        writes.push(['news_crosspost_tg_chat_id', chat]);
      }
      if (t.botToken?.trim()) {
        if (!/^\d{5,15}:[\w-]{30,60}$/.test(t.botToken.trim())) throw new BadRequestException('Токен бота Telegram выглядит неверно (формат 123456:ABC…)');
        writes.push(['news_crosspost_tg_bot_token', t.botToken.trim()]);
      } else if (t.clearToken) writes.push(['news_crosspost_tg_bot_token', '']);
      if (t.enabled !== undefined) writes.push(['news_crosspost_tg_enabled', on(t.enabled)]);
    }
    if (dto.max) {
      if (dto.max.chatId !== undefined) {
        const chat = dto.max.chatId.trim();
        if (chat && !normalizeMaxChatId(chat)) throw new BadRequestException('Канал MAX: укажите числовой chat_id (у каналов он отрицательный)');
        writes.push(['news_crosspost_max_chat_id', chat]);
      }
      if (dto.max.enabled !== undefined) writes.push(['news_crosspost_max_enabled', on(dto.max.enabled)]);
    }
    if (dto.vk) {
      const v = dto.vk;
      if (v.groupId !== undefined) {
        const g = v.groupId.trim();
        if (g && !normalizeVkGroupRef(g)) throw new BadRequestException('Сообщество ВКонтакте: укажите ссылку vk.com/… или ID сообщества');
        writes.push(['news_crosspost_vk_group_id', g]);
      }
      if (v.token?.trim()) {
        if (!/^vk1\.a\.[\w-]{20,}$|^[a-f0-9]{60,100}$/i.test(v.token.trim())) throw new BadRequestException('Ключ доступа ВКонтакте выглядит неверно (начинается с vk1.a.)');
        writes.push(['news_crosspost_vk_token', v.token.trim()]);
      } else if (v.clearToken) writes.push(['news_crosspost_vk_token', '']);
      if (v.enabled !== undefined) writes.push(['news_crosspost_vk_enabled', on(v.enabled)]);
    }
    for (const [key, value] of writes) {
      if (!(NEWS_CROSSPOST_SETTING_KEYS as readonly string[]).includes(key)) continue;
      const meta = CHANNEL_SETTING_LABELS[key];
      await this.writeSetting(key, value, meta?.label ?? key, INTEGRATIONS_SITE_SETTINGS_GROUP, Boolean(meta?.secret));
    }
    return this.channels();
  }

  /** Журнал отправок по всем новостям (последние 50). */
  async journal() {
    const rows = await this.prisma.newsPublishLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, target: true, success: true, errorMessage: true, createdAt: true, news: { select: { id: true, title: true, slug: true } } },
    });
    return { items: rows };
  }

  /* ─────────────── Источники и отбор ─────────────── */

  /** Проверить одну ленту: сколько записей, сколько подходит по теме, примеры. */
  async testSource(url: string, config?: NewsAutomationConfig) {
    const cfg = config ?? (await this.getConfig());
    try {
      const items = await fetchFeedItems(url, this.fetchImpl);
      const classified = items.map((it) => ({ title: it.title, url: it.sourceUrl, publishedAt: it.publishedAt?.toISOString() ?? null, verdict: classifyNews(it, cfg) }));
      return {
        ok: true,
        items: items.length,
        matched: classified.filter((c) => c.verdict.ok).length,
        samples: classified
          .sort((a, b) => Number(b.verdict.ok) - Number(a.verdict.ok) || b.verdict.score - a.verdict.score)
          .slice(0, 8)
          .map((c) => ({ title: c.title, url: c.url, publishedAt: c.publishedAt, ok: c.verdict.ok, reason: c.verdict.reason })),
      };
    } catch (e) {
      return { ok: false, items: 0, matched: 0, samples: [], error: e instanceof Error ? e.message : 'ошибка' };
    }
  }

  /** Все включённые источники → подходящие новые новости, лучшие сверху. */
  async collectCandidates(config: NewsAutomationConfig, now = new Date()): Promise<{ candidates: Candidate[]; sources: SourceReport[]; checked: number }> {
    const sources = config.sources.filter((s) => s.enabled);
    const reports: SourceReport[] = [];
    const all: Candidate[] = [];
    let checked = 0;
    const minDate = now.getTime() - config.schedule.maxAgeHours * 3_600_000;
    const results = await Promise.all(
      sources.map(async (src) => {
        try {
          return { src, items: await fetchFeedItems(src.url, this.fetchImpl), error: null as string | null };
        } catch (e) {
          return { src, items: [], error: e instanceof Error ? e.message : 'ошибка' };
        }
      }),
    );
    for (const { src, items, error } of results) {
      let matched = 0;
      for (const it of items) {
        checked += 1;
        if (it.publishedAt && it.publishedAt.getTime() < minDate) continue;
        if (it.publishedAt && it.publishedAt.getTime() > now.getTime() + 24 * 3_600_000) continue;
        const verdict = classifyNews(it, config);
        if (!verdict.ok) continue;
        matched += 1;
        all.push({ title: it.title, body: it.body, sourceUrl: it.sourceUrl, sourceName: src.name, publishedAt: it.publishedAt, imageUrl: it.imageUrl, verdict });
      }
      reports.push({ url: src.url, name: src.name, ok: !error, items: items.length, matched, error });
    }
    // Уже есть на сайте (в том числе удалённые) или нейросеть уже отклонила — пропускаем
    const urls = [...new Set(all.map((c) => c.sourceUrl))];
    const existing = urls.length
      ? await this.prisma.news.findMany({ where: { sourceUrl: { in: urls } }, select: { sourceUrl: true } })
      : [];
    const state = await this.getState();
    const skip = new Set<string>([...existing.map((e) => e.sourceUrl ?? ''), ...state.rejected]);
    const seenTitles = new Set<string>();
    const candidates = all
      .filter((c) => !skip.has(c.sourceUrl))
      .sort((a, b) => b.verdict.score - a.verdict.score || (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
      .filter((c) => {
        // одна и та же новость в нескольких лентах — берём первую
        const key = c.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);
        if (seenTitles.has(key)) return false;
        seenTitles.add(key);
        return true;
      });
    return { candidates, sources: reports, checked };
  }

  /* ─────────────── Нейросеть ─────────────── */

  private async withFullText(c: SourceNewsItem): Promise<SourceNewsItem> {
    const plain = newsHtmlToPlain(c.body);
    if (plain.length >= SHORT_BODY) return c;
    try {
      const html = await fetchText(c.sourceUrl, this.fetchImpl, 15_000);
      const text = extractArticleText(html);
      if (text.length > plain.length + 200) return { ...c, body: text };
    } catch {
      // Страница не открылась — работаем с анонсом
    }
    return c;
  }

  async generate(candidate: SourceNewsItem, config: NewsAutomationConfig, runtime?: AiRuntimeConfig): Promise<GeneratedPreview> {
    const rt = runtime ?? (await this.aiSettings.getActiveProviderRuntime());
    const item = await this.withFullText(candidate);
    const result = await this.ai.complete({ ...rt, temperature: Math.min(rt.temperature, 0.6) }, buildArticleSystemPrompt(config.style), buildArticleUserPrompt(item), {
      maxTokens: Math.max(rt.maxTokens, 3000),
    });
    await this.aiSettings.recordUsage(rt.provider, result.totalTokens, result.costUsd).catch(() => undefined);
    const article = parseArticleResponse(result.text, item.title);
    const warnings: string[] = [];
    if (!article.relevant) warnings.push('Нейросеть считает, что новость не по теме сайта');
    if (!isUsableArticle(article)) warnings.push('Текст получился слишком коротким (меньше 300 знаков) — в источнике мало информации');
    const lost = missingNumbers(item.title, article);
    if (lost.length) warnings.push(`Проверьте цифры: в тексте нет ${lost.join(', ')} из заголовка источника`);
    return {
      source: {
        url: item.sourceUrl,
        name: item.sourceName || sourceHost(item.sourceUrl),
        title: item.title,
        publishedAt: item.publishedAt?.toISOString() ?? null,
        imageUrl: item.imageUrl && /^https:\/\//i.test(item.imageUrl) ? item.imageUrl : null,
      },
      article,
      html: articleToHtml(article, { url: item.sourceUrl, name: item.sourceName }),
      warnings,
      ai: { provider: result.provider, model: result.model, tokens: result.totalTokens, costUsd: result.costUsd, durationMs: result.durationMs },
    };
  }

  /** Тексты для Telegram/MAX/VK нейросетью (если включено в мастере и нейросеть настроена). */
  async channelTexts(news: { id: number; title: string; summary: string }): Promise<ChannelTexts | null> {
    const config = await this.getConfig();
    if (!config.channels.adaptWithAi) return null;
    let rt: AiRuntimeConfig;
    try {
      rt = await this.aiSettings.getActiveProviderRuntime();
    } catch {
      return null;
    }
    const result = await this.ai.complete({ ...rt, retryCount: 0 }, buildChannelSystemPrompt(), buildChannelUserPrompt({ title: news.title, text: news.summary }), { maxTokens: 1500 });
    await this.aiSettings.recordUsage(rt.provider, result.totalTokens, result.costUsd).catch(() => undefined);
    return parseChannelTexts(result.text);
  }

  /* ─────────────── «Сгенерировать сейчас» ─────────────── */

  /** Найти лучшую новую новость и показать, как её перепишет нейросеть. Ничего не сохраняет. */
  async preview(body: { sourceUrl?: string | null } = {}) {
    const config = await this.getConfig();
    const { candidates, sources, checked } = await this.collectCandidates(config);
    const list = candidates.slice(0, 10).map((c) => ({
      title: c.title,
      url: c.sourceUrl,
      source: c.sourceName,
      publishedAt: c.publishedAt?.toISOString() ?? null,
      score: c.verdict.score,
    }));
    const target = body.sourceUrl ? candidates.find((c) => c.sourceUrl === body.sourceUrl) : candidates[0];
    if (!target) {
      return { preview: null, candidates: list, sources, checked, message: body.sourceUrl ? 'Эта новость уже есть на сайте или больше не подходит' : 'Новых подходящих новостей в источниках сейчас нет' };
    }
    const preview = await this.generate(target, config);
    return { preview, candidates: list, sources, checked, message: null };
  }

  /** Сохранить сгенерированную новость: черновиком или сразу опубликовать. */
  async saveGenerated(dto: { preview: GeneratedPreview; publish?: boolean }) {
    const p = dto.preview;
    if (!p?.article || !p.source?.url || !/^https?:\/\//i.test(p.source.url)) throw new BadRequestException('Нет данных новости — сгенерируйте её заново');
    const config = await this.getConfig();
    const article = parseArticleResponse(JSON.stringify(p.article), p.source.title || 'Новость');
    if (!isUsableArticle(article)) throw new BadRequestException('Текст слишком короткий для публикации');
    const created = await this.createNews(
      {
        title: p.source.title,
        body: null,
        sourceUrl: p.source.url,
        sourceName: p.source.name,
        publishedAt: p.source.publishedAt ? new Date(p.source.publishedAt) : null,
        imageUrl: p.source.imageUrl,
      },
      article,
      config,
      { publish: Boolean(dto.publish), ai: p.ai },
    );
    return created;
  }

  private async createNews(
    source: SourceNewsItem,
    article: GeneratedArticle,
    config: NewsAutomationConfig,
    opts: { publish: boolean; ai?: GeneratedPreview['ai']; originalText?: string | null },
  ) {
    const dup = await this.prisma.news.findFirst({ where: { sourceUrl: source.sourceUrl }, select: { id: true } });
    if (dup) throw new BadRequestException('Эта новость уже добавлена на сайт');
    const html = articleToHtml(article, { url: source.sourceUrl, name: source.sourceName });
    const slug = await uniqueNewsSlug(normalizeNewsSlug(null, article.title), async (s) =>
      Boolean(await this.prisma.news.findUnique({ where: { slug: s }, select: { id: true } })),
    );
    const now = new Date();
    const data: Prisma.NewsUncheckedCreateInput = {
      slug,
      title: article.title.slice(0, 250),
      body: html,
      rewrittenText: html,
      originalText: opts.originalText ?? null,
      imageUrl: source.imageUrl && /^https:\/\//i.test(source.imageUrl) ? source.imageUrl : null,
      source: (source.sourceName || sourceHost(source.sourceUrl)).slice(0, 120),
      sourceUrl: source.sourceUrl,
      regionId: config.regionId,
      tags: article.tags,
      seoTitle: article.seoTitle || null,
      seoDescription: article.seoDescription || null,
      isPublished: opts.publish,
      publishedAt: opts.publish ? now : null,
      workflowStatus: opts.publish ? 'PUBLISHED' : 'REWRITTEN',
      aiProvider: opts.ai?.provider ?? null,
      aiModel: opts.ai?.model ?? null,
      rewriteTokens: opts.ai?.tokens ?? null,
      rewriteCostUsd: opts.ai ? new Prisma.Decimal(opts.ai.costUsd.toFixed(6)) : null,
      rewriteDurationMs: opts.ai?.durationMs ?? null,
    };
    const row = await this.prisma.news.create({ data });
    if (opts.ai) {
      await this.prisma.newsRewriteLog
        .create({
          data: {
            newsId: row.id,
            provider: opts.ai.provider,
            model: opts.ai.model,
            totalTokens: opts.ai.tokens,
            costUsd: opts.ai.costUsd,
            durationMs: opts.ai.durationMs,
            success: true,
          },
        })
        .catch(() => undefined);
    }
    if (opts.publish) {
      await this.prisma.newsPublishLog.create({ data: { newsId: row.id, target: 'website', success: true } }).catch(() => undefined);
      this.crosspost.dispatchAuto(row.id);
      void this.indexNow?.submit([`/news/${encodeURIComponent(row.slug)}`, '/news'], 'news_automation');
    }
    return { id: row.id, slug: row.slug, title: row.title, published: row.isPublished };
  }

  /* ─────────────── Запуск по расписанию ─────────────── */

  private async tick() {
    try {
      const [config, state] = await Promise.all([this.getConfig(), this.getState()]);
      if (!isRunDue(config, state, new Date())) return;
      await this.run('schedule');
    } catch (e) {
      this.log.warn(`News automation tick failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Захват блокировки через сравнение-и-замену в site_settings: второй процесс pm2 не запустит то же самое. */
  private async acquireLock(): Promise<string | null> {
    await this.prisma.siteSetting.upsert({
      where: { key: LOCK_KEY },
      create: { key: LOCK_KEY, value: '', groupName: NEWS_AUTOMATION_GROUP, label: 'Новости: блокировка запуска', fieldType: SiteSettingFieldType.TEXT },
      update: {},
    });
    const row = await this.prisma.siteSetting.findUnique({ where: { key: LOCK_KEY }, select: { value: true } });
    const current = row?.value ?? '';
    const until = Date.parse(current);
    if (Number.isFinite(until) && until > Date.now()) return null;
    const mine = new Date(Date.now() + LOCK_TTL_MS).toISOString();
    const r = await this.prisma.siteSetting.updateMany({ where: { key: LOCK_KEY, value: current }, data: { value: mine } });
    return r.count === 1 ? mine : null;
  }

  private async releaseLock(mine: string) {
    await this.prisma.siteSetting.updateMany({ where: { key: LOCK_KEY, value: mine }, data: { value: '' } }).catch(() => undefined);
  }

  /**
   * Один проход: собрать новые подходящие новости и обработать до maxPerRun штук.
   * В режиме «модерация» — черновики (ждут кнопки «Опубликовать»), в режиме «авто» — сразу на сайт и в каналы.
   */
  async run(trigger: 'schedule' | 'manual'): Promise<RunResult> {
    const lock = await this.acquireLock();
    if (!lock) throw new BadRequestException('Автоматизация уже работает — подождите пару минут');
    const errors: string[] = [];
    const news: RunResult['news'] = [];
    let checked = 0;
    let matched = 0;
    const state = await this.getState();
    try {
      const config = await this.getConfig();
      const rt = await this.aiSettings.getActiveProviderRuntime();
      const collected = await this.collectCandidates(config);
      checked = collected.checked;
      matched = collected.candidates.length;
      for (const s of collected.sources) if (s.error) errors.push(`${s.name}: ${s.error}`);
      for (const candidate of collected.candidates) {
        if (news.length >= config.schedule.maxPerRun) break;
        try {
          const p = await this.generate(candidate, config, rt);
          if (!p.article.relevant || !isUsableArticle(p.article)) {
            state.rejected = [...state.rejected, candidate.sourceUrl].slice(-300);
            continue;
          }
          // Потеря цифр — не публикуем автоматически, оставляем на проверку
          const publish = config.mode === 'auto' && p.warnings.length === 0;
          const created = await this.createNews(
            // Фото источника без проверки человеком не публикуем: права на него у редакции источника
            { ...candidate, sourceName: p.source.name, imageUrl: publish ? null : candidate.imageUrl },
            p.article,
            config,
            { publish, ai: p.ai, originalText: newsHtmlToPlain(candidate.body).slice(0, 50_000) || null },
          );
          news.push(created);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          errors.push(`«${candidate.title.slice(0, 60)}»: ${msg}`);
          // Ключ/баланс — дальше тоже не получится
          if (/ключ|балан|доступ|не выбрана|не задан/i.test(msg)) break;
        }
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    } finally {
      await this.releaseLock(lock);
    }
    const result: RunResult = {
      ok: errors.length === 0 || news.length > 0,
      checked,
      matched,
      created: news.length,
      published: news.filter((n) => n.published).length,
      errors: errors.slice(0, 10),
      finishedAt: new Date().toISOString(),
      news,
    };
    const { news: _n, ...stored } = result;
    void _n;
    await this.saveState({ ...state, lastRunAt: result.finishedAt, lastResult: stored }).catch(() => undefined);
    this.log.log(`News automation (${trigger}): checked ${checked}, matched ${matched}, created ${result.created}, published ${result.published}, errors ${errors.length}`);
    return result;
  }
}
