import { Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Request as DbRequest } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  LEAD_CHANNEL_SETTING_KEYS,
  type LeadChannelSettings,
  amocrmEnabled,
  bitrix24Enabled,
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
import { RETRY_TICK_MS, isAutoRetryable, retryDueAt, RETRY_WINDOW_MS, MAX_ATTEMPTS } from './lead-retry';
import { pickUtm, sendAmoLead, sendBitrixLead, type UtmTags } from './crm-providers';

/** Каналы, которые есть в журнале отправок и которые можно повторить. */
export const LEAD_CHANNEL_NAMES = ['webhook', 'telegram', 'max', 'topnlab', 'bitrix24', 'amocrm'] as const;
export type LeadChannelName = (typeof LEAD_CHANNEL_NAMES)[number];

const TEST_LEAD = (siteUrl: string): LeadInfo => ({
  id: 0,
  name: 'Проверка подключения (удалите эту заявку)',
  phone: null,
  comment: 'Тестовая заявка из админки «CRM и уведомления»',
  typeLabel: 'Тест',
  objectLabel: '—',
  objectUrl: null,
  sourceUrl: null,
  adminUrl: `${siteUrl}/admin/crm-connect`,
});

/**
 * Новая заявка → все включённые каналы: CRM-вебхук, Telegram, MAX, TopnLab.
 * Вызывается после сохранения заявки и не задерживает ответ посетителю (fire-and-forget).
 *
 * Перед отправкой в журнал пишется строка «pending» на каждый включённый канал. Если канал не принял
 * заявку или сервер перезапустился на полпути, строку подбирает фоновый повтор (см. lead-retry.ts).
 */
