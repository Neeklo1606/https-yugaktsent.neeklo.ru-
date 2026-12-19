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
      findFirst: vi.fn(async ({ where }: { where: { newsId: number; target: string; success: boolean } }) =>
        logs.find((l) => l.newsId === where.newsId && l.target === where.target && l.success === where.success) ?? null,
      ),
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
    expect(r.vk.status).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ВКонтакте: пост на стену сообщества от имени сообщества, с хэштегами и ссылкой; ключ — в теле, не в адресе', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const { svc, logs } = make(
      { news_crosspost_vk_enabled: '1', news_crosspost_vk_group_id: 'https://vk.com/club123', news_crosspost_vk_token: 'vk1.a.SECRET-VK' },
      { news: { id: 1, slug: 'start', title: 'Старт продаж', body: '<p>Текст новости</p>', seoDescription: null, rewrittenText: null, imageUrl: null, isPublished: true, telegramChannel: null, tags: ['ипотека'] } },
    );
    svc.fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ response: { post_id: 77 } }), { status: 200 });
    });
    const r = await svc.crosspost(1, { auto: true });
    expect(r.vk.status).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.vk.com/method/wall.post');
    expect(calls[0].url).not.toContain('SECRET');
    const body = new URLSearchParams(calls[0].body);
    expect(body.get('owner_id')).toBe('-123');
    expect(body.get('from_group')).toBe('1');
    expect(body.get('message')).toContain('#ипотека #ЮжныйАкцент');
    expect(body.get('message')).toContain('Подробнее на сайте: https://');
    expect(logs[0]).toMatchObject({ target: 'vk', success: true });
  });

  it('ВКонтакте: неверный ключ — понятная ошибка в журнале, ключ не утекает', async () => {
    const { svc, logs, warn } = make({ news_crosspost_vk_enabled: '1', news_crosspost_vk_group_id: '123', news_crosspost_vk_token: 'vk1.a.SECRET-VK' });
    svc.fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { error_code: 5, error_msg: 'User authorization failed: invalid access_token vk1.a.SECRET-VK' } }), { status: 200 }));
    const r = await svc.crosspost(1, { auto: true });
    expect(r.vk).toMatchObject({ status: 'failed', error: expect.stringMatching(/Ключ доступа/) });
    expect(logs[0].errorMessage).not.toContain('SECRET');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET');
  });

  it('тексты для каналов от нейросети используются, а её сбой не мешает отправке', async () => {
    const { svc, fetchImpl } = make(TG_ON);
    svc.registerTextAdapter(async () => ({ short: 'Короткий анонс от нейросети для канала, без лишних слов.', long: 'Длинный', hashtags: ['#ипотека', '#ЮжныйАкцент'], byAi: true }));
    await svc.crosspost(1, { auto: true });
    const sent = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.text ?? sent.caption).toContain('Короткий анонс от нейросети');
    expect(sent.text ?? sent.caption).toContain('#ипотека #ЮжныйАкцент');

    const second = make(TG_ON);
    second.svc.registerTextAdapter(async () => {
      throw new Error('нейросеть недоступна');
    });
    expect((await second.svc.crosspost(1, { auto: true })).telegram.status).toBe('ok');
  });

  it('проверка ВКонтакте без публикации', async () => {
    const { svc } = make({ news_crosspost_vk_group_id: 'ug_akcent', news_crosspost_vk_token: 'vk1.a.x' });
    svc.fetchImpl = vi.fn(async () => new Response(JSON.stringify({ response: { groups: [{ id: 555, name: 'Южный акцент' }] } }), { status: 200 }));
    expect(await svc.checkVk()).toEqual({ ok: true, bot: 'Сообщество «Южный акцент» (id 555)' });
    expect(await make({}).svc.checkVk()).toMatchObject({ ok: false });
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

  it('журнал прочитан до чужой отправки (гонка двух публикаций) — перепроверка по базе, дубля нет', async () => {
    const { svc, prisma, fetchImpl, logs } = make(TG_ON);
    // первый вызов уже отправил новость, но второй успел прочитать журнал раньше — пустым
    logs.push({ newsId: 1, target: 'telegram', success: true, errorMessage: null, createdAt: new Date() });
    prisma.newsPublishLog.findMany.mockResolvedValueOnce([]);
    expect((await svc.crosspost(1, { auto: true })).telegram.status).toBe('already');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('MAX: включён — отправляет один раз, повтор автоматически не шлёт, токен только в заголовке', async () => {
    const MAX_ON = { news_crosspost_max_enabled: '1', news_crosspost_max_chat_id: '-1001', max_bot_token: 'MAX-SECRET-TOKEN-1' };
    const { svc, fetchImpl } = make(MAX_ON, { fetch: () => new Response('{}', { status: 200 }) });
    expect((await svc.crosspost(1, { auto: true })).max.status).toBe('ok');
    expect((await svc.crosspost(1, { auto: true })).max.status).toBe('already');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).not.toContain('MAX-SECRET-TOKEN-1');
    expect(String(init.body)).not.toContain('MAX-SECRET-TOKEN-1');
    expect((init.headers as Record<string, string>).Authorization).toBe('MAX-SECRET-TOKEN-1');
  });

  it('MAX: ошибка 401 — понятный текст, токена нет ни в результате, ни в журнале, ни в логе', async () => {
    const MAX_ON = { news_crosspost_max_enabled: '1', news_crosspost_max_chat_id: '-1001', max_bot_token: 'MAX-SECRET-TOKEN-1' };
    const { svc, logs, warn } = make(MAX_ON, { fetch: () => new Response('MAX-SECRET-TOKEN-1 invalid', { status: 401 }) });
    const r = await svc.crosspost(1, { auto: true });
    expect(r.max).toMatchObject({ status: 'failed', error: expect.stringMatching(/Неверный токен/) });
    const everything = JSON.stringify(r) + JSON.stringify(logs) + warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(everything).not.toContain('MAX-SECRET-TOKEN-1');
  });

  it('статус и проверка канала без токена: секреты не отдаются, в сеть ничего не уходит', async () => {
    const { svc, fetchImpl } = make({ news_crosspost_tg_enabled: '1', news_crosspost_tg_chat_id: '@ug_akcent' });
    const st = await svc.status();
    expect(st.telegram).toMatchObject({ enabled: false, tokenSet: false });
    expect(await svc.checkTelegram()).toEqual({ ok: false, error: 'Не задан токен бота' });
    expect(fetchImpl).not.toHaveBeenCalled();

    const withToken = make({ ...TG_ON, max_bot_token: 'MAX-SECRET-TOKEN-1' });
    const json = JSON.stringify(await withToken.svc.status());
    expect(json).not.toContain('SECRET-TOKEN');
    expect(json).toContain('rss.xml');
  });

  it('проверка канала: ошибка Telegram не раскрывает токен', async () => {
    const { svc } = make(TG_ON, {
      fetch: () => new Response(JSON.stringify({ ok: false, error_code: 400, description: 'weird 123456:SECRET-TOKEN echo' }), { status: 400 }),
    });
    const r = await svc.checkTelegram();
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('SECRET-TOKEN');
  });

  it('заголовок с HTML и анонс экранируются для parse_mode=HTML', async () => {
    const { svc, fetchImpl } = make(TG_ON, {
      news: {
        id: 1,
        slug: 'x',
        title: 'Цены <b>выросли</b> & <script>alert(1)</script>',
        body: '<p>Текст <a href="javascript:alert(1)">ссылка</a> &lt;i&gt;</p>',
        seoDescription: null,
        rewrittenText: null,
        imageUrl: null,
        isPublished: true,
        telegramChannel: null,
      },
    });
    await svc.crosspost(1, { auto: true });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.text).toContain('&lt;b&gt;выросли&lt;/b&gt; &amp; &lt;script&gt;');
    expect(body.text).not.toMatch(/<script|javascript:/);
    expect(body.text).toContain('&lt;i&gt;');
    // разрешены только наши теги <b> и <a href="https://…">
    const tags = body.text.match(/<\/?[a-z]+[^>]*>/g) ?? [];
    for (const t of tags) expect(t).toMatch(/^<\/?b>$|^<a href="https:\/\/[^"]+">$|^<\/a>$/);
  });

  it('журнал отправок не ломает список новостей, если база журнала недоступна', async () => {
    const { svc, prisma } = make(TG_ON);
    prisma.newsPublishLog.findMany.mockRejectedValueOnce(new Error('db down'));
    const rows = await svc.attachStatus([{ id: 1 }]);
    expect(rows).toEqual([{ id: 1, crosspost: {} }]);
  });
});
