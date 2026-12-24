import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { gunzipSync } from 'node:zlib';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateFeedLinkDto } from './dto/create-feed-link.dto';
import { UpdateFeedLinkDto } from './dto/update-feed-link.dto';
import { MarkFeedSyncedDto } from './dto/mark-feed-synced.dto';
import { rememberFeedBlockIds } from './feed-blocks';

const FEED_LINK_INCLUDE = {
  region: { select: { id: true, code: true, name: true } },
} as const;

@Injectable()
export class FeedLinksService {
  constructor(private readonly prisma: PrismaService) {}

  async findAllAdmin(opts?: { regionId?: number; enabledOnly?: boolean }) {
    return this.prisma.feedLink.findMany({
      where: {
        ...(opts?.regionId ? { regionId: opts.regionId } : {}),
        ...(opts?.enabledOnly ? { isEnabled: true } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      include: FEED_LINK_INCLUDE,
    });
  }

  async findOne(id: number) {
    const row = await this.prisma.feedLink.findUnique({
      where: { id },
      include: FEED_LINK_INCLUDE,
    });
    if (!row) throw new NotFoundException('Фид не найден');
    return row;
  }

  async createAdmin(dto: CreateFeedLinkDto) {
    await this.assertRegion(dto.regionId);
    const name = dto.name.trim();
    const feedUrl = dto.feedUrl.trim();
    if (!name) throw new BadRequestException('Название не может быть пустым');
    if (!feedUrl) throw new BadRequestException('URL фида не может быть пустым');
    this.assertFeedUrl(feedUrl);
    const backupFeedUrl = this.normalizeBackupUrl(dto.backupFeedUrl, feedUrl);

    try {
      return await this.prisma.feedLink.create({
        data: {
          regionId: dto.regionId,
          name,
          feedUrl,
          backupFeedUrl,
          blockName: dto.blockName?.trim() || null,
          provider: dto.provider?.trim() || 'profitbase',
          isEnabled: dto.isEnabled ?? true,
          sortOrder: dto.sortOrder ?? 0,
          mediaMode: dto.mediaMode ?? 'remote',
        },
        include: FEED_LINK_INCLUDE,
      });
    } catch (err: unknown) {
      if (this.isUniqueViolation(err)) {
        throw new ConflictException('Фид с таким URL уже существует');
      }
      throw err;
    }
  }

  async updateAdmin(id: number, dto: UpdateFeedLinkDto) {
    const current = await this.findOne(id);
    if (dto.regionId !== undefined) await this.assertRegion(dto.regionId);

    const data: Record<string, unknown> = {};
    if (dto.regionId !== undefined) data.regionId = dto.regionId;
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('Название не может быть пустым');
      data.name = name;
    }
    if (dto.feedUrl !== undefined) {
      const feedUrl = dto.feedUrl.trim();
      if (!feedUrl) throw new BadRequestException('URL фида не может быть пустым');
      this.assertFeedUrl(feedUrl);
      data.feedUrl = feedUrl;
    }
    if (dto.backupFeedUrl !== undefined || dto.feedUrl !== undefined) {
      // Проверяем пару целиком: после смены основной ссылки резерв не должен с ней совпасть
      data.backupFeedUrl = this.normalizeBackupUrl(
        dto.backupFeedUrl ?? current.backupFeedUrl,
        (data.feedUrl as string | undefined) ?? current.feedUrl,
      );
    }
    if (dto.blockName !== undefined) data.blockName = dto.blockName?.trim() || null;
    if (dto.provider !== undefined) data.provider = dto.provider.trim() || 'profitbase';
    if (dto.isEnabled !== undefined) data.isEnabled = dto.isEnabled;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.mediaMode !== undefined) data.mediaMode = dto.mediaMode;
    if (dto.regionId !== undefined || dto.name !== undefined || dto.blockName !== undefined) await rememberFeedBlockIds(this.prisma);

    try {
      return await this.prisma.feedLink.update({
        where: { id },
        data,
        include: FEED_LINK_INCLUDE,
      });
    } catch (err: unknown) {
      if (this.isUniqueViolation(err)) {
        throw new ConflictException('Фид с таким URL уже существует');
      }
      throw err;
    }
  }

  async deleteAdmin(id: number) {
    await this.findOne(id);
    // Квартиры остаются на сайте: запоминаем, что они застройщика, иначе ушли бы в выгрузку как свои
    await rememberFeedBlockIds(this.prisma);
    await this.prisma.feedLink.delete({ where: { id } });
  }

