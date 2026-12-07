import { Injectable, Logger } from '@nestjs/common';
import type { Request as DbRequest } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  LEAD_CHANNEL_SETTING_KEYS,
  type LeadChannelSettings,
  isOn,
  maxEnabled,
  parseMaxChatIds,
  topnlabEnabled,
} from '../content/lead-processors';
import { LeadWebhookService, validateWebhookUrl } from './lead-webhook.service';
import { TelegramNotifyService } from './telegram-notify.service';
import {
  type ChannelResult,
  type FetchLike,
  type LeadChannel,
  type LeadInfo,
  HttpChannelError,
  buildMaxText,
  buildTopnlabPayload,
  runLeadChannels,
  safeError,
  sendMaxMessage,
  sendTopnlabLead,
} from './lead-channels';

/**
 * Новая заявка → все включённые каналы: CRM-вебхук, Telegram, MAX, TopnLab.
 * Вызывается после сохранения заявки и не задерживает ответ посетителю (fire-and-forget).
 */
@Injectable()
export class LeadNotifierService {
  private readonly logger = new Logger(LeadNotifierService.name);
  private readonly siteUrl = process.env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || 'https://yugaktsent.neeklo.ru';
  /** Подменяется в тестах. */
  fetchImpl: FetchLike = (url, init) => fetch(url, init);

  constructor(
    private readonly prisma: PrismaService,
    private readonly webhook: LeadWebhookService,
    private readonly telegram: TelegramNotifyService,
  ) {}

  async loadSettings(): Promise<LeadChannelSettings> {
    const rows = await this.prisma.siteSetting.findMany({
      where: { key: { in: [...LEAD_CHANNEL_SETTING_KEYS] } },
      select: { key: true, value: true },
    });
    return Object.fromEntries(rows.map((r) => [r.key, r.value ?? ''])) as LeadChannelSettings;
  }

  /** Не бросает исключений: всё, что пошло не так, — в лог без персональных данных. */
  dispatch(row: DbRequest): void {
    void this.notifyAll(row).catch((e) => {
      this.logger.warn(`Lead fan-out failed for request ${row.id}: ${safeError(e)}`);
    });
  }

  async notifyAll(row: DbRequest): Promise<Record<string, ChannelResult>> {
    const s = await this.loadSettings();
    let leadPromise: Promise<LeadInfo> | null = null;
    const lead = () => (leadPromise ??= this.leadInfo(row));
    const channels: LeadChannel[] = [
      {
        name: 'webhook',
        enabled: () => Boolean(s.lead_webhook_url?.trim()),
        send: () => this.webhook.deliver(row),
      },
      {
        name: 'telegram',
        enabled: () => this.telegram.isConfigured(),
        send: async () => {
          const ok = await this.telegram.notifyNewRequest(row);
          if (!ok) throw new HttpChannelError('Telegram: ни одному получателю не доставлено');
          await this.prisma.request.update({ where: { id: row.id }, data: { telegramSent: true } });
        },
      },
      {
        name: 'max',
        enabled: () => maxEnabled(s),
        send: async () => this.sendMax(s, await lead()),
      },
      {
        name: 'topnlab',
        enabled: () => topnlabEnabled(s),
        send: async () => {
          await this.sendTopnlab(s, await lead());
        },
      },
    ];
    return runLeadChannels(row.id, channels, this.logger);
  }

  private async leadInfo(row: DbRequest): Promise<LeadInfo> {
    const obj = await this.telegram
      .resolveRequestObject(row)
      .catch(() => ({ label: 'Не указан', url: row.sourceUrl ?? null }));
    return {
      id: row.id,
      name: row.name ?? null,
      phone: row.phone ?? null,
      email: (row as { email?: string | null }).email ?? null,
      comment: row.comment ?? null,
      typeLabel: this.telegram.requestTypeRu(row.type),
      objectLabel: obj.label,
      objectUrl: obj.url,
      sourceUrl: row.sourceUrl ?? null,
      adminUrl: `${this.siteUrl}/admin/requests/${row.id}`,
    };
  }

  private async sendMax(s: LeadChannelSettings, lead: LeadInfo): Promise<void> {
    const token = String(s.max_bot_token ?? '').trim();
    const text = buildMaxText(lead, isOn(s.max_notify_include_pd));
    const chatIds = parseMaxChatIds(s.max_notify_chat_id);
    let sent = 0;
    for (const chatId of chatIds) {
      try {
        await sendMaxMessage(token, chatId, text, { fetchImpl: this.fetchImpl });
        sent += 1;
      } catch (e) {
        this.logger.warn(`MAX send failed for request ${lead.id}, chat #${chatIds.indexOf(chatId) + 1}: ${safeError(e)}`);
      }
    }
    if (sent === 0) throw new HttpChannelError('MAX: ни в один чат не доставлено');
  }

  private async sendTopnlab(s: LeadChannelSettings, lead: LeadInfo) {
    const v = validateWebhookUrl(String(s.topnlab_api_url ?? ''));
    if (!v.ok) throw new HttpChannelError(`TopnLab: ${v.error}`);
    const payload = buildTopnlabPayload(lead, {
      appkey: String(s.topnlab_appkey ?? '').trim(),
      action: String(s.topnlab_action ?? '1').trim() === '0' ? 0 : 1,
      toNumber: s.topnlab_to_number,
    });
    const r = await sendTopnlabLead(v.url, payload, { fetchImpl: this.fetchImpl });
    if (r.warnings) this.logger.warn(`TopnLab accepted request ${lead.id} with ${r.warnings} warning(s)`);
    return r;
  }

  /* ─── Кнопки «Проверить» в админке ─── */

  async testMax(): Promise<{ ok: boolean; sent?: number; recipients?: number; error?: string }> {
    const s = await this.loadSettings();
    if (!maxEnabled(s)) return { ok: false, error: 'Не заданы токен бота и chat_id' };
    const token = String(s.max_bot_token).trim();
    const chatIds = parseMaxChatIds(s.max_notify_chat_id);
    let sent = 0;
    let lastError: string | undefined;
    for (const chatId of chatIds) {
      try {
        await sendMaxMessage(token, chatId, 'Проверка: уведомления о заявках с сайта «Южный Акцент» подключены.', {
          fetchImpl: this.fetchImpl,
        });
        sent += 1;
      } catch (e) {
        lastError = safeError(e);
      }
    }
    return sent > 0 ? { ok: true, sent, recipients: chatIds.length } : { ok: false, error: lastError ?? 'Не доставлено' };
  }

  async testTopnlab(): Promise<{ ok: boolean; error?: string }> {
    const s = await this.loadSettings();
    if (!topnlabEnabled(s)) return { ok: false, error: 'Не задан ключ appkey или адрес' };
    try {
      await this.sendTopnlab(s, {
        id: 0,
        name: 'Проверка интеграции (удалите эту заявку)',
        phone: null,
        comment: 'Тестовая отправка из админки «Ключи и подключения»',
        typeLabel: 'Тест',
        objectLabel: '—',
        objectUrl: null,
        sourceUrl: null,
        adminUrl: `${this.siteUrl}/admin/integrations`,
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: safeError(e) };
    }
  }
}
