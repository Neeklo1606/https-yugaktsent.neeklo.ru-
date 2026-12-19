import { describe, expect, it } from 'vitest';
// @ts-ignore — .mjs без типов
import { buildLlmsFullTxt, buildLlmsTxt, buildRobotsTxt, staticShellHtml } from '../../../scripts/prerender-seo.mjs';

const settings = {
  phone_main: '8 (800) 234-57-15',
  email: 'ug.akcent@gmail.com',
  address: 'г. Анапа, ул. Терская, 88',
  work_hours: 'Пн-Пт 9:00-18:00',
  legal_entity: 'ИП Гончаров Владислав Артемович',
  inn: '860322641351',
  ogrn: '323237500069305',
  telegram_url: 'https://t.me/ug_akcent',
  rutube_url: '',
};

const complexes = [
  {
    slug: 'bereg',
    name: 'На высоком берегу',
    city: 'Анапа',
    address: 'Анапа, ул. Крылова, 13',
    priceFrom: 7_980_000,
    priceTo: 21_136_500,
    count: 1778,
    raw: {
      status: 'BUILDING',
      content: { builderName: 'ГК ССК', highlights: ['Первая линия'] },
      buildings: [{ deadline: '2027-04-01T00:00:00.000Z' }],
      priceRanges: [{ rooms: 0, priceMin: 8_274_750 }, { rooms: 21, priceMin: 11_671_000 }, { rooms: 2, priceMin: 10_000_000 }],
    },
  },
];

describe('llms-full.txt', () => {
  const txt: string = buildLlmsFullTxt({
    siteUrl: 'https://www.ugakcent.ru',
    siteBrand: 'Южный акцент',
    settings,
    complexes,
    landings: [{ path: '/novostroyki/anapa', h1: 'Новостройки Анапы' }],
    homeFaq: [{ q: 'В каких городах?', a: 'Анапа, Новороссийск, Краснодар, Майкоп.' }],
    howto: { steps: ['Заявка.', 'Подбор.'], faq: [] },
    now: new Date('2026-12-18T10:00:00Z'),
  });

  it('реквизиты, дата обновления, каналы без пустых', () => {
    expect(txt).toContain('Данные обновлены: 2026-12-18');
    expect(txt).toContain('- ОГРНИП: 323237500069305');
    expect(txt).toContain('- Оператор: ИП Гончаров Владислав Артемович');
    expect(txt).toContain('Telegram https://t.me/ug_akcent');
    expect(txt).not.toContain('Rutube');
  });

  it('ЖК: застройщик, срок, цены по комнатности (минимум по 2-комн.)', () => {
    expect(txt).toContain('### ЖК «На высоком берегу», Анапа');
    expect(txt).toContain('- Застройщик: ГК ССК');
    expect(txt).toContain('сдача корпусов: II кв. 2027');
    expect(txt).toMatch(/студии от 8\s274\s750 ₽; 2-комн\. от 10\s000\s000 ₽/);
    expect(txt).toContain('- Анапа: 1 ЖК, квартир в продаже: 1');
    expect(txt).toContain('https://www.ugakcent.ru/novostroyki/anapa');
  });

  it('как купить и вопросы', () => {
    expect(txt).toContain('1. Заявка.');
    expect(txt).toContain('### В каких городах?');
  });
});

describe('llms.txt', () => {
  it('ссылки на подборки и полную версию', () => {
    const txt: string = buildLlmsTxt({
      siteUrl: 'https://www.ugakcent.ru',
      siteBrand: 'Южный акцент',
      settings,
      complexes,
      landings: [{ path: '/novostroyki/u-morya', h1: 'Квартиры у моря' }],
      now: new Date('2026-12-18T10:00:00Z'),
    });
    expect(txt).toContain('- [Квартиры у моря](https://www.ugakcent.ru/novostroyki/u-morya)');
    expect(txt).toContain('/llms-full.txt');
    expect(txt).toContain('Данные обновлены: 2026-12-18.');
  });
});

describe('robots.txt', () => {
  const txt: string = buildRobotsTxt('https://www.ugakcent.ru');
  it('поисковые и ИИ-боты допущены, служебное закрыто в каждой группе', () => {
    for (const bot of ['Yandex', 'Googlebot', 'GPTBot', 'OAI-SearchBot', 'PerplexityBot', 'ClaudeBot', 'Google-Extended']) {
      const group = txt.split('\n\n').find((g) => g.startsWith(`User-agent: ${bot}\n`));
      expect(group, bot).toBeDefined();
      expect(group).toContain('Allow: /');
      expect(group).toContain('Disallow: /admin');
      expect(group).not.toMatch(/Disallow: \/\n|Disallow: \/$/);
    }
    expect(txt).toContain('Clean-param: utm_source&');
    expect(txt).toContain('Sitemap: https://www.ugakcent.ru/sitemap.xml');
  });
});

describe('staticShellHtml для посадочных', () => {
  it('крошки, список ЖК, шаги и FAQ — текстом в HTML', () => {
    const html: string = staticShellHtml({
      h1: 'Студии в новостройках Анапы',
      crumbs: [['/novostroyki', 'Новостройки']],
      items: [{ slug: 'bereg', name: 'На высоком берегу', city: 'Анапа', priceFrom: 8_274_750, deadline: 'II кв. 2027', builder: 'ГК ССК' }],
      sections: [{ title: 'Шаги', items: ['Заявка'] }],
      faq: [{ q: 'Сколько стоят студии?', a: 'От 8,27 млн ₽.' }],
    });
    expect(html).toContain('<nav class="st-crumbs"><a href="/">Главная</a> / <a href="/novostroyki">Новостройки</a></nav>');
    expect(html).toContain('<a href="/complex/bereg">ЖК «На высоком берегу»</a> · Анапа · от 8');
    expect(html).toContain('сдача II кв. 2027');
    expect(html).toContain('<h3>Сколько стоят студии?</h3><p>От 8,27 млн ₽.</p>');
    expect(html).toContain('<ol><li>Заявка</li></ol>');
  });
});
