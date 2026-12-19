import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';

/** Адреса приёма IndexNow: Яндекс и общий (Bing и остальные участники протокола) */
export const INDEXNOW_ENDPOINTS = ['https://yandex.com/indexnow', 'https://api.indexnow.org/indexnow'] as const;

/** Страницы, которые отправляем при первом включении (дальше — только изменённые ЖК и новости) */
export const INDEXNOW_BASE_PATHS = [
  '/',
  '/catalog',
  '/novostroyki',
  '/novostroyki/anapa',
  '/novostroyki/novorossiysk',
  '/novostroyki/krasnodar',
  '/novostroyki/maykop',
  '/novostroyki/u-morya',
  '/uchastki',
  '/kak-my-rabotaem',
  '/mortgage',
  '/news',
  '/about',
  '/contacts',
] as const;

const STATE_FILE = 'indexnow-state.json';
const KEY_RE = /^[A-Za-z0-9-]{8,128}$/;
const MAX_URLS = 10_000;

export type IndexNowResult = { sent: number; skipped?: string; responses?: { endpoint: string; status: number | string }[] };

/** Ключ годится для IndexNow (8–128 символов: латиница, цифры, дефис) */
export function isValidIndexNowKey(key: string | null | undefined): key is string {
  return typeof key === 'string' && KEY_RE.test(key.trim());
}

/** Тело запроса IndexNow: только адреса своего сайта, без повторов */
export function buildIndexNowPayload(siteUrl: string, key: string, urls: string[]) {
  const base = siteUrl.replace(/\/+$/, '');
  const host = new URL(base).host;
  const urlList = [...new Set(urls)]
    .filter((u) => {
      try {
        return new URL(u).host === host;
      } catch {
        return false;
      }
    })
    .slice(0, MAX_URLS);
  return { host, key, keyLocation: `${base}/${key}.txt`, urlList };
}

/**
 * IndexNow: сообщает Яндексу (и Bing) об изменённых страницах сразу, не дожидаясь обхода.
 * Включается настройками «Аналитика» → indexnow_enabled = true и indexnow_key; файл ключа
 * `/<ключ>.txt` создаёт пререндер сайта (scripts/prerender-seo.mjs) из той же настройки.
 * Вызывается после генерации sitemap (каждая синхронизация фидов) и при публикации новости.
 * Ошибки только логируются — на синхронизацию и сохранение новости не влияют.
 */
@Injectable()
export class IndexNowService {
  private readonly logger = new Logger(IndexNowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private siteUrl(): string {
    return (
      this.config.get<string>('PUBLIC_SITE_URL') ||
      this.config.get<string>('VITE_PUBLIC_SITE_URL') ||
      'https://www.ugakcent.ru'
    ).replace(/\/+$/, '');
  }

  private stateDir(): string {
    const configured = this.config.get<string>('SITEMAP_OUTPUT_DIR');
    return configured?.trim() || join(process.cwd(), 'sitemaps');
  }

  async getConfig(): Promise<{ enabled: boolean; key: string | null }> {
    const rows = await this.prisma.siteSetting.findMany({
      where: { key: { in: ['indexnow_enabled', 'indexnow_key'] } },
      select: { key: true, value: true },
    });
    const map = new Map(rows.map((r) => [r.key, String(r.value ?? '').trim()]));
    const key = map.get('indexnow_key') || this.config.get<string>('INDEXNOW_KEY')?.trim() || null;
    const enabled = ['true', '1', 'yes', 'on'].includes((map.get('indexnow_enabled') || '').toLowerCase());
    return { enabled, key: isValidIndexNowKey(key) ? key : null };
  }

  /** Отправить адреса (абсолютные или пути сайта) */
  async submit(urlsOrPaths: string[], reason: string): Promise<IndexNowResult> {
    try {
      const { enabled, key } = await this.getConfig();
      if (!enabled) return { sent: 0, skipped: 'disabled' };
      if (!key) return { sent: 0, skipped: 'no_key' };
      const base = this.siteUrl();
      const urls = urlsOrPaths.map((u) => (u.startsWith('/') ? `${base}${u}` : u));
      const payload = buildIndexNowPayload(base, key, urls);
      if (!payload.urlList.length) return { sent: 0, skipped: 'empty' };
      const responses: { endpoint: string; status: number | string }[] = [];
      for (const endpoint of INDEXNOW_ENDPOINTS) {
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
          });
          responses.push({ endpoint, status: res.status });
        } catch (e) {
          responses.push({ endpoint, status: e instanceof Error ? e.message.slice(0, 120) : 'error' });
        }
      }
      this.logger.log(`IndexNow (${reason}): ${payload.urlList.length} URL → ${responses.map((r) => `${new URL(r.endpoint).host} ${r.status}`).join(', ')}`);
      return { sent: payload.urlList.length, responses };
    } catch (e) {
      this.logger.warn(`IndexNow (${reason}) не отправлен: ${e instanceof Error ? e.message : String(e)}`);
      return { sent: 0, skipped: 'error' };
    }
  }

  /** ЖК и новости, изменённые с прошлой отправки; при первом запуске — ещё и основные страницы */
  async submitChanged(reason: string): Promise<IndexNowResult> {
    try {
      const { enabled, key } = await this.getConfig();
      if (!enabled || !key) return { sent: 0, skipped: enabled ? 'no_key' : 'disabled' };
      const dir = this.stateDir();
      const statePath = join(dir, STATE_FILE);
      let since: Date | null = null;
      if (existsSync(statePath)) {
        try {
          const t = JSON.parse(readFileSync(statePath, 'utf8'))?.lastSubmittedAt;
          if (t && !Number.isNaN(Date.parse(t))) since = new Date(t);
        } catch {
          since = null;
        }
      }
      const startedAt = new Date();
      const updatedFilter = since ? { updatedAt: { gt: since } } : {};
      const [blocks, news] = await Promise.all([
        this.prisma.block.findMany({ where: updatedFilter, select: { slug: true }, take: 2000 }),
        this.prisma.news.findMany({ where: { isPublished: true, deletedAt: null, ...updatedFilter }, select: { slug: true }, take: 500 }),
      ]);
      const paths = [
        ...(since ? [] : INDEXNOW_BASE_PATHS),
        ...blocks.filter((b) => b.slug).map((b) => `/complex/${encodeURIComponent(b.slug)}`),
        ...news.map((n) => `/news/${encodeURIComponent(n.slug)}`),
        ...(news.length ? ['/news'] : []),
      ];
      const result = paths.length ? await this.submit(paths, reason) : { sent: 0, skipped: 'nothing_changed' };
      // Никто не принял (сеть, 4xx/5xx) — дату не двигаем: те же страницы уйдут при следующей синхронизации
      const accepted = (result.responses ?? []).some((r) => typeof r.status === 'number' && r.status >= 200 && r.status < 300);
      if (accepted || result.skipped === 'nothing_changed') {
        mkdirSync(dir, { recursive: true });
        writeFileSync(statePath, JSON.stringify({ lastSubmittedAt: startedAt.toISOString(), lastResult: result }, null, 2), 'utf8');
      }
      return result;
    } catch (e) {
      this.logger.warn(`IndexNow (${reason}) пропущен: ${e instanceof Error ? e.message : String(e)}`);
      return { sent: 0, skipped: 'error' };
    }
  }
}