  /**
   * Сводка для таблицы фидов: какой ЖК на сайте получился из фида (служба синхронизации
   * создаёт ЖК по точному названию в регионе фида), застройщик, квартиры и фото.
   */
  async overviewAdmin() {
    const links = await this.prisma.feedLink.findMany({ select: { id: true, regionId: true, name: true, blockName: true } });
    const keys = links.map((l) => ({ regionId: l.regionId, name: (l.blockName || l.name).trim() }));
    const blocks = keys.length
      ? await this.prisma.block.findMany({
          where: { OR: keys.map((k) => ({ regionId: k.regionId, name: k.name })) },
          select: {
            id: true,
            slug: true,
            name: true,
            regionId: true,
            status: true,
            builder: { select: { name: true } },
            _count: { select: { images: true } },
          },
        })
      : [];
    const blockIds = blocks.map((b) => b.id);
    const counts = blockIds.length
      ? await this.prisma.listing.groupBy({
          by: ['blockId', 'status'],
          where: { blockId: { in: blockIds } },
          _count: { _all: true },
        })
      : [];
    const byBlock = new Map<number, { active: number; reserved: number; sold: number; total: number }>();
    for (const c of counts) {
      if (c.blockId == null) continue;
      const row = byBlock.get(c.blockId) ?? { active: 0, reserved: 0, sold: 0, total: 0 };
      const n = c._count._all;
      row.total += n;
      if (c.status === 'ACTIVE') row.active += n;
      else if (c.status === 'RESERVED') row.reserved += n;
      else if (c.status === 'SOLD') row.sold += n;
      byBlock.set(c.blockId, row);
    }
    return links.map((l, i) => {
      const k = keys[i];
      const b = blocks.find((x) => x.regionId === k.regionId && x.name === k.name);
      const c = b ? byBlock.get(b.id) : undefined;
      return {
        feedLinkId: l.id,
        block: b
          ? { id: b.id, slug: b.slug, name: b.name, status: b.status, builder: b.builder?.name ?? null, photos: b._count.images }
          : null,
        listings: c ?? { active: 0, reserved: 0, sold: 0, total: 0 },
      };
    });
  }

  /** История прогонов синхронизации фида (последние 20) — пишется в журнал при каждой отметке */
  async syncHistory(id: number) {
    await this.findOne(id);
    const rows = await this.prisma.auditEvent.findMany({
      where: { entityType: 'feed_sync', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, createdAt: true, newData: true },
    });
    return rows.map((r) => ({ id: String(r.id), at: r.createdAt, ...((r.newData as Record<string, unknown> | null) ?? {}) }));
  }

  async markSynced(id: number, stats?: MarkFeedSyncedDto) {
    await this.findOne(id);
    // Журнал прогонов для «Истории» в админке; сбой записи не мешает отметке
    await this.prisma.auditEvent
      .create({
        data: {
          userId: null,
          entityType: 'feed_sync',
          entityId: id,
          action: 'UPDATE',
          newData: {
            status: stats?.status ?? null,
            total: stats?.total ?? null,
            created: stats?.created ?? null,
            updated: stats?.updated ?? null,
            errors: stats?.errors ?? null,
            source: stats?.source ?? null,
            error: stats?.errorMessage ? stats.errorMessage.slice(0, 300) : null,
          },
        },
      })
      .catch(() => undefined);
    return this.prisma.feedLink.update({
      where: { id },
      data: {
        lastSyncedAt: new Date(),
        ...(stats?.status === 'ok' ? { lastGoodAt: new Date() } : {}),
        // При ошибке источника нет: на сайте остались прошлые данные
        ...(stats?.source !== undefined ? { lastSyncSource: stats.source } : {}),
        ...(stats?.status !== undefined ? { lastSyncStatus: stats.status } : {}),
        ...(stats?.total !== undefined ? { lastSyncTotal: stats.total } : {}),
        ...(stats?.created !== undefined ? { lastSyncCreated: stats.created } : {}),
        ...(stats?.updated !== undefined ? { lastSyncUpdated: stats.updated } : {}),
        ...(stats?.errors !== undefined ? { lastSyncErrors: stats.errors } : {}),
        // Успешный прогон стирает старую ошибку
        ...(stats?.errorMessage !== undefined
          ? { lastSyncError: stats.errorMessage.slice(0, 1000) || null }
          : stats?.status === 'ok' || stats?.status === 'empty'
            ? { lastSyncError: null }
            : {}),
      },
      include: FEED_LINK_INCLUDE,
    });
  }

  async probe(id: number, source: 'primary' | 'backup' = 'primary') {
    const link = await this.findOne(id);
    if (source === 'backup' && !link.backupFeedUrl) throw new BadRequestException('Резервная ссылка не задана');
    const url = source === 'backup' ? (link.backupFeedUrl as string) : link.feedUrl;
    const started = Date.now();
    if (FeedLinksService.isTrendAgent(url)) return this.probeTrendAgent(url, started);
    let res: Response;
    try {
      res = await this.fetchPublic(url);
    } catch (err) {
      return {
        ok: false,
        httpStatus: 0,
        offerCount: 0,
        durationMs: Date.now() - started,
        error: `Источник не отвечает: ${err instanceof Error ? (err.cause as Error | undefined)?.message ?? err.message : 'ошибка сети'}`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        offerCount: 0,
        durationMs: Date.now() - started,
        error: `HTTP ${res.status}`,
      };
    }
    let buf = Buffer.from(await res.arrayBuffer());
    // Profitbase отдаёт выгрузку ЦИАН gzip-файлом без Content-Encoding
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const xml = buf.toString('utf8');
    const { format, count } = FeedLinksService.countLots(xml);
    return {
      ok: count > 0,
      httpStatus: res.status,
      offerCount: count,
      format,
      durationMs: Date.now() - started,
      bytes: buf.length,
      ...(count > 0 ? {} : { error: 'В файле нет лотов или формат не распознан' }),
    };
  }

