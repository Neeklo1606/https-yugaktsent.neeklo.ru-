import { BadRequestException, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { TelegramNotifyService } from './telegram-notify.service';
import { LeadWebhookService } from './lead-webhook.service';
import { LeadNotifierService } from './lead-notifier.service';
import { MaxChatsService } from './max-chats.service';
import { amocrmEnabled, bitrix24Enabled, isOn, maxEnabled, parseMaxChatIds, topnlabEnabled } from '../content/lead-processors';
import { humanDeliveryError } from './crm-providers';
import { nextAutoRetryAt } from './lead-retry';

const CRM_CHANNELS = ['topnlab', 'amocrm', 'bitrix24', 'webhook'] as const;
type CrmChannel = (typeof CRM_CHANNELS)[number];

const filled = (v?: string | null) => Boolean(v && v.trim());

/** Админка → «Интеграции»: состояние подключений и кнопки «Проверить». Секреты наружу не отдаются. */
@ApiTags('Admin / Integrations')
@ApiBearerAuth()
@Controller('admin/integrations')
export class IntegrationsAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramNotifyService,
    private readonly webhook: LeadWebhookService,
    private readonly notifier: LeadNotifierService,
    private readonly maxChats: MaxChatsService,
  ) {}

  @Get('status')
  @Roles('admin')
  @ApiOperation({ summary: 'Состояние интеграций (без значений секретов)' })
  async status() {
    const keys = [
      'telegram_bot_token',
      'telegram_login_bot_username',
      'yandex_maps_api_key',
      'yandex_metrika_id',
      'yandex_verification',
      'google_site_verification',
      'lead_webhook_url',
      'telegram_notify_include_pd',
      'max_bot_token',
      'max_notify_chat_id',
      'max_notify_include_pd',
      'topnlab_appkey',
      'topnlab_api_url',
      'bitrix24_webhook_url',
      'amocrm_domain',
      'amocrm_token',
    ];
    const rows = await this.prisma.siteSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } });
    const v = Object.fromEntries(rows.map((r) => [r.key, r.value ?? '']));
    const [recipients, feedsTotal, feedsEnabled, feedsWithErrors, lastFeed] = await Promise.all([
      this.prisma.telegramNotifyRecipient.count({ where: { isActive: true } }),
      this.prisma.feedLink.count(),
      this.prisma.feedLink.count({ where: { isEnabled: true } }),
      this.prisma.feedLink.count({ where: { isEnabled: true, lastSyncError: { not: null } } }),
      this.prisma.feedLink.findFirst({ where: { lastSyncedAt: { not: null } }, orderBy: { lastSyncedAt: 'desc' }, select: { lastSyncedAt: true } }),
    ]);
    return {
      telegram: { tokenSet: filled(v.telegram_bot_token), recipients, includePd: isOn(v.telegram_notify_include_pd) },
      max: {
        tokenSet: filled(v.max_bot_token),
        chats: parseMaxChatIds(v.max_notify_chat_id).length,
        enabled: maxEnabled(v),
        includePd: isOn(v.max_notify_include_pd),
      },
      topnlab: { keySet: filled(v.topnlab_appkey), enabled: topnlabEnabled(v) },
      bitrix24: { enabled: bitrix24Enabled(v) },
      amocrm: { enabled: amocrmEnabled(v), domain: (v.amocrm_domain || '').trim() || null },
      maps: { keySet: filled(v.yandex_maps_api_key) },
      metrika: { id: (v.yandex_metrika_id || '').trim() || null },
      webmaster: { yandex: filled(v.yandex_verification), google: filled(v.google_site_verification) },
      webhook: { set: filled(v.lead_webhook_url) },
      feeds: { total: feedsTotal, enabled: feedsEnabled, withErrors: feedsWithErrors, lastSyncedAt: lastFeed?.lastSyncedAt ?? null },
    };
  }

  @Post('telegram/test')
  @Roles('admin')
  @ApiOperation({ summary: 'Проверить бота: getMe + тестовое сообщение получателям' })
  testTelegram() {
    return this.telegram.sendTest();
  }

  @Post('webhook/test')
  @Roles('admin')
  @ApiOperation({ summary: 'Отправить тестовую заявку на вебхук CRM' })
  testWebhook() {
    return this.webhook.sendTest();
  }

  @Post('max/test')
  @Roles('admin')
  @ApiOperation({ summary: 'MAX: тестовое сообщение в чаты уведомлений' })
  testMax() {
    return this.notifier.testMax();
  }

  @Get('max/chats')
  @Roles('admin')
  @ApiOperation({ summary: 'MAX: чаты, где есть бот, и какие из них получают заявки' })
  listMaxChats() {
    return this.maxChats.list();
  }

  @Post('max/chats/:chatId/connect')
  @Roles('admin')
  @ApiOperation({ summary: 'MAX: присылать заявки в этот чат' })
  connectMaxChat(@Param('chatId') chatId: string) {
    return this.maxChats.connect(chatId);
  }

  @Post('max/chats/:chatId/disconnect')
  @Roles('admin')
  @ApiOperation({ summary: 'MAX: больше не присылать заявки в этот чат' })
  disconnectMaxChat(@Param('chatId') chatId: string) {
    return this.maxChats.disconnect(chatId);
  }

  @Post('topnlab/test')
  @Roles('admin')
  @ApiOperation({ summary: 'TopnLab: создать тестовую заявку через importClient' })
  testTopnlab() {
    return this.notifier.testTopnlab();
  }

  /* ─── «CRM и уведомления»: подключение по шагам, тест, журнал отправок ─── */

  @Get('crm')
  @Roles('admin')
  @ApiOperation({ summary: 'Какие CRM подключены и как прошли последние отправки (без значений ключей)' })
  async crmStatus() {
    const s = await this.notifier.loadSettings();
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const [failed7d, ok7d, last] = await Promise.all([
      this.prisma.leadDelivery.groupBy({ by: ['channel'], where: { status: 'failed', isTest: false, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.leadDelivery.groupBy({ by: ['channel'], where: { status: 'ok', isTest: false, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.leadDelivery.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: { channel: true, status: true, createdAt: true, error: true } }),
    ]);
    const count = (rows: Array<{ channel: string; _count: { _all: number } }>, ch: string) =>
      rows.find((r) => r.channel === ch)?._count._all ?? 0;
    const enabled: Record<CrmChannel, boolean> = {
      topnlab: topnlabEnabled(s),
      amocrm: amocrmEnabled(s),
      bitrix24: bitrix24Enabled(s),
      webhook: filled(s.lead_webhook_url),
    };
    return {
      channels: CRM_CHANNELS.map((ch) => {
        const l = last.find((r) => r.channel === ch);
        return {
          channel: ch,
          enabled: enabled[ch],
          sent7d: count(ok7d, ch),
          failed7d: count(failed7d, ch),
          last: l ? { status: l.status, at: l.createdAt, error: l.error ? humanDeliveryError(l.error) : null } : null,
        };
      }),
    };
  }

  @Post('crm/:channel/test')
  @Roles('admin')
  @ApiOperation({ summary: 'Отправить тестовую заявку в выбранную CRM' })
  testCrm(@Param('channel') channel: string) {
    if (!(CRM_CHANNELS as readonly string[]).includes(channel)) throw new BadRequestException('Неизвестная CRM');
    return this.notifier.testCrm(channel as CrmChannel);
  }

  @Get('deliveries')
  @Roles('admin')
  @ApiOperation({ summary: 'Журнал отправок заявок в CRM и мессенджеры' })
  async deliveries(@Query('status') status?: string, @Query('limit') limit?: string) {
    const take = Math.min(Math.max(Number.parseInt(limit ?? '50', 10) || 50, 1), 200);
    const rows = await this.prisma.leadDelivery.findMany({
      where: status === 'failed' || status === 'ok' ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take,
      include: { request: { select: { id: true, type: true, createdAt: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      status: r.status,
      error: r.error ? humanDeliveryError(r.error) : null,
      attempts: r.attempts,
      nextRetryAt: nextAutoRetryAt(r),
      isTest: r.isTest,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      request: r.request ? { id: r.request.id, type: r.request.type, createdAt: r.request.createdAt } : null,
    }));
  }

  @Post('deliveries/:id/retry')
  @Roles('admin')
  @ApiOperation({ summary: 'Повторить неудачную отправку' })
  retryDelivery(@Param('id', ParseIntPipe) id: number) {
    return this.notifier.retryDelivery(id);
  }
}
