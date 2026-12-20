import { describe, expect, it, vi } from 'vitest';
import type { Request as DbRequest } from '@prisma/client';
import { LeadNotifierService } from './lead-notifier.service';
import { RequestsService } from './requests.service';

const row = {
  id: 7,
  name: 'Анна',
  phone: '+79180000000',
  email: null,
  comment: null,
  type: 'CALLBACK',
  blockId: null,
  listingId: null,
  sourceUrl: 'https://site/x',
  createdAt: new Date(),
} as unknown as DbRequest;

function makeNotifier(settings: Record<string, string>, opts: { telegramConfigured?: boolean; webhookFails?: boolean } = {}) {
  const prisma = {
    siteSetting: { findMany: vi.fn().mockResolvedValue(Object.entries(settings).map(([key, value]) => ({ key, value }))) },
    request: { update: vi.fn().mockResolvedValue({}) },
    leadDelivery: {
      create: vi.fn().mockResolvedValue({ id: 1 }),
      update: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const webhook = {
    deliver: vi.fn(() => (opts.webhookFails ? Promise.reject(new Error('HTTP 500')) : Promise.resolve())),
  };
  const telegram = {
    isConfigured: vi.fn().mockResolvedValue(Boolean(opts.telegramConfigured)),
    notifyNewRequest: vi.fn().mockResolvedValue(true),
    resolveRequestObject: vi.fn().mockResolvedValue({ label: 'ЖК', url: null }),
    requestTypeRu: vi.fn().mockReturnValue('Обратный звонок'),
  };
  const svc = new LeadNotifierService(prisma as never, webhook as never, telegram as never);
  const fetchImpl = vi.fn(async (url: string | URL) =>
    String(url).includes('topnlab')
      ? new Response(JSON.stringify({ status: 'ok', insertedId: 1 }), { status: 200 })
      : new Response(JSON.stringify({ message: {} }), { status: 200 }),
  );
  svc.fetchImpl = fetchImpl;
  return { svc, prisma, webhook, telegram, fetchImpl };
}

describe('LeadNotifierService', () => {
  it('без ключей ни один канал не вызывается', async () => {
    const { svc, webhook, telegram, fetchImpl } = makeNotifier({});
    const res = await svc.notifyAll(row);
    expect(res).toEqual({ webhook: 'skipped', telegram: 'skipped', max: 'skipped', topnlab: 'skipped', bitrix24: 'skipped', amocrm: 'skipped' });
    expect(webhook.deliver).not.toHaveBeenCalled();
    expect(telegram.notifyNewRequest).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('вебхук упал — Telegram, MAX и TopnLab всё равно отправлены', async () => {
    const { svc, prisma, telegram, fetchImpl } = makeNotifier(
      {
        lead_webhook_url: 'https://crm.example.com/hook',
        max_bot_token: 'MAXTOKEN',
        max_notify_chat_id: '111',
        topnlab_appkey: 'APPKEY',
        topnlab_api_url: 'https://agencies-p.topnlab.ru/call/main/importClient/',
        topnlab_action: '1',
      },
      { telegramConfigured: true, webhookFails: true },
    );
    const res = await svc.notifyAll(row);
    expect(res).toEqual({ webhook: 'failed', telegram: 'ok', max: 'ok', topnlab: 'ok', bitrix24: 'skipped', amocrm: 'skipped' });
    expect(telegram.notifyNewRequest).toHaveBeenCalledOnce();
    expect(prisma.request.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { telegramSent: true } });

    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls).toContain('https://platform-api.max.ru/messages?chat_id=111&disable_link_preview=true');
    expect(urls).toContain('https://agencies-p.topnlab.ru/call/main/importClient/');
    const maxCall = fetchImpl.mock.calls.find((c) => String(c[0]).includes('max.ru'))!;
    const maxInit = (maxCall as unknown[])[1] as RequestInit;
    expect((maxInit.headers as Record<string, string>).Authorization).toBe('MAXTOKEN');
    // По умолчанию в MAX не уходят имя и телефон
    expect(String(maxInit.body)).not.toMatch(/Анна|79180000000/);
    const tlCall = fetchImpl.mock.calls.find((c) => String(c[0]).includes('topnlab'))!;
    expect(JSON.parse(String(((tlCall as unknown[])[1] as RequestInit).body))).toMatchObject({
      appkey: 'APPKEY',
      fullname: 'Анна',
      phone: '79180000000',
      action: 1,
    });
  });

  it('TopnLab с http-адресом или внутренним хостом не вызывается (SSRF)', async () => {
    const { svc, fetchImpl } = makeNotifier({ topnlab_appkey: 'K', topnlab_api_url: 'http://127.0.0.1/x' });
    const res = await svc.notifyAll(row);
    expect(res.topnlab).toBe('failed');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('dispatch не бросает, даже если настройки не читаются', async () => {
    const { svc, prisma } = makeNotifier({});
    prisma.siteSetting.findMany.mockRejectedValue(new Error('db down'));
    expect(() => svc.dispatch(row)).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});

describe('RequestsService.create + каналы', () => {
  it('заявка сохраняется и ответ уходит, даже если рассылка по каналам падает', async () => {
    const prisma = {
      request: { create: vi.fn().mockResolvedValue({ ...row }), findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
    };
    const notifier = {
      dispatch: vi.fn(() => {
        throw new Error('boom');
      }),
    };
    const events = { append: vi.fn().mockResolvedValue(undefined) };
    const communication = { generateBuyerToken: () => 'tok', bootstrapForRequest: vi.fn().mockResolvedValue(undefined) };
    const svc = new RequestsService(
      prisma as never,
      notifier as never,
      events as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      communication as never,
    );
    const res = await svc.create({ name: 'Анна', phone: '', consent: true, consentVersion: 'v1' } as never);
    expect(prisma.request.create).toHaveBeenCalledOnce();
    expect(notifier.dispatch).toHaveBeenCalledOnce();
    expect(res).toMatchObject({ id: 7, buyerToken: 'tok' });
  });
});
