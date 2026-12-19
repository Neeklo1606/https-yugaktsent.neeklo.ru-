import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../common/cache/cache.service';
import { TelegramNotifyService } from '../requests/telegram-notify.service';
import { RequestsService } from '../requests/requests.service';
import { CreateRequestDto } from '../requests/dto/create-request.dto';
import { ListingsService } from '../listings/listings.service';
import { QueryListingsDto } from '../listings/dto/query-listings.dto';
import { BlocksService } from '../blocks/blocks.service';
import { QueryBlocksDto } from '../blocks/dto/query-blocks.dto';
import { RegionsService } from '../regions/regions.service';
import { clientBotEnabled } from './client-bot-switch';
import { BotSessionStore } from './bot-session.store';
import { roomShortLabel, type BotBlock, type BotListing } from './bot-dialog';
import { ClientBotEngine, type BotCatalog, type CatalogPage } from './client-bot.engine';

/**
 * Клиентский режим бота @Zayavki_ugakcent_bot (подбор, новостройки, ипотека, заявки, контакты).
 * Служебный режим (уведомления сотрудникам, /admin, «Принять заявку») остаётся в TelegramNotifyService —
 * он передаёт сюда всё, что не относится к сотрудникам.
 */
@Injectable()
export class TelegramClientBotService implements OnModuleInit {
  private readonly logger = new Logger(TelegramClientBotService.name);
  private readonly siteUrl =
    process.env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || 'https://www.ugakcent.ru';
  private engine!: ClientBotEngine;

  constructor(
    private readonly notify: TelegramNotifyService,
    private readonly requests: RequestsService,
    private readonly listings: ListingsService,
    private readonly blocks: BlocksService,
    private readonly regions: RegionsService,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  onModuleInit() {
    if (!clientBotEnabled()) {
      this.logger.log('Клиентский режим бота выключен (TELEGRAM_CLIENT_BOT)');
      return;
    }
    this.engine = new ClientBotEngine({
      transport: { call: (method, body) => this.notify.botApi(method, body) },
      catalog: this.catalog(),
      leads: {
        // Тот же путь, что у формы на сайте: проверка DTO, согласие на ПД, события CRM, рассылка по каналам
        create: (payload) => this.requests.create(Object.assign(new CreateRequestDto(), payload)),
      },
      settings: {
        get: async (keys) => {
          const rows = await this.prisma.siteSetting.findMany({
            where: { key: { in: keys } },
            select: { key: true, value: true },
          });
          return Object.fromEntries(rows.map((r) => [r.key, r.value ?? '']));
        },
      },
      sessions: new BotSessionStore(this.cache),
      siteUrl: this.siteUrl,
      logger: this.logger,
    });
    this.notify.setClientHandler(this.engine);
  }

  handleUpdate(update: unknown) {
    return this.engine.handleUpdate(update);
  }

  private catalog(): BotCatalog {
    return {
      regions: () => this.regions.findAll(),
      listings: async (query) => {
        const dto = Object.assign(new QueryListingsDto(), query);
        const res = await this.listings.findAll(dto);
        return res as unknown as CatalogPage<BotListing>;
      },
      blocks: async (query) => {
        const dto = Object.assign(new QueryBlocksDto(), query);
        const res = await this.blocks.findAll(dto);
        return res as unknown as CatalogPage<BotBlock>;
      },
      block: async (id) => {
        const b = await this.prisma.block.findUnique({
          where: { id },
          select: { id: true, name: true, slug: true, region: { select: { code: true } } },
        });
        return b ? { id: b.id, name: b.name, slug: b.slug, regionCode: b.region.code } : null;
      },
      listingLabel: async (id) => {
        const l = await this.prisma.listing.findFirst({
          where: { id, isPublished: true, visibility: 'PUBLIC' },
          select: {
            block: { select: { name: true } },
            apartment: {
              select: {
                areaTotal: true,
                blockName: true,
                roomType: { select: { name: true, nameOne: true } },
              },
            },
          },
        });
        if (!l) return null;
        const area = l.apartment?.areaTotal != null ? Number(l.apartment.areaTotal) : null;
        const blockName = l.block?.name || l.apartment?.blockName;
        return [
          roomShortLabel(l.apartment?.roomType?.nameOne ?? l.apartment?.roomType?.name),
          area ? `${Math.round(area * 10) / 10} м²` : null,
          blockName ? `ЖК «${blockName}»` : null,
        ]
          .filter(Boolean)
          .join(', ');
      },
      blockCovers: async (ids) => {
        const rows = await this.prisma.blockImage.findMany({
          where: { blockId: { in: [...new Set(ids)] } },
          orderBy: [{ blockId: 'asc' }, { sortOrder: 'asc' }],
          select: { blockId: true, url: true },
        });
        const out = new Map<number, string>();
        for (const r of rows) if (!out.has(r.blockId)) out.set(r.blockId, r.url);
        return out;
      },
    };
  }
}
