import { describe, expect, it, vi } from 'vitest';
import { NewsCrosspostService } from './news-crosspost.service';

type Log = { newsId: number; target: string; success: boolean; errorMessage: string | null; createdAt: Date };

function make(settings: Record<string, string>, opts: { news?: Record<string, unknown> | null; fetch?: () => Response } = {}) {
  const logs: Log[] = [];
  const news =
    opts.news === undefined
      ? { id: 1, slug: 'start', title: 'Старт продаж', body: '<p>Текст</p>', seoDescription: null, rewrittenText: null, imageUrl: '/uploads/c.jpg', isPublished: true, telegramChannel: null }
      : opts.news;
  const prisma = {
    siteSetting: { findMany: vi.fn(async () => Object.entries(settings).map(([key, value]) => ({ key, value }))) },
    news: { findFirst: vi.fn(async () => news) },
    mediaFile: { findFirst: vi.fn(async () => null) },
    newsPublishLog: {
      findMany: vi.fn(async ({ where }: { where: { newsId: number } }) => logs.filter((l) => l.newsId === where.newsId)),
      create: vi.fn(async ({ data }: { data: Omit<Log, 'createdAt'> }) => {
        logs.push({ ...data, createdAt: new Date() });
        return data;
      }),
    },
  };
  const svc = new NewsCrosspostService(prisma as never);
  const fetchImpl = vi.fn(async () => (opts.fetch ? opts.fetch() : new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 })));
  svc.fetchImpl = fetchImpl;
  const warn = vi.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
  return { svc, prisma, fetchImpl, logs, warn };
}

const TG_ON = { news_crosspost_tg_enabled: '1', news_crosspost_tg_chat_id: '@ug_akcent', telegram_bot_token: '123456:SECRET-TOKEN' };

describe('NewsCrosspostService', () => {
  it('без настроек ничего не отправляет', async () => {
    const { svc, fetchImpl } = make({});
    const r = await svc.crosspost(1, { auto: true });
    expect(r.telegram.status).toBe('skipped');
    expect(r.max.status).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('автоматически в тот же канал второй раз не шлёт, кнопка «ещё раз» (force) — шлёт', async () => {
    const { svc, fetchImpl, logs } = make(TG_ON);
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('ok');
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('already');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await svc.crosspost(1, { force: true })).telegram.status).toBe('ok');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(logs.filter((l) => l.target === 'telegram' && l.success)).toHaveLength(2);
  });

  it('ошибка Telegram не бросает исключение, пишется в журнал по-русски, токен не попадает в лог', async () => {
    const { svc, logs, warn } = make(TG_ON, {
      fetch: () => new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: need administrator rights in the channel chat' }), { status: 400 }),
    });
    const r = await svc.crosspost(1, { auto: true });
    expect(r.telegram).toMatchObject({ status: 'failed', error: expect.stringMatching(/не админ канала/) });
    expect(logs[0]).toMatchObject({ target: 'telegram', success: false });
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).not.toContain('SECRET-TOKEN');
    // после ошибки автоматическая повторная попытка разрешена
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('failed');
  });

  it('сеть упала — публикация не ломается (dispatchAuto без исключений)', async () => {
    const { svc, logs } = make(TG_ON, {
      fetch: () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(() => svc.dispatchAuto(1)).not.toThrow();
    // пока идёт первая отправка, параллельная не дублирует её
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('already');
    await vi.waitFor(() => expect(logs).toHaveLength(1));
    expect(logs[0]).toMatchObject({ success: false, errorMessage: expect.stringMatching(/Нет связи/) });
  });

  it('черновик: автоматически — пропуск, вручную — понятная ошибка', async () => {
    const { svc, fetchImpl } = make(TG_ON, { news: { id: 1, slug: 's', title: 't', isPublished: false, telegramChannel: null } });
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('skipped');
    await expect(svc.crosspost(1, {})).rejects.toThrow(/опубликуйте/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('новость импортирована из этого же канала — обратно автоматически не отправляем', async () => {
    const { svc, fetchImpl } = make(TG_ON, {
      news: { id: 1, slug: 's', title: 't', body: 'x', isPublished: true, imageUrl: null, telegramChannel: { channelRef: 'https://t.me/ug_akcent' } },
    });
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('подпись уходит с обложкой абсолютным https-адресом и ссылкой на сайт', async () => {
    const { svc, fetchImpl } = make(TG_ON);
    await svc.crosspost(1, { auto: true });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.photo).toMatch(/^https:\/\/.+\/uploads\/c\.jpg$/);
    expect(body.caption).toMatch(/<a href="https:\/\/.+\/news\/start">Читать на сайте<\/a>$/);
    expect(body.parse_mode).toBe('HTML');
  });
});
