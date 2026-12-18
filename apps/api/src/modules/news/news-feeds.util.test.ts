import { describe, expect, it } from 'vitest';
import { buildNewsSitemap, buildZenRss, sanitizeFeedHtml } from './news-feeds.util';
import { rewriteToHtml } from './news-rewrite-html';
import { parseFeedXml } from './news-rss.parser';

const long = 'Банк России сохранил ключевую ставку. '.repeat(12);
const item = {
  title: 'Ставка ЦБ & ипотека',
  slug: 'stavka-cb',
  publishedAt: new Date('2026-12-18T09:00:00Z'),
  createdAt: new Date('2026-12-18T08:00:00Z'),
  body: `<p>${long}</p><script>alert(1)</script><p onclick="x()">Второй <a href="javascript:alert(1)">абзац</a> <a href="/news">ссылка</a></p>`,
  imageUrl: '/uploads/a.webp',
  tags: ['ипотека'],
};

describe('RSS для Дзена', () => {
  const xml = buildZenRss({ siteUrl: 'https://www.ugakcent.ru', selfUrl: 'https://www.ugakcent.ru/api/v1/news/zen.rss', title: 'Южный акцент', description: 'd', items: [item, { ...item, slug: 'short', body: '<p>мало</p>' }] });

  it('полный текст, обложка, рубрика, ссылка на новость', () => {
    expect(xml).toContain('xmlns:content="http://purl.org/rss/1.0/modules/content/"');
    expect(xml).toContain('<link>https://www.ugakcent.ru/news/stavka-cb</link>');
    expect(xml).toContain('<enclosure url="https://www.ugakcent.ru/uploads/a.webp" type="image/webp"/>');
    expect(xml).toContain('<category>Экономика</category>');
    expect(xml).toContain('<media:rating scheme="urn:simple">nonadult</media:rating>');
    expect(xml).toContain('<title>Ставка ЦБ &amp; ипотека</title>');
    expect(xml).toContain('<content:encoded><![CDATA[');
  });

  it('скрипты, обработчики и javascript-ссылки вырезаны; короткие заметки пропущены', () => {
    expect(xml).not.toContain('<script');
    expect(xml).not.toContain('onclick');
    expect(xml).not.toContain('javascript:');
    expect(xml).toContain('<a href="https://www.ugakcent.ru/news">ссылка</a>');
    expect(xml).not.toContain('/news/short');
  });

  it('режим черновиков Дзена', () => {
    const draft = buildZenRss({ siteUrl: 'https://s.ru', selfUrl: 'https://s.ru/z', title: 't', description: 'd', items: [item], asDraft: true });
    expect(draft).toContain('<category>native-draft</category>');
  });

  it('sanitizeFeedHtml: div → p, картинки абсолютные', () => {
    expect(sanitizeFeedHtml('<div>Текст<img src="/a.jpg" onerror="x"></div>', 'https://s.ru')).toBe('<p>Текст<img src="https://s.ru/a.jpg"/></p>');
  });

  it('лента разбирается обратно стандартным парсером', () => {
    const parsed = parseFeedXml(xml);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].sourceUrl).toBe('https://www.ugakcent.ru/news/stavka-cb');
  });
});

describe('sitemap новостей', () => {
  it('свежая новость с news:news, старая — только адрес и дата', () => {
    const xml = buildNewsSitemap({
      siteUrl: 'https://www.ugakcent.ru',
      publicationName: 'Южный акцент',
      now: new Date('2026-12-18T12:00:00Z'),
      items: [item, { ...item, slug: 'old', publishedAt: new Date('2026-10-01T00:00:00Z'), imageUrl: null }],
    });
    expect(xml).toContain('<loc>https://www.ugakcent.ru/news/stavka-cb</loc>');
    expect(xml.match(/<news:news>/g)).toHaveLength(1);
    expect(xml).toContain('<news:name>Южный акцент</news:name>');
    expect(xml).toContain('<loc>https://www.ugakcent.ru/news/old</loc>');
    expect(xml).toContain('<image:loc>https://www.ugakcent.ru/uploads/a.webp</image:loc>');
  });
});

describe('старый режим «Переписать»: текст нейросети → HTML', () => {
  it('заголовок не дублируется в тексте, абзацы и ссылка на источник', () => {
    const r = rewriteToHtml('## Новый заголовок\n\nПервый абзац.\n\nВторой <b>абзац</b>.', 'Старый', 'https://ria.ru/1', 'RSS');
    expect(r.title).toBe('Новый заголовок');
    expect(r.html).not.toContain('Новый заголовок');
    expect(r.html).toContain('&lt;b&gt;');
    expect(r.html).toContain('Источник: <a href="https://ria.ru/1"');
    expect(r.html).toContain('>ria.ru</a>');
  });

  it('одно предложение без заголовка — заголовок прежний', () => {
    expect(rewriteToHtml('Просто текст без заголовка.', 'Старый').title).toBe('Старый');
  });
});

describe('парсер лент: картинка из media:content', () => {
  it('берёт media:content, если нет enclosure', () => {
    const xml = '<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>T</title><link>https://s.ru/1</link><media:content url="https://s.ru/i.jpg" medium="image"/></item></channel></rss>';
    expect(parseFeedXml(xml)[0].imageUrl).toBe('https://s.ru/i.jpg');
  });
});
