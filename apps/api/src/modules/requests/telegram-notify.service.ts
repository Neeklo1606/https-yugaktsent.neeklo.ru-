import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as https from 'node:https';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  Block,
  Listing,
  RequestStatus,
  RequestType,
  RequestEventType,
  TelegramNotifyAccessStatus,
  type Request as DbRequest,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { telegramProxyUrl, telegramRequestOptions } from './telegram-proxy';
import { MetricsService } from '../../monitoring/metrics.service';
import { ContentService } from '../content/content.service';
import { UsersService } from '../users/users.service';
import { RequestEventsService } from './request-events.service';
import { AttentionRoutingService } from '../crm-notifications/attention-routing.service';
import { MENU_LABELS } from '../telegram-bot/bot-dialog';
import { clientBotEnabled } from '../telegram-bot/client-bot-switch';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

@Injectable()
export class TelegramNotifyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramNotifyService.name);
  private cache: { token: string; at: number } | null = null;
  private static readonly CACHE_MS = 20_000;
  private readonly webhookUrl = process.env.TELEGRAM_WEBHOOK_URL?.trim() ?? '';
  private readonly publicSiteUrl =
    (process.env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || 'https://www.ugakcent.ru');
  /** Клиентский режим бота (подбор, заявки) — модуль telegram-bot регистрирует себя при старте. */
  private clientHandler: { handleUpdate(update: unknown): Promise<boolean> } | null = null;

  constructor(
    private readonly content: ContentService,
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly metrics: MetricsService,
    private readonly requestEvents: RequestEventsService,
    private readonly attention: AttentionRoutingService,
  ) {}

  /** Прокси для api.telegram.org (сервер в РФ: прямой доступ к Telegram закрыт). Пример: http://host:port */
  private readonly proxyUrl = telegramProxyUrl();
  /** TELEGRAM_POLLING=1 — забирать сообщения боту через getUpdates (входящий вебхук до сервера не доходит). */
  private readonly polling = ['1', 'true', 'yes'].includes(
    (process.env.TELEGRAM_POLLING ?? '').trim().toLowerCase(),
  );
  private pollStopped = false;

  async onModuleInit() {
    await this.ensureWebhookConfigured();
    await this.ensureBotCommandsConfigured();
    if (this.polling) void this.pollLoop();
  }

  onModuleDestroy() {
    this.pollStopped = true;
  }

  /** Долгий опрос getUpdates: каждое обновление обрабатывается так же, как вебхук. */
  private async pollLoop() {
    let offset = 0;
    let webhookDropped = false;
    this.logger.log(`Telegram polling enabled${this.proxyUrl ? ' (via proxy)' : ''}`);
    for (let i = 0; i < 50 && !this.clientHandler && !this.pollStopped; i++) await this.sleep(100);
    while (!this.pollStopped) {
      const token = await this.getCachedBotToken();
      if (!token) {
        await this.sleep(30_000);
        continue;
      }
      try {
        if (!webhookDropped) {
          await this.telegramRequest(token, 'deleteWebhook', { drop_pending_updates: false });
          webhookDropped = true;
        }
        const res = await this.telegramRequest<{ ok: boolean; result?: Array<{ update_id: number }> }>(
          token,
          'getUpdates',
          { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
          40_000,
        );
        for (const upd of res?.result ?? []) {
          offset = Math.max(offset, upd.update_id + 1);
          await this.handleWebhookUpdate(upd);
        }
      } catch (e) {
        this.logger.warn(`Telegram polling error: ${e instanceof Error ? e.message : String(e)}`);
        await this.sleep(10_000);
      }
    }
  }

  private async getCachedBotToken(): Promise<string> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < TelegramNotifyService.CACHE_MS) {
      return this.cache.token;
    }
    const token = await this.content.getTelegramBotToken();
    this.cache = { token, at: now };
    return token;
  }

  invalidateCache() {
    this.cache = null;
  }

  async isConfigured(): Promise<boolean> {
    const token = await this.getCachedBotToken();
    if (!token) return false;
    const recipientsCount = await this.prisma.telegramNotifyRecipient.count({
      where: { isActive: true },
    });
    return recipientsCount > 0;
  }

  async notifyNewRequest(row: DbRequest): Promise<boolean> {
    const token = await this.getCachedBotToken();
    if (!token) {
      return false;
    }
    const recipients = await this.prisma.telegramNotifyRecipient.findMany({
      where: { isActive: true },
      select: { id: true, telegramChatId: true },
    });
    if (recipients.length === 0) return false;

    const typeLabel = this.requestTypeRu(row.type);
    const obj = await this.resolveRequestObject(row);
    // Серверы Telegram за пределами РФ: имя и телефон уходят туда только если оператор
    // явно включил настройку telegram_notify_include_pd (после уведомления РКН по ст. 12 152-ФЗ).
    // По умолчанию — только номер заявки и ссылка в админку, без персональных данных.
    const includePd = await this.prisma.siteSetting
      .findUnique({ where: { key: 'telegram_notify_include_pd' }, select: { value: true } })
      .then((r) => ['1', 'true', 'yes'].includes(String(r?.value ?? '').trim().toLowerCase()))
      .catch(() => false);
    const pdLines = includePd
      ? [`<b>Имя:</b> ${escapeHtml(row.name || '—')}`, `<b>Телефон:</b> ${escapeHtml(row.phone || '—')}`]
      : [`<b>Заявка №${row.id}</b> — контакты в админке: ${escapeHtml(`${this.publicSiteUrl}/admin/requests/${row.id}`)}`];
    const fromBot = (row.utm as Record<string, unknown> | null)?.utm_source === 'telegram_bot';
    const lines = [
      fromBot ? '<b>Новая заявка из Telegram-бота «Южный акцент»</b>' : '<b>Новая заявка с сайта «Южный акцент»</b>',
      '',
      ...pdLines,
      `<b>Тип заявки:</b> ${escapeHtml(typeLabel)}`,
      `<b>Объект:</b> ${escapeHtml(obj.label)}`,
      obj.url ? `<b>Ссылка:</b> ${escapeHtml(obj.url)}` : null,
    ].filter(Boolean) as string[];

    const text = lines.join('\n');
    const replyMarkup = {
      inline_keyboard: [[
        { text: 'Принять заявку', callback_data: `rq|${row.id}` },
      ]],
    };
    let sentCount = 0;
    for (const recipient of recipients) {
      const ok = await this.sendMessage(token, recipient.telegramChatId, text, 'HTML', replyMarkup);
      if (ok) {
        sentCount += 1;
      } else {
        this.logger.warn(`Telegram send failed for recipient=${recipient.id}`);
      }
    }
    return sentCount > 0;
  }

  async listAccessRequests(status?: TelegramNotifyAccessStatus) {
    return this.prisma.telegramNotifyAccessRequest.findMany({
      where: status ? { status } : {},
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async listRecipients() {
    return this.prisma.telegramNotifyRecipient.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async approveAccessRequest(id: number, reviewerId: string) {
    const req = await this.prisma.telegramNotifyAccessRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException(`Telegram access request ${id} not found`);

    const now = new Date();
    const updatedRequest = await this.prisma.telegramNotifyAccessRequest.update({
      where: { id },
      data: {
        status: TelegramNotifyAccessStatus.APPROVED,
        reviewedBy: reviewerId,
        reviewedAt: now,
      },
    });

    await this.prisma.telegramNotifyRecipient.upsert({
      where: { telegramUserId: req.telegramUserId },
      update: {
        telegramChatId: req.telegramChatId,
        telegramUsername: req.telegramUsername,
        telegramFirstName: req.telegramFirstName,
        telegramLastName: req.telegramLastName,
        isActive: true,
        approvedBy: reviewerId,
        approvedAt: now,
      },
      create: {
        telegramUserId: req.telegramUserId,
        telegramChatId: req.telegramChatId,
        telegramUsername: req.telegramUsername,
        telegramFirstName: req.telegramFirstName,
        telegramLastName: req.telegramLastName,
        isActive: true,
        approvedBy: reviewerId,
        approvedAt: now,
      },
    });

    const token = await this.getCachedBotToken();
    if (token) {
      const displayName = [req.telegramFirstName, req.telegramLastName].filter(Boolean).join(' ').trim();
      const hello = displayName.length > 0 ? `, ${displayName}` : '';
      await this.sendMessage(
        token,
        req.telegramChatId,
        `Готово${hello}! Доступ к уведомлениям «Южный акцент» одобрен. Теперь вы будете получать новые заявки.`,
      );
    }

    return updatedRequest;
  }

  async rejectAccessRequest(id: number, reviewerId: string) {
    const req = await this.prisma.telegramNotifyAccessRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException(`Telegram access request ${id} not found`);

    const updated = await this.prisma.telegramNotifyAccessRequest.update({
      where: { id },
      data: {
        status: TelegramNotifyAccessStatus.REJECTED,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
      },
    });

    const token = await this.getCachedBotToken();
    if (token) {
      await this.sendMessage(
        token,
        req.telegramChatId,
        'Запрос на доступ к уведомлениям отклонён. Обратитесь к администратору сайта.',
      );
    }

    return updated;
  }

  async deactivateRecipient(id: number) {
    return this.prisma.telegramNotifyRecipient.update({
      where: { id },
      data: { isActive: false },
    });
  }

  /** Регистрирует клиентский режим бота (TelegramClientBotService). */
  setClientHandler(handler: { handleUpdate(update: unknown): Promise<boolean> }) {
    this.clientHandler = handler;
  }

  /**
   * Вызов Bot API для клиентского режима: один повтор при сетевой ошибке, без повторов при 4xx
   * (например, «message is not modified» или недоступное фото). Не бросает исключений.
   */
  async botApi<T = unknown>(
    method: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; result?: T; description?: string }> {
    const token = await this.getCachedBotToken();
    if (!token) return { ok: false, description: 'bot token is not set' };
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await this.telegramRequest<{ ok: boolean; result?: T; description?: string }>(token, method, body);
        return res ?? { ok: false };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const m = msg.match(/^HTTP (4\d\d): ([\s\S]*)$/);
        if (m) {
          let description = m[2];
          try {
            description = (JSON.parse(m[2]) as { description?: string }).description ?? description;
          } catch {
            // не JSON — оставляем как есть
          }
          if (method === 'sendMessage' || method === 'sendPhoto') {
            this.metrics.recordTelegramSendFailure(method, 'bad_request');
          }
          return { ok: false, description };
        }
        if (attempt === 2) {
          this.logger.warn(`Telegram ${method} failed: ${msg}`);
          return { ok: false, description: msg };
        }
        await this.sleep(300);
      }
    }
    return { ok: false };
  }

  /**
   * Служебные обновления (кнопка «Принять заявку», /admin, привязка аккаунта, избранное сотрудника)
   * обрабатываются здесь; всё остальное — клиентский режим бота (модуль telegram-bot).
   */
  async handleWebhookUpdate(update: unknown): Promise<void> {
    try {
      const callback = this.extractCallbackQuery(update);
      if (callback?.data && /^rq(_done)?\|/.test(callback.data)) {
        await this.handleCallbackQuery(callback);
        return;
      }

      const message = this.extractMessage(update);
      if (message?.text) {
        const text = message.text.trim();
        const parts = text.split(/\s+/);
        const command = (parts[0] ?? '').toLowerCase().split('@')[0];
        const arg = parts[1] ?? '';
        const isFavorites = command === '/favorites' || /^(❤️?\s*)?избранное$/i.test(text);
        if (command === '/admin' || (command === '/start' && arg.startsWith('tg_link_')) || isFavorites) {
          this.logger.log(`Telegram staff command received: ${isFavorites ? '/favorites' : command}`);
          const token = await this.getCachedBotToken();
          if (!token) return;
          if (command === '/admin') {
            await this.requestAdminAccess(token, message);
          } else if (isFavorites) {
            await this.sendFavorites(token, message.chat.id, message.from?.id ?? null);
          } else {
            await this.linkTelegramAccount(token, message, arg.slice('tg_link_'.length));
          }
          return;
        }
      }

      if (this.clientHandler) {
        await this.clientHandler.handleUpdate(update);
      } else if (callback?.id) {
        const token = await this.getCachedBotToken();
        if (token) await this.answerCallback(token, callback.id, '');
      } else {
        await this.replyClientBotClosed(update);
      }
    } catch (e) {
      this.logger.warn(
        `Telegram webhook handle error: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Клиентский режим выключен (TELEGRAM_CLIENT_BOT): посторонним — только ссылка на сайт.
   * Имя и телефон в чате не спрашиваем и присланный контакт не обрабатываем.
   */
  private async replyClientBotClosed(update: unknown) {
    const raw = (update as { message?: { chat?: { id?: unknown; type?: string } } } | null)?.message;
    const chatId = this.toBigInt(raw?.chat?.id);
    if (!chatId || (raw?.chat?.type && raw.chat.type !== 'private')) return;
    const token = await this.getCachedBotToken();
    if (!token) return;
    await this.sendMessage(
      token,
      chatId,
      `Этот бот сейчас работает для сотрудников агентства. Подобрать квартиру и оставить заявку можно на сайте: ${this.publicSiteUrl}`,
      undefined,
      this.quickMenu(),
    );
  }

  private async linkTelegramAccount(
    token: string,
    message: { chat: { id: bigint }; from?: { id: bigint; username?: string } },
    tokenArg: string,
  ) {
    if (!message.from) return;
    try {
      const linked = await this.users.linkTelegramByToken(tokenArg, {
        id: message.from.id,
        username: message.from.username ?? null,
      });
      await this.sendMessage(
        token,
        message.chat.id,
        linked.ok
          ? `Telegram успешно привязан к пользователю ${linked.fullName || linked.userId}.`
          : 'Ссылка привязки недействительна или устарела. Запросите новую в админке.',
        undefined,
        this.quickMenu(),
      );
    } catch (e) {
      await this.sendMessage(
        token,
        message.chat.id,
        e instanceof Error ? e.message : 'Не удалось привязать Telegram. Обратитесь к администратору.',
        undefined,
        this.quickMenu(),
      );
    }
  }

  private async requestAdminAccess(
    token: string,
    message: {
      text: string;
      chat: { id: bigint; type?: string };
      from?: { id: bigint; username?: string; first_name?: string; last_name?: string };
    },
  ) {
    if (!message.from) return;
    if (message.chat.type && message.chat.type !== 'private') {
      await this.sendMessage(token, message.chat.id, 'Команда /admin доступна только в личном чате с ботом.');
      return;
    }

    const existingRecipient = await this.prisma.telegramNotifyRecipient.findUnique({
      where: { telegramUserId: message.from.id },
      select: { isActive: true },
    });
    if (existingRecipient?.isActive) {
      await this.sendMessage(token, message.chat.id, 'Вы уже одобрены и получаете уведомления.');
      return;
    }

    const pending = await this.prisma.telegramNotifyAccessRequest.findFirst({
      where: {
        telegramUserId: message.from.id,
        status: TelegramNotifyAccessStatus.PENDING,
      },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) {
      await this.sendMessage(
        token,
        message.chat.id,
        `Заявка уже отправлена и ждёт одобрения (#${pending.id}).`,
      );
      return;
    }

    const created = await this.prisma.telegramNotifyAccessRequest.create({
      data: {
        telegramUserId: message.from.id,
        telegramChatId: message.chat.id,
        telegramUsername: message.from.username ?? null,
        telegramFirstName: message.from.first_name ?? null,
        telegramLastName: message.from.last_name ?? null,
        status: TelegramNotifyAccessStatus.PENDING,
      },
    });

    await this.sendMessage(
      token,
      message.chat.id,
      `Заявка на доступ отправлена (#${created.id}). После одобрения в админке вы начнёте получать уведомления.`,
    );
  }

  private extractMessage(update: unknown): {
    text: string;
    chat: { id: bigint; type?: string };
    from?: { id: bigint; username?: string; first_name?: string; last_name?: string };
  } | null {
    if (!update || typeof update !== 'object') return null;
    const raw = update as Record<string, unknown>;
    const message = raw.message ?? raw.edited_message ?? raw.channel_post;
    if (!message || typeof message !== 'object') return null;
    const msg = message as Record<string, unknown>;
    if (typeof msg.text !== 'string') return null;

    const chat = msg.chat as Record<string, unknown> | undefined;
    const chatId = this.toBigInt(chat?.id);
    if (!chatId) return null;

    const fromRaw = msg.from as Record<string, unknown> | undefined;
    const fromId = this.toBigInt(fromRaw?.id);

    return {
      text: msg.text,
      chat: { id: chatId, type: typeof chat?.type === 'string' ? chat.type : undefined },
      from: fromId
        ? {
            id: fromId,
            username: typeof fromRaw?.username === 'string' ? fromRaw.username : undefined,
            first_name: typeof fromRaw?.first_name === 'string' ? fromRaw.first_name : undefined,
            last_name: typeof fromRaw?.last_name === 'string' ? fromRaw.last_name : undefined,
          }
        : undefined,
    };
  }

  private extractCallbackQuery(update: unknown): {
    id: string;
    data: string;
    chatId: bigint;
    messageId: number;
    fromId: bigint | null;
  } | null {
    if (!update || typeof update !== 'object') return null;
    const raw = update as Record<string, unknown>;
    const callback = raw.callback_query as Record<string, unknown> | undefined;
    if (!callback) return null;
    const id = typeof callback.id === 'string' ? callback.id : '';
    const data = typeof callback.data === 'string' ? callback.data : '';
    const message = callback.message as Record<string, unknown> | undefined;
    const chat = message?.chat as Record<string, unknown> | undefined;
    const from = callback.from as Record<string, unknown> | undefined;
    const chatId = this.toBigInt(chat?.id);
    const fromId = this.toBigInt(from?.id);
    const messageId = typeof message?.message_id === 'number' ? message.message_id : 0;
    if (!id || !data || !chatId) return null;
    return { id, data, chatId, messageId, fromId };
  }

  private async handleCallbackQuery(callback: {
    id: string;
    data: string;
    chatId: bigint;
    messageId: number;
    fromId: bigint | null;
  }) {
    const token = await this.getCachedBotToken();
    if (!token) return;

    const parts = callback.data.split('|');
    if (parts[0] === 'rq') {
      const requestId = parseInt(parts[1] ?? '', 10);
      if (Number.isFinite(requestId) && requestId > 0) {
        await this.claimRequestFromTelegram(token, callback, requestId);
      }
      return;
    }
    if (parts[0] === 'rq_done') {
      await this.answerCallback(token, callback.id, 'Эта заявка уже принята');
      return;
    }
    await this.answerCallback(token, callback.id, '');
  }

  private toBigInt(value: unknown): bigint | null {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
    if (typeof value === 'string' && value.trim() !== '') {
      try {
        return BigInt(value);
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Проверка из админки («Интеграции»): токен действителен (getMe) и тестовое сообщение доходит
   * до активных получателей. Персональных данных в тексте нет.
   */
  async sendTest(): Promise<{ ok: boolean; bot?: string; recipients: number; sent: number; error?: string }> {
    this.invalidateCache();
    const token = await this.getCachedBotToken();
    if (!token) return { ok: false, recipients: 0, sent: 0, error: 'Токен бота не задан' };
    let bot: string | undefined;
    try {
      const me = await this.telegramRequest<{ ok: boolean; result?: { username?: string }; description?: string }>(token, 'getMe', {});
      if (!me.ok) return { ok: false, recipients: 0, sent: 0, error: me.description || 'Telegram не принял токен' };
      bot = me.result?.username ? `@${me.result.username}` : undefined;
    } catch (e) {
      return { ok: false, recipients: 0, sent: 0, error: e instanceof Error ? e.message : String(e) };
    }
    const recipients = await this.prisma.telegramNotifyRecipient.findMany({
      where: { isActive: true },
      select: { telegramChatId: true },
    });
    let sent = 0;
    for (const r of recipients) {
      if (await this.sendMessage(token, r.telegramChatId, 'Проверка уведомлений сайта «Южный акцент»: бот подключён, заявки будут приходить сюда.')) sent += 1;
    }
    return {
      ok: recipients.length === 0 || sent > 0,
      bot,
      recipients: recipients.length,
      sent,
      ...(recipients.length === 0 ? { error: 'Получателей нет: менеджер пишет боту /admin и одобряется в «Telegram уведомления команды»' } : {}),
    };
  }

  private async sendMessage(
    token: string,
    chatId: bigint,
    text: string,
    parseMode?: 'HTML',
    replyMarkup?: Record<string, unknown>,
  ): Promise<boolean> {
    const payload = {
      chat_id: chatId.toString(),
      text,
      ...(parseMode ? { parse_mode: parseMode } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      disable_web_page_preview: true,
    };
    let lastFailureKind: 'not_ok' | 'http_error' = 'http_error';
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const data = await this.telegramRequest<{ ok: boolean; error_code?: number; description?: string }>(
          token,
          'sendMessage',
          payload,
        );
        if (data.ok) return true;
        lastFailureKind = 'not_ok';
        this.logger.warn(
          `Telegram sendMessage failed [attempt ${attempt}/3]: ${data.error_code ?? ''} ${data.description ?? ''}`,
        );
      } catch (e) {
        if (this.isTelegramBadRequest(e)) {
          this.logger.warn(
            `Telegram sendMessage bad request (no retry): ${e instanceof Error ? e.message : String(e)}`,
          );
          this.metrics.recordTelegramSendFailure('sendMessage', 'bad_request');
          return false;
        }
        lastFailureKind = 'http_error';
        this.logger.warn(
          `Telegram sendMessage error [attempt ${attempt}/3]: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      await this.sleep(250 * attempt);
    }
    this.metrics.recordTelegramSendFailure('sendMessage', lastFailureKind);
    return false;
  }

  private async claimRequestFromTelegram(
    token: string,
    callback: {
      id: string;
      chatId: bigint;
      messageId: number;
      fromId: bigint | null;
    },
    requestId: number,
  ) {
    if (!callback.fromId) {
      await this.answerCallback(token, callback.id, 'Не удалось определить Telegram-пользователя');
      return;
    }

    const user = await this.prisma.user.findFirst({
      where: {
        telegramId: callback.fromId,
        isActive: true,
        role: { in: ['manager', 'agent', 'editor', 'admin'] },
      },
      select: { id: true, fullName: true, email: true, role: true },
    });
    if (!user) {
      await this.answerCallback(token, callback.id, 'Привяжите Telegram к сотруднику агентства');
      await this.sendMessage(
        token,
        callback.chatId,
        'Заявку может принять только сотрудник с привязанным Telegram.',
      );
      return;
    }

    const request = await this.prisma.request.findUnique({
      where: { id: requestId },
      include: { assignedUser: { select: { fullName: true, email: true } } },
    });
    if (!request) {
      await this.answerCallback(token, callback.id, 'Заявка не найдена');
      return;
    }

    const managerName = user.fullName || user.email || 'менеджер';
    if (request.assignedTo && request.assignedTo !== user.id) {
      const assignedName = request.assignedUser?.fullName || request.assignedUser?.email || 'другой менеджер';
      await this.answerCallback(token, callback.id, `Уже принято: ${assignedName}`);
      return;
    }

    await this.prisma.request.update({
      where: { id: request.id },
      data: {
        assignedTo: user.id,
        status: RequestStatus.IN_PROGRESS,
      },
    });

    const assignEv = await this.requestEvents.append(request.id, RequestEventType.ASSIGNED, {
      actorId: user.id,
      note: 'Принято через Telegram',
    });
    if (request.status !== RequestStatus.IN_PROGRESS) {
      await this.requestEvents.append(request.id, RequestEventType.STATUS_CHANGED, {
        actorId: user.id,
        fromStatus: request.status,
        toStatus: RequestStatus.IN_PROGRESS,
      });
    }

    const updated = await this.prisma.request.findUnique({
      where: { id: request.id },
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        assignedTo: true,
        lastActivityAt: true,
        createdAt: true,
      },
    });
    if (updated) {
      this.attention.onTelegramClaim(
        updated,
        request.assignedTo,
        user.id,
        assignEv.id,
      );
    }

    await this.answerCallback(token, callback.id, `Принято: ${managerName}`);
    await this.markRequestMessageClaimed(token, callback.chatId, callback.messageId, request.id, managerName);
    await this.sendMessage(
      token,
      callback.chatId,
      `Заявка #${request.id} принята: ${escapeHtml(managerName)}`,
      'HTML',
    );
  }

  private async answerCallback(token: string, callbackId: string, text: string) {
    await this.telegramApi(token, 'answerCallbackQuery', {
      callback_query_id: callbackId,
      ...(text ? { text } : {}),
      show_alert: false,
    });
  }

  private async markRequestMessageClaimed(
    token: string,
    chatId: bigint,
    messageId: number,
    requestId: number,
    managerName: string,
  ) {
    if (!messageId) return;
    await this.telegramApi(token, 'editMessageReplyMarkup', {
      chat_id: chatId.toString(),
      message_id: messageId,
      reply_markup: {
        inline_keyboard: [[
          { text: `Принято ${managerName}`, callback_data: `rq_done|${requestId}` },
        ]],
      },
    });
  }

  private async sendPhoto(
    token: string,
    chatId: bigint,
    photoUrl: string,
    caption: string,
    parseMode?: 'HTML',
    replyMarkup?: Record<string, unknown>,
  ): Promise<boolean> {
    const payload = {
      chat_id: chatId.toString(),
      photo: photoUrl,
      caption,
      ...(parseMode ? { parse_mode: parseMode } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    let lastFailureKind: 'not_ok' | 'http_error' = 'http_error';
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const data = await this.telegramRequest<{ ok: boolean; error_code?: number; description?: string }>(
          token,
          'sendPhoto',
          payload,
        );
        if (data.ok) return true;
        lastFailureKind = 'not_ok';
        this.logger.warn(
          `Telegram sendPhoto failed [attempt ${attempt}/3]: ${data.error_code ?? ''} ${data.description ?? ''}`,
        );
      } catch (e) {
        if (this.isTelegramBadRequest(e)) {
          this.logger.warn(
            `Telegram sendPhoto bad request (no retry): ${e instanceof Error ? e.message : String(e)}`,
          );
          this.metrics.recordTelegramSendFailure('sendPhoto', 'bad_request');
          return false;
        }
        lastFailureKind = 'http_error';
        this.logger.warn(
          `Telegram sendPhoto error [attempt ${attempt}/3]: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      await this.sleep(250 * attempt);
    }
    this.metrics.recordTelegramSendFailure('sendPhoto', lastFailureKind);
    return false;
  }

  private async sendFavorites(token: string, chatId: bigint, telegramUserId: bigint | null) {
    if (!telegramUserId) {
      await this.sendMessage(token, chatId, 'Не удалось определить Telegram-пользователя.', undefined, this.quickMenu());
      return;
    }
    const user = await this.prisma.user.findUnique({
      where: { telegramId: telegramUserId },
      select: { id: true },
    });
    if (!user) {
      await this.sendMessage(
        token,
        chatId,
        'Избранное доступно после привязки Telegram к аккаунту на сайте.',
        undefined,
        this.quickMenu(),
      );
      return;
    }
    const favorites = await this.prisma.favorite.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        block: {
          include: {
            addresses: { orderBy: { sortOrder: 'asc' }, take: 1 },
            images: { orderBy: { sortOrder: 'asc' }, take: 1 },
          },
        },
        listing: {
          include: {
            apartment: { select: { blockAddress: true, blockName: true, finishingPhotoUrl: true, planUrl: true } },
            block: {
              select: {
                name: true,
                slug: true,
                addresses: { select: { address: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
                images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
              },
            },
          },
        },
      },
    });
    if (favorites.length === 0) {
      await this.sendMessage(token, chatId, 'В избранном пока нет объектов.', undefined, this.quickMenu());
      return;
    }
    await this.sendMessage(token, chatId, `Ваше избранное: ${favorites.length} шт.`, undefined, this.quickMenu());
    for (const fav of favorites) {
      if (fav.block) {
        const minPrice = await this.minPriceForBlock(fav.block.id);
        await this.sendBlockCard(token, chatId, fav.block, minPrice);
      } else if (fav.listing) {
        await this.sendListingCard(token, chatId, fav.listing);
      }
    }
  }

  private async sendBlockCard(
    token: string,
    chatId: bigint,
    block: Block & { addresses?: Array<{ address: string }>; images?: Array<{ url: string }> },
    minPrice: number | null,
  ) {
    const title = block.name || `ЖК #${block.id}`;
    const address = block.addresses?.[0]?.address || 'Адрес не указан';
    const link = `${this.publicSiteUrl}/complex/${block.slug}`;
    const lines = [
      `<b>${escapeHtml(title)}</b>`,
      minPrice != null ? `<b>Цена от:</b> ${escapeHtml(this.formatPrice(minPrice))}` : '<b>Цена:</b> по запросу',
      `<b>Адрес:</b> ${escapeHtml(address)}`,
      `<b>Ссылка:</b> ${escapeHtml(link)}`,
    ];
    const caption = lines.join('\n');
    const photo = this.makePublicUrl(block.images?.[0]?.url ?? null);
    if (photo) {
      const sentPhoto = await this.sendPhoto(token, chatId, photo, caption, 'HTML');
      if (sentPhoto) return;
    }
    await this.sendMessage(token, chatId, caption, 'HTML');
  }

  private async sendListingCard(
    token: string,
    chatId: bigint,
    listing: Listing & {
      apartment?: {
        blockAddress: string | null;
        blockName: string | null;
        finishingPhotoUrl: string | null;
        planUrl: string | null;
      } | null;
      block?: {
        name: string;
        slug: string;
        addresses?: Array<{ address: string }>;
        images?: Array<{ url: string }>;
      } | null;
    },
  ) {
    const titleBase = listing.block?.name || listing.apartment?.blockName || `Объект #${listing.id}`;
    const title = `${this.kindLabel(listing.kind)}: ${titleBase}`;
    const address = listing.apartment?.blockAddress || listing.block?.addresses?.[0]?.address || 'Адрес не указан';
    const price = listing.price != null ? this.formatPrice(Number(listing.price)) : 'по запросу';
    const link =
      listing.kind === 'APARTMENT'
        ? `${this.publicSiteUrl}/apartment/${listing.id}`
        : listing.block?.slug
          ? `${this.publicSiteUrl}/complex/${listing.block.slug}`
          : `${this.publicSiteUrl}/catalog`;
    const lines = [
      `<b>${escapeHtml(title)}</b>`,
      `<b>Цена:</b> ${escapeHtml(price)}`,
      `<b>Адрес:</b> ${escapeHtml(address)}`,
      `<b>Ссылка:</b> ${escapeHtml(link)}`,
    ];
    const caption = lines.join('\n');
    const photo =
      this.makePublicUrl(listing.apartment?.finishingPhotoUrl ?? null) ||
      this.makePublicUrl(listing.apartment?.planUrl ?? null) ||
      this.makePublicUrl(listing.block?.images?.[0]?.url ?? null);
    if (photo) {
      const sentPhoto = await this.sendPhoto(token, chatId, photo, caption, 'HTML');
      if (sentPhoto) return;
    }
    await this.sendMessage(token, chatId, caption, 'HTML');
  }

  private async minPriceForBlock(blockId: number): Promise<number | null> {
    const row = await this.prisma.listing.aggregate({
      where: {
        blockId,
        status: 'ACTIVE',
        kind: 'APARTMENT',
        isPublished: true,
        price: { not: null },
      },
      _min: { price: true },
    });
    return row._min.price != null ? Number(row._min.price) : null;
  }

  private kindLabel(kind: Listing['kind']): string {
    const map: Record<Listing['kind'], string> = {
      APARTMENT: 'Квартира',
      HOUSE: 'Дом',
      LAND: 'Участок',
      COMMERCIAL: 'Коммерция',
      PARKING: 'Паркинг',
    };
    return map[kind] ?? kind;
  }

  private formatPrice(v: number): string {
    return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(v)} ₽`;
  }

  private makePublicUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    if (/^https?:\/\//i.test(url)) return url;
    return `${this.publicSiteUrl}${url.startsWith('/') ? '' : '/'}${url}`;
  }

  async resolveRequestObject(row: DbRequest): Promise<{ label: string; url: string | null }> {
    if (row.listingId != null) {
      const listing = await this.prisma.listing.findUnique({
        where: { id: row.listingId },
        include: { block: { select: { name: true, slug: true } } },
      });
      if (listing) {
        const label = listing.block?.name
          ? `${this.kindLabel(listing.kind)} · ${listing.block.name}`
          : `${this.kindLabel(listing.kind)} #${listing.id}`;
        const url =
          listing.kind === 'APARTMENT'
            ? `${this.publicSiteUrl}/apartment/${listing.id}`
            : listing.block?.slug
              ? `${this.publicSiteUrl}/complex/${listing.block.slug}`
              : row.sourceUrl ?? null;
        return { label, url };
      }
    }
    if (row.blockId != null) {
      const block = await this.prisma.block.findUnique({
        where: { id: row.blockId },
        select: { name: true, slug: true },
      });
      if (block) {
        return { label: block.name, url: `${this.publicSiteUrl}/complex/${block.slug}` };
      }
    }
    return { label: 'Не указан', url: row.sourceUrl ?? null };
  }

  private isTelegramBadRequest(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    return /HTTP 400:/i.test(msg);
  }

  /** Webhook secret derived from the bot token: rotates together with the token, no extra env. */
  static webhookSecretFor(botToken: string): string {
    return createHash('sha256').update(`yug-tg-webhook:${botToken}`).digest('hex').slice(0, 64);
  }

  /** Constant-time check of X-Telegram-Bot-Api-Secret-Token. */
  async isValidWebhookSecret(header: string | undefined): Promise<boolean> {
    const token = await this.getCachedBotToken();
    if (!token || !header) return false;
    const expected = Buffer.from(TelegramNotifyService.webhookSecretFor(token));
    const got = Buffer.from(header);
    return expected.length === got.length && timingSafeEqual(expected, got);
  }

  private async ensureWebhookConfigured() {
    if (this.polling) return;
    if (!this.webhookUrl) {
      this.logger.log('TELEGRAM_WEBHOOK_URL not set; webhook auto-registration skipped');
      return;
    }
    const token = await this.getCachedBotToken();
    if (!token) {
      this.logger.warn('telegram_bot_token is empty; webhook auto-registration skipped');
      return;
    }

    // Always (re)register: Telegram does not report whether a secret_token is set,
    // and the secret must be present so forged updates are rejected (audit B6).
    const setResult = await this.telegramApi<{ ok: boolean; description?: string }>(
      token,
      'setWebhook',
      { url: this.webhookUrl, secret_token: TelegramNotifyService.webhookSecretFor(token) },
    );
    if (setResult?.ok) {
      this.logger.log(`Telegram webhook configured: ${this.webhookUrl}`);
    } else {
      this.logger.warn(
        `Telegram setWebhook failed: ${setResult?.description ?? 'unknown error'}`,
      );
    }
  }

  private async ensureBotCommandsConfigured() {
    const token = await this.getCachedBotToken();
    if (!token) return;
    if (!clientBotEnabled()) {
      await this.telegramApi(token, 'setMyCommands', {
        commands: [{ command: 'admin', description: 'Доступ для сотрудников' }],
      });
      await this.telegramApi(token, 'setMyDescription', {
        description: `Служебный бот агентства недвижимости «Южный акцент». Подбор квартир и заявки — на сайте ${this.publicSiteUrl}`,
      });
      await this.telegramApi(token, 'setMyShortDescription', {
        short_description: 'Служебный бот агентства недвижимости «Южный акцент»',
      });
      return;
    }
    await this.telegramApi(token, 'setMyCommands', {
      commands: [
        { command: 'start', description: 'Главное меню' },
        { command: 'pick', description: 'Подобрать квартиру' },
        { command: 'novostroyki', description: 'Новостройки по городам' },
        { command: 'mortgage', description: 'Рассчитать ипотеку' },
        { command: 'zayavka', description: 'Оставить заявку менеджеру' },
        { command: 'contacts', description: 'Контакты агентства' },
      ],
    });
    // Текст до первого /start и в профиле бота
    await this.telegramApi(token, 'setMyDescription', {
      description:
        'Южный акцент — агентство недвижимости. Подберу квартиру в новостройке по городу, комнатам, бюджету и сроку сдачи, ' +
        'покажу ЖК, посчитаю ипотеку и передам заявку менеджеру. Нажмите «Старт».',
    });
    await this.telegramApi(token, 'setMyShortDescription', {
      short_description: 'Новостройки, ипотека и заявки — агентство недвижимости «Южный акцент»',
    });
  }

  private async telegramApi<T>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
  ): Promise<T | null> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await this.telegramRequest<T>(token, method, body);
      } catch (e) {
        this.logger.warn(
          `Telegram ${method} error [attempt ${attempt}/3]: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      await this.sleep(250 * attempt);
    }
    return null;
  }

  private async telegramRequest<T>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
    timeoutMs = 8000,
  ): Promise<T> {
    const viaProxy = await telegramRequestOptions();
    const payload = body ? JSON.stringify(body) : undefined;
    return new Promise<T>((resolve, reject) => {
      const req = https.request(
        {
          ...viaProxy,
          protocol: 'https:',
          hostname: 'api.telegram.org',
          path: `/bot${token}/${method}`,
          method: body ? 'POST' : 'GET',
          headers: body
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload ?? '').toString(),
              }
            : undefined,
          family: 4,
        },
        (res) => {
          let chunks = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            chunks += chunk;
          });
          res.on('end', () => {
            if ((res.statusCode ?? 500) >= 400) {
              reject(new Error(`HTTP ${res.statusCode ?? 500}: ${chunks || 'telegram api error'}`));
              return;
            }
            try {
              resolve(JSON.parse(chunks) as T);
            } catch {
              reject(new Error(`Invalid Telegram JSON: ${chunks}`));
            }
          });
        },
      );
      req.on('error', reject);
      req.setTimeout(timeoutMs, () => req.destroy(new Error('Telegram API timeout')));
      if (payload) req.write(payload);
      req.end();
    });
  }

  requestTypeRu(t: RequestType): string {
    const map: Record<RequestType, string> = {
      CONSULTATION: 'Консультация',
      MORTGAGE: 'Ипотека',
      CALLBACK: 'Обратный звонок',
      SELECTION: 'Подбор',
      CONTACT: 'Контакты',
    };
    return map[t] ?? t;
  }

  /** Нижнее меню — то же, что у клиентского режима бота (тексты кнопок разбирает telegram-bot). */
  private quickMenu(): Record<string, unknown> {
    // Клиентский режим выключен — убираем и старую клавиатуру, оставшуюся в открытых чатах
    if (!clientBotEnabled()) return { remove_keyboard: true };
    return {
      keyboard: [
        [{ text: MENU_LABELS.pick }, { text: MENU_LABELS.blocks }],
        [{ text: MENU_LABELS.mortgage }, { text: MENU_LABELS.lead }],
        [{ text: MENU_LABELS.contacts }],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  private sleep(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  }
}
