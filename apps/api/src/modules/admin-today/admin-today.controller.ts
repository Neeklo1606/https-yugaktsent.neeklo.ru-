import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { feedHealth, humanFeedError } from './admin-today.util';

type Hint = { id: string; text: string; to: string; action: string };

/** Главная админки: что требует внимания сегодня — заявки, фиды, черновики новостей, подсказки. */
@ApiTags('Admin / Today')
@ApiBearerAuth()
@Controller('admin/today')
export class AdminTodayController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Roles('agent')
  @ApiOperation({ summary: 'Сводка «Что сделать сегодня»' })
  async today(@CurrentUser('role') role: string) {
    const isStaff = ['admin', 'editor', 'manager'].includes(role);
    // Страница «CRM и уведомления» открыта только администратору — остальным не даём ссылку в тупик
    const isAdmin = role === 'admin';
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const day = new Date(Date.now() - 24 * 3600 * 1000);

    const [newCount, todayCount, latestNew, feeds, listingCounts, newsDrafts, newsDraftCount, failedDeliveries, settings, manualNoPhoto, wizardDrafts] =
      await Promise.all([
        this.prisma.request.count({ where: { status: 'NEW' } }),
        this.prisma.request.count({ where: { createdAt: { gte: startOfDay } } }),
        this.prisma.request.findMany({
          where: { status: 'NEW' },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, name: true, type: true, createdAt: true, sourceUrl: true },
        }),
        isStaff
          ? this.prisma.feedLink.findMany({
              orderBy: [{ isEnabled: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                name: true,
                blockName: true,
                isEnabled: true,
                sortOrder: true,
                lastSyncedAt: true,
                lastSyncStatus: true,
                lastSyncTotal: true,
                lastSyncError: true,
                updatedAt: true,
              },
            })
          : Promise.resolve([]),
        isStaff
          ? this.prisma.listing.groupBy({ by: ['dataSource'], where: { isPublished: true, visibility: 'PUBLIC' }, _count: { _all: true } })
          : Promise.resolve([]),
        isStaff
          ? this.prisma.news.findMany({
              where: { isPublished: false, workflowStatus: { in: ['NEW', 'REWRITTEN', 'DRAFT'] } },
              orderBy: { createdAt: 'desc' },
              take: 3,
              select: { id: true, title: true, workflowStatus: true, createdAt: true },
            })
          : Promise.resolve([]),
        isStaff ? this.prisma.news.count({ where: { isPublished: false, workflowStatus: { in: ['NEW', 'REWRITTEN', 'DRAFT'] } } }) : Promise.resolve(0),
        isStaff ? this.prisma.leadDelivery.count({ where: { status: 'failed', isTest: false, createdAt: { gte: day } } }) : Promise.resolve(0),
        this.prisma.siteSetting.findMany({
          where: { key: { in: ['phone_main', 'lead_webhook_url', 'topnlab_appkey', 'bitrix24_webhook_url', 'amocrm_token', 'yandex_maps_api_key'] } },
          select: { key: true, value: true },
        }),
        this.prisma.listing.count({
          where: {
            dataSource: 'MANUAL',
            isPublished: true,
            visibility: 'PUBLIC',
            AND: [
              { OR: [{ apartment: null }, { apartment: { finishingPhotoUrl: null } }] },
              { OR: [{ house: null }, { house: { photoUrl: null } }] },
              { OR: [{ land: null }, { land: { photoUrl: null } }] },
              { OR: [{ commercial: null }, { commercial: { photoUrl: null } }] },
              { OR: [{ parking: null }, { parking: { photoUrl: null } }] },
            ],
          },
        }),
        this.prisma.listing.count({ where: { dataSource: 'MANUAL', visibility: 'DRAFT' } }),
      ]);

    const v = Object.fromEntries(settings.map((s) => [s.key, (s.value ?? '').trim()]));
    const hints: Hint[] = [];
    if (newCount > 0) hints.push({ id: 'requests', text: `Новых заявок без ответа: ${newCount}. Чем быстрее звонок, тем выше шанс сделки.`, to: '/admin/requests?status=NEW', action: 'Открыть заявки' });
    if (isAdmin && failedDeliveries > 0)
      hints.push({ id: 'crm-failed', text: `За сутки ${failedDeliveries} заявок не дошли до CRM или мессенджера.`, to: '/admin/crm-connect', action: 'Повторить отправку' });
    if (isAdmin && !v.lead_webhook_url && !v.topnlab_appkey && !v.bitrix24_webhook_url && !v.amocrm_token)
      hints.push({ id: 'crm-none', text: 'Заявки пока никуда не дублируются. Подключите CRM — это займёт 3 минуты.', to: '/admin/crm-connect', action: 'Подключить CRM' });
    if (manualNoPhoto > 0) hints.push({ id: 'no-photo', text: `Объектов без фото на сайте: ${manualNoPhoto}. Без фото площадки их не примут.`, to: '/admin/my-listings', action: 'Добавить фото' });
    if (wizardDrafts > 0) hints.push({ id: 'drafts', text: `Незавершённых черновиков объектов: ${wizardDrafts}.`, to: '/admin/my-listings', action: 'Дозаполнить' });
    if (isStaff && !v.phone_main) hints.push({ id: 'phone', text: 'На сайте не указан основной телефон — он нужен для выгрузок на Авито и ЦИАН.', to: '/admin/settings', action: 'Указать телефон' });
    if (isStaff && newsDraftCount > 0) hints.push({ id: 'news', text: `Новостей ждут проверки: ${newsDraftCount}.`, to: '/admin/news', action: 'Проверить новости' });

    const now = new Date();
    return {
      requests: { newCount, todayCount, latest: latestNew },
      feeds: feeds.map((f) => ({
        id: f.id,
        name: f.name,
        blockName: f.blockName,
        sortOrder: f.sortOrder,
        isEnabled: f.isEnabled,
        lastSyncedAt: f.lastSyncedAt,
        total: f.lastSyncTotal,
        health: feedHealth(f, now),
        error: f.lastSyncStatus === 'error' ? humanFeedError(f.lastSyncError) : null,
      })),
      listings: Object.fromEntries(listingCounts.map((r) => [r.dataSource, r._count._all])),
      news: { draftCount: newsDraftCount, latest: newsDrafts },
      crm: { failed24h: failedDeliveries },
      hints,
    };
  }
}
