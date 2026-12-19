import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NEWS_AUTOMATION_CONFIG,
  isRunDue,
  normalizeNewsAutomationConfig,
  normalizeSourceUrl,
  parseStoredConfig,
  parseStoredState,
} from './news-automation.config';
import { classifyNews } from './news-topic-filter';
import { articleToHtml, isUsableArticle, missingNumbers, parseArticleResponse } from './news-ai-article';
import { buildVkPostText, fallbackChannelTexts, normalizeHashtag, normalizeHashtags, parseChannelTexts } from './news-channel-posts';
import { extractArticleText, fetchFeedItems } from './news-source-fetch';

const cfg = DEFAULT_NEWS_AUTOMATION_CONFIG;

describe('настройки автоматизации', () => {
  it('по умолчанию выключено и режим «на проверку»', () => {
    expect(cfg.enabled).toBe(false);
    expect(cfg.mode).toBe('moderation');
    expect(cfg.sources.some((s) => s.enabled)).toBe(true);
  });

  it('адреса лент: только публичные http(s), без локальных и внутренних', () => {
    expect(normalizeSourceUrl('https://realty.ria.ru/export/rss2/index.xml')).toBe('https://realty.ria.ru/export/rss2/index.xml');
    expect(normalizeSourceUrl('kubnews.ru/rss/')).toBe('https://kubnews.ru/rss/');
    for (const bad of ['http://localhost/rss', 'http://127.0.0.1/x', 'http://10.0.0.5/x', 'http://192.168.1.1/', 'file:///etc/passwd', 'https://user:pass@site.ru/rss', 'http://169.254.169.254/latest']) {
      expect(normalizeSourceUrl(bad)).toBeNull();
    }
  });

  it('мусор в настройках приводится к допустимым значениям', () => {
    const c = normalizeNewsAutomationConfig({
      mode: 'hack',
      schedule: { intervalHours: 0, fromHour: 30, toHour: -1, maxPerRun: 999 },
      style: { tone: 'evil', instructions: 'x'.repeat(5000) },
      sources: [{ url: 'http://localhost/a' }, { url: 'https://93.ru/rss/', name: '93' }],
    });
    expect(c.mode).toBe('moderation');
    expect(c.schedule.intervalHours).toBeGreaterThanOrEqual(1);
    expect(c.schedule.maxPerRun).toBeLessThanOrEqual(10);
    expect(c.style.tone).toBe('neutral');
    expect(c.style.instructions.length).toBeLessThanOrEqual(2000);
    expect(c.sources.map((s) => s.url)).toEqual(['https://93.ru/rss/']);
  });

  it('битые сохранённые данные не роняют работу', () => {
    expect(parseStoredConfig('{oops').enabled).toBe(false);
    expect(parseStoredState(null)).toEqual({ lastRunAt: null, lastResult: null, rejected: [] });
  });

  it('расписание: только когда включено, в рабочие часы по Москве и по интервалу', () => {
    const on = { ...cfg, enabled: true };
    const noon = new Date('2026-12-18T09:00:00Z'); // 12:00 МСК
    expect(isRunDue(cfg, { lastRunAt: null, lastResult: null, rejected: [] }, noon)).toBe(false);
    expect(isRunDue(on, { lastRunAt: null, lastResult: null, rejected: [] }, noon)).toBe(true);
    expect(isRunDue(on, { lastRunAt: '2026-12-18T08:00:00Z', lastResult: null, rejected: [] }, noon)).toBe(false);
    expect(isRunDue(on, { lastRunAt: '2026-12-18T03:00:00Z', lastResult: null, rejected: [] }, noon)).toBe(true);
    expect(isRunDue(on, { lastRunAt: null, lastResult: null, rejected: [] }, new Date('2026-12-18T21:00:00Z'))).toBe(false); // 00:00 МСК
  });
});