  static isTrendAgent(url: string): boolean {
    return new URL(url).hostname === 'dataout.trendagent.ru';
  }

  /**
   * TrendAgent: файл квартир общий на весь край (~170 МБ), целиком его в память API не берём.
   * Проверяем, что доступ открыт и нужный ЖК есть в выгрузке.
   */
  private async probeTrendAgent(url: string, started: number) {
    const fail = (httpStatus: number, error: string) => ({ ok: false, httpStatus, offerCount: 0, durationMs: Date.now() - started, error });
    const blockId = new URLSearchParams(new URL(url).hash.slice(1)).get('block');
    if (!blockId) return fail(0, 'В ссылке TrendAgent не указан ЖК (#block=…)');
    try {
      const res = await this.fetchPublic(new URL('blocks.json', url).toString());
      if (!res.ok) return fail(res.status, res.status === 403 ? 'TrendAgent закрыл доступ с нашего сервера' : `HTTP ${res.status}`);
      const blocks = (await res.json()) as Array<{ _id: string }>;
      if (!blocks.some((b) => b._id === blockId)) return fail(res.status, 'Этого ЖК больше нет в выгрузке TrendAgent');
      const link = await this.prisma.feedLink.findFirst({ where: { feedUrl: url }, select: { lastSyncTotal: true } });
      return { ok: true, httpStatus: res.status, offerCount: link?.lastSyncTotal ?? 0, format: 'trendagent', durationMs: Date.now() - started };
    } catch (err) {
      return fail(0, `Источник не отвечает: ${err instanceof Error ? err.message : 'ошибка сети'}`);
    }
  }

  /** Число лотов в выгрузке: Profitbase/JCAT — <offer>, ЦИАН — <object>, ДомКлик — <flat> */
  static countLots(xml: string): { format: string; count: number } {
    const offers = (xml.match(/<offer[\s>]/g) ?? []).length;
    if (offers > 0) return { format: /<realty-feed/i.test(xml.slice(0, 2000)) ? 'profitbase/jcat' : 'xml', count: offers };
    const objects = (xml.match(/<object[\s>]/g) ?? []).length;
    if (objects > 0) return { format: 'cian', count: objects };
    const flats = (xml.match(/<flat[\s>]/g) ?? []).length;
    if (flats > 0) return { format: 'domclick', count: flats };
    return { format: 'unknown', count: 0 };
  }

  private async assertRegion(regionId: number) {
    const region = await this.prisma.feedRegion.findUnique({ where: { id: regionId } });
    if (!region) throw new NotFoundException('Регион не найден');
  }

  /** Пустая строка убирает резерв; совпадение с основной ссылкой бессмысленно — обе упадут вместе */
  private normalizeBackupUrl(raw: string | null | undefined, primary: string): string | null {
    const url = raw?.trim();
    if (!url) return null;
    this.assertFeedUrl(url);
    if (url === primary) throw new BadRequestException('Резервная ссылка совпадает с основной — нужна другая выгрузка этого ЖК');
    return url;
  }

  private assertFeedUrl(url: string) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Некорректный URL фида');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new BadRequestException('URL фида должен начинаться с http:// или https://');
    }
    // Сервер сам скачивает фид — внутренние адреса запрещены, иначе через форму можно опросить локальные службы
    if (FeedLinksService.isPrivateHost(parsed.hostname)) {
      throw new BadRequestException('URL фида должен вести на внешний сайт');
    }
  }

  /**
   * Запрос только к внешним адресам: имя резолвится в IP до запроса (иначе «localtest.me» и
   * подобные имена ведут на 127.0.0.1), редиректы проходим вручную с той же проверкой.
   */
  private async fetchPublic(rawUrl: string, maxRedirects = 3): Promise<Response> {
    let url = rawUrl;
    for (let i = 0; i <= maxRedirects; i++) {
      const u = new URL(url);
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error('недопустимый протокол');
      const host = u.hostname.replace(/^\[|\]$/g, '');
      if (FeedLinksService.isPrivateHost(host)) throw new Error('внутренний адрес запрещён');
      const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
      if (!addrs.length || addrs.some((a) => FeedLinksService.isPrivateHost(a.address))) {
        throw new Error('адрес ведёт во внутреннюю сеть');
      }
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        url = new URL(loc, url).toString();
        continue;
      }
      return res;
    }
    throw new Error('слишком много перенаправлений');
  }

  static isPrivateHost(hostname: string): boolean {
    const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
    if (isIP(h) === 4) {
      const [a, b] = h.split('.').map(Number);
      return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
    }
    if (isIP(h) === 6) return h === '::1' || h === '::' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h.startsWith('::ffff:');
    return false;
  }

  private isUniqueViolation(err: unknown) {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'P2002'
    );
  }
}