@Injectable()
export class LeadNotifierService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LeadNotifierService.name);
  private retryTimer?: ReturnType<typeof setInterval>;
  private retrying = false;
  private readonly siteUrl = process.env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || 'https://www.ugakcent.ru';
  /** Подменяется в тестах. */
  fetchImpl: FetchLike = (url, init) => fetch(url, init);

  constructor(
    private readonly prisma: PrismaService,
    private readonly webhook: LeadWebhookService,
    private readonly telegram: TelegramNotifyService,
  ) {}

  onModuleInit(): void {
    this.retryTimer = setInterval(() => void this.retryDue(), RETRY_TICK_MS);
    this.retryTimer.unref?.();
  }

  onModuleDestroy(): void {
    clearInterval(this.retryTimer);
  }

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

  async notifyAll(row: DbRequest, only?: LeadChannelName): Promise<Record<string, ChannelResult>> {
    const s = await this.loadSettings();
    const channels = this.buildChannels(s, row).filter((c) => !only || c.name === only);
    const pending = only ? null : await this.openDeliveries(row.id, channels);
    const results: Array<{ channel: string; status: 'ok' | 'failed'; error?: string }> = [];
    const out = await runLeadChannels(row.id, channels, this.logger, (channel, status, error) => {
      results.push({ channel, status, error });
    });
    if (pending) await this.closeDeliveries(row.id, pending, results);
    return out;
  }

  /** Строки «pending» до отправки: channel → id. Сбой журнала отправке не мешает. */
  private async openDeliveries(requestId: number, channels: LeadChannel[]): Promise<Map<string, number>> {
    const ids = new Map<string, number>();
    try {
      for (const ch of channels) {
        if (!(await ch.enabled())) continue;
        const d = await this.prisma.leadDelivery.create({ data: { requestId, channel: ch.name, status: 'pending' } });
        ids.set(ch.name, d.id);
      }
    } catch (e) {
      this.logger.warn(`Lead delivery log failed for request ${requestId}: ${safeError(e)}`);
    }
    return ids;
  }

  private async closeDeliveries(
    requestId: number,
    ids: Map<string, number>,
    results: Array<{ channel: string; status: 'ok' | 'failed'; error?: string }>,
  ): Promise<void> {
    await this.logDeliveries(requestId, results.filter((r) => !ids.has(r.channel)), false);
    for (const r of results) {
      const id = ids.get(r.channel);
      if (!id) continue;
      await this.prisma.leadDelivery
        .update({ where: { id }, data: { status: r.status, error: r.error ? r.error.slice(0, 300) : null } })
        .catch((e) => this.logger.warn(`Lead delivery log failed for request ${requestId}: ${safeError(e)}`));
    }
  }

  /** Фоновый повтор недошедших заявок. Один проход за раз; ошибки — только в лог. */
  async retryDue(now = new Date()): Promise<number> {
    if (this.retrying) return 0;
    this.retrying = true;
    let sent = 0;
    try {
      const rows = await this.prisma.leadDelivery.findMany({
        where: {
          isTest: false,
          requestId: { not: null },
          status: { in: ['failed', 'pending'] },
          attempts: { lt: MAX_ATTEMPTS },
          createdAt: { gte: new Date(now.getTime() - RETRY_WINDOW_MS) },
        },
        orderBy: { updatedAt: 'asc' },
        take: 200,
      });
      for (const d of rows) {
        if (!isAutoRetryable(d) || retryDueAt(d).getTime() > now.getTime()) continue;
        const r = await this.retryDelivery(d.id).catch((e) => ({ ok: false, error: safeError(e) }));
        if (r.ok) sent += 1;
      }
    } catch (e) {
      this.logger.warn(`Lead retry pass failed: ${safeError(e)}`);
    } finally {
      this.retrying = false;
    }
    return sent;
  }

  private buildChannels(s: LeadChannelSettings, row: DbRequest): LeadChannel[] {
    let leadPromise: Promise<LeadInfo> | null = null;
    const lead = () => (leadPromise ??= this.leadInfo(row));
    const utm = pickUtm((row as { utm?: unknown }).utm);
    return [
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
          await this.sendTopnlab(s, await lead(), utm);
        },
      },
      {
        name: 'bitrix24',
        enabled: () => bitrix24Enabled(s),
        send: async () => {
          await sendBitrixLead(String(s.bitrix24_webhook_url), await lead(), utm, { fetchImpl: this.fetchImpl });
        },
      },
      {
        name: 'amocrm',
        enabled: () => amocrmEnabled(s),
        send: async () => {
          await this.sendAmo(s, await lead(), utm);
        },
      },
    ];
  }

  /** Журнал отправок. Сбой записи не влияет на доставку заявки. */
  private async logDeliveries(
    requestId: number | null,
    results: Array<{ channel: string; status: 'ok' | 'failed'; error?: string }>,
    isTest: boolean,
  ): Promise<void> {
    if (!results.length) return;
    try {
      await this.prisma.leadDelivery.createMany({
        data: results.map((r) => ({
          requestId,
          channel: r.channel,
          status: r.status,
          error: r.error ? r.error.slice(0, 300) : null,
          isTest,
        })),
      });
    } catch (e) {
      this.logger.warn(`Lead delivery log failed for request ${requestId ?? 'test'}: ${safeError(e)}`);
    }
  }

  /** «Повторить» в журнале: заново отправить заявку в один канал и обновить строку журнала. */
  async retryDelivery(deliveryId: number): Promise<{ ok: boolean; error?: string }> {
    const d = await this.prisma.leadDelivery.findUnique({ where: { id: deliveryId } });
    if (!d || !d.requestId) throw new NotFoundException('Запись журнала не найдена');
    if (!(LEAD_CHANNEL_NAMES as readonly string[]).includes(d.channel)) throw new NotFoundException('Неизвестный канал');
    const row = await this.prisma.request.findUnique({ where: { id: d.requestId } });
    if (!row) throw new NotFoundException('Заявка удалена');
    // Забираем строку: кнопка «Повторить» и фоновый повтор не отправят одну заявку дважды
    const claimed = await this.prisma.leadDelivery.updateMany({
      where: { id: d.id, status: d.status, attempts: d.attempts },
      data: { status: 'pending', attempts: { increment: 1 } },
    });
    if (!claimed.count) return { ok: false, error: 'Заявка уже отправляется — обновите журнал' };
    const res: { status?: 'ok' | 'failed'; error?: string } = {};
    const s = await this.loadSettings();
    const ch = this.buildChannels(s, row).find((c) => c.name === d.channel)!;
    await runLeadChannels(row.id, [ch], this.logger, (_c, st, err) => {
      res.status = st;
      res.error = err;
    });
    if (!res.status) {
      res.status = 'failed';
      res.error = 'Канал сейчас не настроен — заполните подключение';
    }
    await this.prisma.leadDelivery.update({
      where: { id: d.id },
      data: { status: res.status, error: res.error ? res.error.slice(0, 300) : null },
    });
    return res.status === 'ok' ? { ok: true } : { ok: false, error: res.error };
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

  private async sendAmo(s: LeadChannelSettings, lead: LeadInfo, utm: UtmTags) {
    const pipeline = Number.parseInt(String(s.amocrm_pipeline_id ?? '').trim(), 10);
    const r = await sendAmoLead(String(s.amocrm_domain ?? ''), String(s.amocrm_token ?? ''), lead, utm, {
      fetchImpl: this.fetchImpl,
      pipelineId: Number.isFinite(pipeline) && pipeline > 0 ? pipeline : null,
    });
    if (!r.noteOk) this.logger.warn(`amoCRM: note not added for request ${lead.id}`);
    return r;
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

  private async sendTopnlab(s: LeadChannelSettings, lead: LeadInfo, utm: UtmTags = {}) {
    const v = validateWebhookUrl(String(s.topnlab_api_url ?? ''));
    if (!v.ok) throw new HttpChannelError(`TopnLab: ${v.error}`);
    const utmText = Object.entries(utm).map(([k, v]) => `${k}=${v}`).join(', ');
    const payload = buildTopnlabPayload(utmText ? { ...lead, comment: [lead.comment, `UTM: ${utmText}`].filter(Boolean).join('. ') } : lead, {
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
        await sendMaxMessage(token, chatId, 'Проверка: уведомления о заявках с сайта «Южный акцент» подключены.', {
          fetchImpl: this.fetchImpl,
        });
        sent += 1;
      } catch (e) {
        lastError = safeError(e);
      }
    }
    return sent > 0 ? { ok: true, sent, recipients: chatIds.length } : { ok: false, error: lastError ?? 'Не доставлено' };
  }

  /** «Отправить тестовую заявку» для выбранной CRM; результат пишется в журнал с пометкой «тест». */
  async testCrm(channel: 'topnlab' | 'bitrix24' | 'amocrm' | 'webhook'): Promise<{ ok: boolean; error?: string }> {
    const s = await this.loadSettings();
    const lead = TEST_LEAD(this.siteUrl);
    const utm: UtmTags = { utm_source: 'test', utm_medium: 'admin' };
    let result: { ok: boolean; error?: string };
    try {
      if (channel === 'bitrix24') {
        if (!bitrix24Enabled(s)) return { ok: false, error: 'Вставьте адрес входящего вебхука и сохраните' };
        await sendBitrixLead(String(s.bitrix24_webhook_url), lead, utm, { fetchImpl: this.fetchImpl });
      } else if (channel === 'amocrm') {
        if (!amocrmEnabled(s)) return { ok: false, error: 'Укажите адрес аккаунта и токен и сохраните' };
        await this.sendAmo(s, lead, utm);
      } else if (channel === 'topnlab') {
        if (!topnlabEnabled(s)) return { ok: false, error: 'Не задан ключ appkey или адрес' };
        await this.sendTopnlab(s, lead, utm);
      } else {
        const r = await this.webhook.sendTest();
        if (!r.ok) throw new HttpChannelError(r.error ?? 'не принят');
      }
      result = { ok: true };
    } catch (e) {
      result = { ok: false, error: safeError(e) };
    }
    await this.logDeliveries(null, [{ channel, status: result.ok ? 'ok' : 'failed', error: result.error }], true);
    return result;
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