describe('отбор по теме', () => {
  it('новостройки Анапы — подходит', () => {
    const v = classifyNews({ title: 'В Анапе сдали новый жилой комплекс на 600 квартир', body: 'Застройщик ввёл дом в эксплуатацию.' }, cfg);
    expect(v.ok).toBe(true);
    expect(v.region.length).toBeGreaterThan(0);
  });

  it('ключевая ставка ЦБ — подходит без упоминания края', () => {
    expect(classifyNews({ title: 'Банк России сохранил ключевую ставку на уровне 16%', body: '' }, cfg).ok).toBe(true);
  });

  it('недвижимость в Москве без края — не подходит', () => {
    const v = classifyNews({ title: 'Цены на квартиры в Москве выросли', body: 'Столичный рынок новостроек.' }, cfg);
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/Краснодарский край/);
  });

  it('криминал отсекается стоп-словом', () => {
    expect(classifyNews({ title: 'В Краснодаре задержали мошенника, продававшего квартиры', body: '' }, cfg).ok).toBe(false);
  });

  it('ЖКХ не путается с жилыми комплексами', () => {
    expect(classifyNews({ title: 'В Краснодаре выросли тарифы ЖКХ', body: '' }, cfg).ok).toBe(false);
  });
});

describe('статья нейросети', () => {
  const json = JSON.stringify({
    relevant: true,
    title: 'Ставка ЦБ осталась 16%: что будет с ипотекой в Краснодаре',
    lead: 'Банк России сохранил ключевую ставку на уровне 16% годовых.',
    paragraphs: ['Решение совпало с ожиданиями аналитиков. '.repeat(5), 'Банки края пока не меняют ставки по ипотеке. <script>x</script>'.repeat(3)],
    advice: 'Покупателям стоит зафиксировать одобрение.',
    tags: ['#Ипотека', 'ключевая ставка'],
  });

  it('разбирает JSON в обёртке ```json', () => {
    const a = parseArticleResponse('```json\n' + json + '\n```', 'запасной');
    expect(a.title).toMatch(/Ставка ЦБ/);
    expect(a.paragraphs).toHaveLength(2);
    expect(a.tags).toEqual(['ипотека', 'ключевая ставка']);
    expect(isUsableArticle(a)).toBe(true);
  });

  it('HTML безопасен и со ссылкой на первоисточник', () => {
    const a = parseArticleResponse(json, 'x');
    const html = articleToHtml(a, { url: 'https://cbr.ru/press/1', name: 'Банк России' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<h2>Что это значит для покупателя</h2>');
    expect(html).toContain('href="https://cbr.ru/press/1"');
    expect(html).toContain('rel="nofollow noopener noreferrer"');
  });

  it('обычный текст вместо JSON тоже принимается', () => {
    const a = parseArticleResponse('Заголовок новости про ипотеку\n\nПервый абзац.\n\nВторой абзац.', 'запасной');
    expect(a.title).toBe('Заголовок новости про ипотеку');
    expect(a.paragraphs).toEqual(['Первый абзац.', 'Второй абзац.']);
  });

  it('проверка цифр: потерянное число из заголовка источника', () => {
    const a = parseArticleResponse(json, 'x');
    expect(missingNumbers('ЦБ сохранил ставку 16%', a)).toEqual([]);
    expect(missingNumbers('Ипотека подешевела до 12,5%', a)).toEqual(['12,5']);
  });

  it('короткий текст не публикуется', () => {
    expect(isUsableArticle(parseArticleResponse('{"title":"Коротко о главном","paragraphs":["мало"]}', 'x'))).toBe(false);
  });
});

describe('тексты для каналов', () => {
  it('хэштеги: склейка слов, бренд всегда последний, не больше 5', () => {
    expect(normalizeHashtag('новостройки кубани')).toBe('#новостройкиКубани');
    expect(normalizeHashtag('#12')).toBeNull();
    const tags = normalizeHashtags(['#ипотека', '#Краснодар', '#анапа', '#ставка', '#новостройки', '#ещё']);
    expect(tags).toHaveLength(5);
    expect(tags[tags.length - 1]).toBe('#ЮжныйАкцент');
  });

  it('ответ нейросети: ссылки и хэштеги из текста убираются', () => {
    const t = parseChannelTexts(
      JSON.stringify({ short: 'ЦБ сохранил ставку 16%. Подробности https://evil.example #спам — что это значит для покупателей жилья.', long: 'Длинный текст для ВКонтакте о решении ЦБ.', hashtags: ['ипотека'] }),
    );
    expect(t?.short).not.toContain('https://');
    expect(t?.short).not.toContain('#спам');
    expect(t?.hashtags).toEqual(['#ипотека', '#ЮжныйАкцент']);
  });

  it('без нейросети — анонс и теги новости', () => {
    const t = fallbackChannelTexts('Анонс новости', ['ипотека']);
    expect(t.byAi).toBe(false);
    expect(t.hashtags).toEqual(['#ипотека', '#ЮжныйАкцент']);
  });

  it('пост ВКонтакте: заголовок, текст, хэштеги, ссылка на сайт', () => {
    const s = buildVkPostText({ title: 'Заголовок', text: 'Текст', hashtags: ['#ипотека'], url: 'https://www.ugakcent.ru/news/x' });
    expect(s).toBe('Заголовок\n\nТекст\n\n#ипотека\n\nПодробнее на сайте: https://www.ugakcent.ru/news/x');
  });
});

describe('загрузка источников', () => {
  it('лента в windows-1251 читается правильно', async () => {
    const xml = '<?xml version="1.0" encoding="windows-1251"?><rss><channel><item><title>Ипотека в Краснодаре</title><link>https://site.ru/1</link></item></channel></rss>';
    const bytes = Uint8Array.from([...new TextEncoder().encode(xml)].length ? encode1251(xml) : []);
    const fetchImpl = async () => new Response(bytes, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
    const items = await fetchFeedItems('https://site.ru/rss', fetchImpl);
    expect(items[0].title).toBe('Ипотека в Краснодаре');
  });

  it('не лента — понятная ошибка; внутренний адрес не запрашивается', async () => {
    const html = async () => new Response('<html><body>hi</body></html>', { status: 200 });
    await expect(fetchFeedItems('https://site.ru/', html)).rejects.toThrow(/не RSS/);
    let called = false;
    await expect(
      fetchFeedItems('http://127.0.0.1/rss', async () => {
        called = true;
        return new Response('');
      }),
    ).rejects.toThrow(/публичный/);
    expect(called).toBe(false);
  });

  it('переход на другой публичный адрес работает, на внутренний — нет', async () => {
    const calls: string[] = [];
    const hop = (to: string) => async (url: string) => {
      calls.push(url);
      return calls.length === 1
        ? new Response(null, { status: 301, headers: { location: to } })
        : new Response('<rss><channel></channel></rss>', { status: 200 });
    };
    await expect(fetchFeedItems('https://site.ru/rss', hop('/feed.xml'))).resolves.toEqual([]);
    expect(calls).toEqual(['https://site.ru/rss', 'https://site.ru/feed.xml']);
    calls.length = 0;
    await expect(fetchFeedItems('https://site.ru/rss', hop('http://169.254.169.254/latest'))).rejects.toThrow(/недопустимый адрес/);
    expect(calls).toHaveLength(1);
  });

  it('текст статьи со страницы: абзацы из <article>, без меню и скриптов', () => {
    const long = 'Застройщик начал продажи квартир в новом жилом комплексе на окраине Краснодара.';
    const html = `<html><nav><p>${'Меню сайта и ссылки на разделы, которые не нужны в тексте.'}</p></nav><article><p>${long}</p><script>alert(1)</script><p>коротко</p><p>${long} Второй абзац.</p></article><footer><p>© Все права защищены, длинный текст подвала сайта</p></footer></html>`;
    const text = extractArticleText(html);
    expect(text.split('\n\n')).toHaveLength(2);
    expect(text).not.toContain('Меню');
    expect(text).not.toContain('alert');
  });
});

/** Кириллица → windows-1251 (только для теста). */
function encode1251(s: string): number[] {
  return [...s].map((ch) => {
    const c = ch.charCodeAt(0);
    if (c < 128) return c;
    if (c >= 0x410 && c <= 0x44f) return c - 0x350;
    if (c === 0x401) return 0xa8;
    if (c === 0x451) return 0xb8;
    return 63;
  });
}
