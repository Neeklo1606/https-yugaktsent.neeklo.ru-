import { TelegramClientBotService } from './telegram-client-bot.service';
import { describe, expect, it, vi } from 'vitest';
import type { Request as DbRequest } from '@prisma/client';
import { RequestsService } from '../requests/requests.service';
import { TelegramNotifyService } from '../requests/telegram-notify.service';
import { CreateRequestDto } from '../requests/dto/create-request.dto';
import { buildLeadPayload, PD_CONSENT_VERSION } from './bot-dialog';

/**
 * Сквозная проверка: заявка из бота → RequestsService.create (тот же путь, что у формы на сайте)
 * → в базу уходят имя, телефон, согласие и UTM → уведомление сотрудникам в Telegram содержит имя и телефон
 * (если оператор включил telegram_notify_include_pd) и помечено как заявка из бота.
 */
describe('заявка из бота: сохранение и уведомление', () => {
  it('имя и телефон сохраняются и доходят до уведомления', async () => {
    let saved: Record<string, unknown> | null = null;
    const prisma = {
      request: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          saved = { id: 900, ...data, createdAt: new Date() };
          return saved;
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const dispatched: DbRequest[] = [];
    const notifier = { dispatch: vi.fn((row: DbRequest) => dispatched.push(row)) };
    const requests = new RequestsService(
      prisma as never,
      notifier as never,
      { append: vi.fn().mockResolvedValue({ id: 1 }) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { generateBuyerToken: () => 'tok', bootstrapForRequest: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const payload = buildLeadPayload(
      { type: 'CONSULTATION', listingId: 42, name: 'Анна', phone: '+79181234567', comment: 'после 18' },
      { siteUrl: 'https://www.ugakcent.ru', telegramUsername: 'anna_tg' },
    )!;
    const res = await requests.create(Object.assign(new CreateRequestDto(), payload));
    expect(res.id).toBe(900);
    expect(saved).toMatchObject({
      name: 'Анна',
      phone: '+79181234567',
      type: 'CONSULTATION',
      listingId: 42,
      consentVersion: PD_CONSENT_VERSION,
      utm: { utm_source: 'telegram_bot', utm_medium: 'messenger', utm_campaign: 'bot_lead' },
    });
    expect((saved as unknown as { consentAt: Date }).consentAt).toBeInstanceOf(Date);
    expect(dispatched).toHaveLength(1);

    // Уведомление сотрудникам
    const notifyPrisma = {
      telegramNotifyRecipient: { findMany: vi.fn().mockResolvedValue([{ id: 1, telegramChatId: 555n }]) },
      siteSetting: { findUnique: vi.fn().mockResolvedValue({ value: '1' }) },
      listing: {
        findUnique: vi.fn().mockResolvedValue({ id: 42, kind: 'APARTMENT', block: { name: 'Море', slug: 'more' } }),
      },
    };
    const content = { getTelegramBotToken: vi.fn().mockResolvedValue('TOKEN') };
    const notify = new TelegramNotifyService(
      content as never,
      notifyPrisma as never,
      {} as never,
      { recordTelegramSendFailure: vi.fn() } as never,
      {} as never,
      {} as never,
    );
    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    vi.spyOn(notify as unknown as { telegramRequest: () => unknown }, 'telegramRequest').mockImplementation(
      (async (_t: string, method: string, body: Record<string, unknown>) => {
        sent.push({ method, body });
        return { ok: true };
      }) as never,
    );
    expect(await notify.notifyNewRequest(dispatched[0])).toBe(true);
    const text = String(sent[0].body.text);
    expect(text).toContain('Новая заявка из Telegram-бота «Южный акцент»');
    expect(text).toContain('Анна');
    expect(text).toContain('+79181234567');
    expect(text).toContain('Квартира · Море');
    expect(sent[0].body.chat_id).toBe('555');
  });
});

describe('TelegramNotifyService: служебный режим и клиентский бот', () => {
  function makeNotify() {
    const prisma = {
      telegramNotifyRecipient: { findUnique: vi.fn().mockResolvedValue(null) },
      telegramNotifyAccessRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 3 }),
      },
      user: { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null) },
    };
    const notify = new TelegramNotifyService(
      { getTelegramBotToken: vi.fn().mockResolvedValue('TOKEN') } as never,
      prisma as never,
      {} as never,
      { recordTelegramSendFailure: vi.fn() } as never,
      {} as never,
      {} as never,
    );
    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    vi.spyOn(notify as unknown as { telegramRequest: () => unknown }, 'telegramRequest').mockImplementation(
      (async (_t: string, method: string, body: Record<string, unknown>) => {
        sent.push({ method, body });
        return { ok: true };
      }) as never,
    );
    const client = { handleUpdate: vi.fn().mockResolvedValue(true) };
    notify.setClientHandler(client);
    return { notify, prisma, client, sent };
  }
  const msg = (text: string) => ({ message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, text } });

  it('/admin остаётся у сотрудников: заявка на доступ, клиентский бот не вызывается', async () => {
    const { notify, prisma, client, sent } = makeNotify();
    await notify.handleWebhookUpdate(msg('/admin'));
    expect(prisma.telegramNotifyAccessRequest.create).toHaveBeenCalledOnce();
    expect(String(sent[0].body.text)).toContain('Заявка на доступ отправлена (#3)');
    expect(client.handleUpdate).not.toHaveBeenCalled();
  });

  it('кнопка «Принять заявку» — служебная', async () => {
    const { notify, prisma, client } = makeNotify();
    await notify.handleWebhookUpdate({
      callback_query: { id: 'c1', data: 'rq|15', from: { id: 7 }, message: { message_id: 1, chat: { id: 7 } } },
    });
    expect(prisma.user.findFirst).toHaveBeenCalledOnce();
    expect(client.handleUpdate).not.toHaveBeenCalled();
  });

  it('/start, текст, контакт и кнопки клиента уходят в клиентский бот', async () => {
    const { notify, client } = makeNotify();
    await notify.handleWebhookUpdate(msg('/start'));
    await notify.handleWebhookUpdate(msg('🔎 Подобрать квартиру'));
    await notify.handleWebhookUpdate({ message: { chat: { id: 7, type: 'private' }, contact: { phone_number: '79180000000' } } });
    await notify.handleWebhookUpdate({
      callback_query: { id: 'c2', data: 'pk', from: { id: 7 }, message: { message_id: 1, chat: { id: 7 } } },
    });
    expect(client.handleUpdate).toHaveBeenCalledTimes(4);
  });

  it('клиентский режим выключен: посторонний получает ссылку на сайт, контакт не обрабатывается, /admin работает', async () => {
    const { notify, prisma, sent } = makeNotify();
    (notify as unknown as { clientHandler: null }).clientHandler = null;
    await notify.handleWebhookUpdate(msg('/start'));
    await notify.handleWebhookUpdate({ message: { chat: { id: 7, type: 'private' }, contact: { phone_number: '79180000000' } } });
    expect(sent).toHaveLength(2);
    for (const s of sent) {
      expect(String(s.body.text)).toContain('для сотрудников');
      expect(JSON.stringify(s.body)).not.toContain('request_contact');
      expect(s.body.reply_markup).toEqual({ remove_keyboard: true });
    }
    await notify.handleWebhookUpdate({ message: { chat: { id: -5, type: 'group' }, from: { id: 7 }, text: 'привет' } });
    expect(sent).toHaveLength(2);
    await notify.handleWebhookUpdate(msg('/admin'));
    expect(prisma.telegramNotifyAccessRequest.create).toHaveBeenCalledOnce();
  });

  it('TELEGRAM_CLIENT_BOT: без настройки клиентский режим не регистрируется, с 1 — регистрируется', () => {
    const before = process.env.TELEGRAM_CLIENT_BOT;
    const start = () => {
      const setClientHandler = vi.fn();
      new TelegramClientBotService({ setClientHandler } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never).onModuleInit();
      return setClientHandler;
    };
    try {
      delete process.env.TELEGRAM_CLIENT_BOT;
      expect(start()).not.toHaveBeenCalled();
      process.env.TELEGRAM_CLIENT_BOT = '1';
      expect(start()).toHaveBeenCalledOnce();
    } finally {
      if (before === undefined) delete process.env.TELEGRAM_CLIENT_BOT;
      else process.env.TELEGRAM_CLIENT_BOT = before;
    }
  });

  it('botApi: ошибка 400 не повторяется и возвращает описание', async () => {
    const { notify } = makeNotify();
    const spy = vi
      .spyOn(notify as unknown as { telegramRequest: () => unknown }, 'telegramRequest')
      .mockRejectedValue(new Error('HTTP 400: {"ok":false,"description":"Bad Request: message is not modified"}'));
    const r = await notify.botApi('editMessageText', { chat_id: '7' });
    expect(r).toEqual({ ok: false, description: 'Bad Request: message is not modified' });
    expect(spy).toHaveBeenCalledOnce();
  });
});
