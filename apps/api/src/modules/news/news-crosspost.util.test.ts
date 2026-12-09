import { describe, expect, it, vi } from 'vitest';
import { HttpChannelError } from '../requests/lead-channels';
import {
  TELEGRAM_CAPTION_LIMIT,
  TelegramApiError,
  absoluteImageUrl,
  buildNewsPostHtml,
  buildNewsRss,
  crosspostStatus,
  escapeHtml,
  maxCrosspostEnabled,
  maxErrorRu,
  newsHtmlToPlain,
  newsPublicUrl,
  normalizeTelegramChatId,
  plainToSafeHtml,
  scrubSecret,
  sendMaxNewsPost,
  sendTelegramNewsPost,
  shouldSend,
  summarizeCrosspostLogs,
  telegramCrosspostEnabled,
  telegramErrorRu,
  truncateText,
  visibleLength,
} from './news-crosspost.util';

const tgOk = (result: unknown = { message_id: 5 }) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const tgErr = (code: number, description: string) => new Response(JSON.stringify({ ok: false, error_code: code, description }), { status: code });

describe('подпись поста', () => {
  it('заголовок жирным, анонс, ссылка «Читать на сайте»; HTML экранируется', () => {
    const html = buildNewsPostHtml({ title: 'Старт <продаж> & скидки', summary: 'ЖК "Морской" — от 5 млн', url: 'https://ugakcent.ru/news/start' });
    expect(html).toBe(
      '<b>Старт &lt;продаж&gt; &amp; скидки</b>\n\nЖК &quot;Морской&quot; — от 5 млн\n\n<a href="https://ugakcent.ru/news/start">Читать на сайте</a>',
    );
  });

  it('длинный анонс обрезается так, что видимый текст ≤ 1024', () => {
    const html = buildNewsPostHtml({ title: 'Заголовок', summary: 'слово & '.repeat(400), url: 'https://ugakcent.ru/news/x' });
    expect(visibleLength(html)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(html).toContain('…');
    expect(html.endsWith('Читать на сайте</a>')).toBe(true);
    expect(html).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
  });

  it('ссылка не https — без ссылки', () => {
    expect(buildNewsPostHtml({ title: 'T', summary: 'S', url: 'http://x.ru/news/a' })).not.toContain('<a ');
    expect(buildNewsPostHtml({ title: 'T', summary: 'S', url: 'javascript:alert(1)' })).not.toContain('<a ');
  });

  it('обрезка по слову и не режет эмодзи', () => {
    expect(truncateText('один два три четыре', 12)).toBe('один два…');
    const t = truncateText('😀'.repeat(10), 6);
    expect(t.length).toBeLessThanOrEqual(6);
    expect(/[\uD800-\uDBFF]…$/.test(t)).toBe(false);
  });

  it('HTML новости → текст', () => {
    expect(newsHtmlToPlain('<p>Первый &laquo;абзац&raquo;</p>\n<p>Второй<br>строка &#8212; ok</p><script>x</script>')).toBe('Первый «абзац»\n\nВторой\nстрока — ok');
  });

  it('адреса: ссылка на новость и обложка — абсолютные https', () => {
    expect(newsPublicUrl('https://ugakcent.ru/', 'start')).toBe('https://ugakcent.ru/news/start');
    expect(newsPublicUrl('http://localhost', 'start')).toBeNull();
    expect(absoluteImageUrl('https://ugakcent.ru', '/uploads/a b.jpg')).toBe('https://ugakcent.ru/uploads/a%20b.jpg');
    expect(absoluteImageUrl('https://ugakcent.ru', 'http://cdn/x.jpg')).toBeNull();
    expect(absoluteImageUrl('https://ugakcent.ru', 'data:image/png;base64,xx')).toBeNull();
  });

  it('escapeHtml', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});

describe('настройки', () => {
  it('канал Telegram: @имя, ссылка t.me, числовой id; приглашения — нет', () => {
    expect(normalizeTelegramChatId('@ug_akcent')).toBe('@ug_akcent');
    expect(normalizeTelegramChatId('https://t.me/ug_akcent/')).toBe('@ug_akcent');
    expect(normalizeTelegramChatId('ug_akcent')).toBe('@ug_akcent');
    expect(normalizeTelegramChatId('-1001234567890')).toBe('-1001234567890');
    expect(normalizeTelegramChatId('https://t.me/+AbCdEf')).toBeNull();
    expect(normalizeTelegramChatId('')).toBeNull();
  });

  it('всё выключено по умолчанию и без токена/канала', () => {
    expect(telegramCrosspostEnabled({})).toBe(false);
    expect(telegramCrosspostEnabled({ news_crosspost_tg_enabled: '1', news_crosspost_tg_chat_id: '@ug_akcent' })).toBe(false);
    expect(telegramCrosspostEnabled({ news_crosspost_tg_enabled: '0', telegram_bot_token: '1:a', news_crosspost_tg_chat_id: '@ug_akcent' })).toBe(false);
    expect(telegramCrosspostEnabled({ news_crosspost_tg_enabled: '1', telegram_bot_token: '1:a', news_crosspost_tg_chat_id: '@ug_akcent' })).toBe(true);
    expect(maxCrosspostEnabled({ news_crosspost_max_enabled: '1', max_bot_token: 't', news_crosspost_max_chat_id: 'abc' })).toBe(false);
    expect(maxCrosspostEnabled({ news_crosspost_max_enabled: '1', max_bot_token: 't', news_crosspost_max_chat_id: '-7012345' })).toBe(true);
  });

  it('статус не содержит значений секретов', () => {
    const st = crosspostStatus({ news_crosspost_tg_bot_token: 'SECRET123:abc', news_crosspost_tg_enabled: '1', news_crosspost_tg_chat_id: '@ug_akcent', max_bot_token: 'MAXSECRET' });
    expect(JSON.stringify(st)).not.toMatch(/SECRET/);
    expect(st.telegram).toMatchObject({ enabled: true, tokenSet: true, ownToken: true });
    expect(st.max.enabled).toBe(false);
  });
});

describe('ошибки Telegram и MAX → понятный текст', () => {
  it.each([
    [401, 'Unauthorized', /Неверный токен/],
    [400, 'Bad Request: chat not found', /Канал не найден/],
    [403, 'Forbidden: bot is not a member of the channel chat', /Бот не добавлен в канал/],
    [400, 'Bad Request: need administrator rights in the channel chat', /не админ канала/],
    [400, 'Bad Request: not enough rights to send text messages to the chat', /не админ канала/],
    [429, 'Too Many Requests: retry after 5', /подождать/],
    [502, 'Bad Gateway', /временно недоступен/],
  ])('%i %s', (code, description, re) => {
    expect(telegramErrorRu(new TelegramApiError(code, description))).toMatch(re);
  });

  it('таймаут и сеть', () => {
    const t = new Error('x');
    t.name = 'TimeoutError';
    expect(telegramErrorRu(t)).toMatch(/не ответил/);
    expect(telegramErrorRu(new TypeError('fetch failed'))).toMatch(/Нет связи/);
  });

  it('MAX по коду ответа', () => {
    expect(maxErrorRu(new HttpChannelError('HTTP 401', 401))).toMatch(/Неверный токен/);
    expect(maxErrorRu(new HttpChannelError('HTTP 403', 403))).toMatch(/не админ канала/);
    expect(maxErrorRu(new HttpChannelError('HTTP 404', 404))).toMatch(/не найден/);
  });

  it('токен вычищается из текста', () => {
    expect(scrubSecret('url /bot123456:ABCDEF/sendPhoto', '123456:ABCDEF')).toBe('url /bot***/sendPhoto');
  });
});

describe('отправка (fetch замокан)', () => {
  it('Telegram: с обложкой — sendPhoto с caption и parse_mode HTML', async () => {
    const fetchImpl = vi.fn(async () => tgOk());
    const r = await sendTelegramNewsPost('TOKEN', '@ug_akcent', { html: '<b>T</b>', photoUrl: 'https://ugakcent.ru/a.jpg' }, fetchImpl);
    expect(r).toEqual({ messageId: 5, withPhoto: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/botTOKEN/sendPhoto');
    expect(JSON.parse(String(init.body))).toEqual({ chat_id: '@ug_akcent', photo: 'https://ugakcent.ru/a.jpg', caption: '<b>T</b>', parse_mode: 'HTML' });
  });

  it('Telegram: без обложки — sendMessage', async () => {
    const fetchImpl = vi.fn(async () => tgOk());
    await sendTelegramNewsPost('TOKEN', '@c', { html: 'x', photoUrl: null }, fetchImpl);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(/sendMessage$/);
  });

  it('Telegram: фото не скачалось — отправляем текстом', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(tgErr(400, 'Bad Request: failed to get HTTP URL content'))
      .mockResolvedValueOnce(tgOk());
    const r = await sendTelegramNewsPost('TOKEN', '@c', { html: 'x', photoUrl: 'https://ugakcent.ru/a.jpg' }, fetchImpl);
    expect(r.withPhoto).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('Telegram: бот не админ — ошибка, без повторной отправки текстом', async () => {
    const fetchImpl = vi.fn(async () => tgErr(403, 'Forbidden: bot is not a member of the channel chat'));
    await expect(sendTelegramNewsPost('TOKEN', '@c', { html: 'x', photoUrl: 'https://ugakcent.ru/a.jpg' }, fetchImpl)).rejects.toBeInstanceOf(TelegramApiError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('MAX: токен в заголовке Authorization, chat_id в адресе, картинка вложением', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"message":{}}', { status: 200 }));
    await sendMaxNewsPost('MAXTOKEN', '-70123', { html: '<b>T</b>', photoUrl: 'https://ugakcent.ru/a.jpg' }, fetchImpl, 'https://platform-api.max.ru');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://platform-api.max.ru/messages?chat_id=-70123');
    expect((init.headers as Record<string, string>).Authorization).toBe('MAXTOKEN');
    expect(JSON.parse(String(init.body))).toMatchObject({ format: 'html', attachments: [{ type: 'image', payload: { url: 'https://ugakcent.ru/a.jpg' } }] });
  });
});

describe('идемпотентность и журнал', () => {
  const at = (s: string) => new Date(s);
  const logs = [
    { target: 'telegram', success: false, errorMessage: 'Неверный токен', createdAt: at('2026-12-09T10:00:00Z') },
    { target: 'telegram', success: true, errorMessage: null, createdAt: at('2026-12-09T10:05:00Z') },
    { target: 'max', success: false, errorMessage: 'Канал не найден', createdAt: at('2026-12-09T10:06:00Z') },
    { target: 'website', success: true, errorMessage: null, createdAt: at('2026-12-09T09:00:00Z') },
  ];

  it('после успешной отправки автоматически второй раз не шлём; после ошибки — можно; force — всегда', () => {
    expect(shouldSend(logs, 'telegram', false)).toBe(false);
    expect(shouldSend(logs, 'max', false)).toBe(true);
    expect(shouldSend(logs, 'telegram', true)).toBe(true);
    expect(shouldSend([], 'telegram', false)).toBe(true);
  });

  it('сводка: последняя попытка и первая успешная', () => {
    const s = summarizeCrosspostLogs(logs);
    expect(s.telegram).toEqual({ ok: true, at: '2026-12-09T10:05:00.000Z', error: null, sentAt: '2026-12-09T10:05:00.000Z' });
    expect(s.max).toMatchObject({ ok: false, error: 'Канал не найден', sentAt: null });
  });
});

describe('RSS', () => {
  const xml = buildNewsRss({
    siteUrl: 'https://ugakcent.ru',
    selfUrl: 'https://ugakcent.ru/api/v1/news/rss.xml',
    title: 'Новости',
    description: 'Описание',
    now: new Date('2026-12-09T12:00:00Z'),
    items: [
      {
        title: 'Старт & <продаж>',
        slug: 'start',
        publishedAt: new Date('2026-12-08T09:00:00Z'),
        createdAt: new Date('2026-12-08T08:00:00Z'),
        seoDescription: null,
        body: '<p>Текст ]]> <script>alert(1)</script><img src=x onerror=alert(1)> http://bad.ru https://good.ru/a</p>',
        imageUrl: '/uploads/cover.webp',
      },
      { title: 'Без фото', slug: 'b', publishedAt: null, createdAt: new Date('2026-12-07T08:00:00Z'), body: 'просто текст' },
    ],
  });

  it('RSS 2.0 с нужными полями', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('<title>Старт &amp; &lt;продаж&gt;</title>');
    expect(xml).toContain('<link>https://ugakcent.ru/news/start</link>');
    expect(xml).toContain('<guid isPermaLink="true">https://ugakcent.ru/news/start</guid>');
    expect(xml).toContain('<pubDate>Tue, 08 Dec 2026 09:00:00 GMT</pubDate>');
    expect(xml).toContain('<enclosure url="https://ugakcent.ru/uploads/cover.webp" type="image/webp" length="0"/>');
    expect(xml).toContain('<atom:link href="https://ugakcent.ru/api/v1/news/rss.xml" rel="self"');
    expect((xml.match(/<item>/g) ?? []).length).toBe(2);
  });

  it('content:encoded — безопасный HTML: без скриптов и обработчиков, ссылки только https, CDATA не ломается', () => {
    const content = xml.match(/<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/)?.[1] ?? '';
    expect(xml).not.toContain('<script');
    expect(xml).not.toMatch(/<img src=x/);
    expect(xml).toContain('<a href="https://good.ru/a">');
    expect(xml).not.toContain('<a href="http://bad.ru');
    expect(content).toContain('Текст ]]&gt;');
    expect(content).toContain('<figure><img src="https://ugakcent.ru/uploads/cover.webp"');
  });

  it('plainToSafeHtml экранирует всё', () => {
    expect(plainToSafeHtml('<b>x</b>\n\nhttps://a.ru/x?y=1&z=2')).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>\n<p><a href="https://a.ru/x?y=1&amp;z=2">https://a.ru/x?y=1&amp;z=2</a></p>');
  });
});
