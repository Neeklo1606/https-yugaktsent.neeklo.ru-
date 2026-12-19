import { describe, expect, it } from 'vitest';
import {
  buildLanding,
  findLandingDef,
  landingDefs,
  landingJsonLd,
  normalizeLandingBlock,
  type LandingBlock,
} from './landings';

const sp = (s: string) => s.replace(/ /g, ' ');
const NOW = new Date('2026-12-18T12:00:00Z');
const ctx = { siteUrl: 'https://www.ugakcent.ru', brand: 'Южный акцент', regionIds: { anapa: 9 }, now: NOW };

function row(over: Record<string, unknown>) {
  return {
    slug: 'x',
    name: 'X',
    status: 'BUILDING',
    housingType: 'flat',
    region: { id: 9, code: 'anapa', name: 'Анапа' },
    addresses: [{ address: 'Анапа, ул. Крылова, 13' }],
    buildings: [{ deadline: '2027-04-01T00:00:00.000Z' }],
    _count: { listings: 100 },
    listingPriceMin: 8_000_000,
    listingPriceMax: 20_000_000,
    priceRanges: [{ rooms: 0, priceMin: 8_274_750 }, { rooms: 1, priceMin: 7_980_000 }, { rooms: 21, priceMin: 11_671_000 }],
    content: { builderName: 'ГК ССК' },
    ...over,
  };
}

const blocks = [
  row({ slug: 'bereg', name: 'На высоком берегу' }),
  row({ slug: 'korsakov', name: 'Корсаков', buildings: [{ deadline: '2026-10-01T00:00:00.000Z' }], listingPriceMin: 12_230_300, priceRanges: [{ rooms: 0, priceMin: 12_230_300 }] }),
  row({ slug: 'eden', name: 'Eden Family Hotel', housingType: 'aparthotel', content: {} }),
  row({ slug: '18-3', name: '18/3', status: 'COMPLETED', buildings: [{ deadline: '2024-07-01T00:00:00.000Z' }], priceRanges: [{ rooms: 1, priceMin: 11_622_000 }] }),
  row({ slug: 'dolina', name: 'Долина', region: { code: 'maykop', name: 'Майкоп' }, buildings: [{ deadline: '2027-01-01T00:00:00.000Z' }] }),
  row({ slug: 'sochi', name: 'Чужой', region: { code: 'sochi', name: 'Сочи' } }),
]
  .map(normalizeLandingBlock)
  .filter((b): b is LandingBlock => b != null);

const page = (path: string) => {
  const def = findLandingDef(path, NOW);
  if (!def) throw new Error(path);
  return buildLanding(def, blocks, ctx);
};

describe('normalizeLandingBlock', () => {
  it('берёт нужные поля и отбрасывает мусор', () => {
    expect(blocks[0]).toMatchObject({ slug: 'bereg', cityCode: 'anapa', builder: 'ГК ССК', count: 100, priceFrom: 8_000_000 });
    expect(blocks[0].deadlines).toEqual(['2027-04-01T00:00:00.000Z']);
    expect(normalizeLandingBlock({ slug: '../x', name: 'y' })).toBeNull();
    expect(normalizeLandingBlock(null)).toBeNull();
    expect(normalizeLandingBlock({ slug: 'hm', name: 'ЖК Хозяин Морей' })?.name).toBe('Хозяин Морей');
  });
});

describe('landingDefs', () => {
  it('адреса уникальны, человекочитаемые, годы — текущий и два следующих', () => {
    const paths = landingDefs(NOW).map((d) => d.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) expect(p).toMatch(/^\/[a-z0-9/-]+$/);
    expect(paths).toContain('/novostroyki/anapa/sdacha-2026');
    expect(paths).toContain('/novostroyki/sdacha-2028');
    expect(paths).not.toContain('/novostroyki/sdacha-2025');
    expect(findLandingDef('/novostroyki/anapa/', NOW)?.path).toBe('/novostroyki/anapa');
    expect(findLandingDef('/novostroyki/sochi', NOW)).toBeNull();
  });
});

describe('buildLanding', () => {
  it('город: H1, title с ценой «от», без апартаментов и чужих городов', () => {
    const p = page('/novostroyki/anapa');
    expect(p.h1).toBe('Новостройки Анапы');
    expect(sp(p.title)).toBe('Новостройки Анапы — цены от 8 млн ₽');
    expect(p.items.map((i) => i.slug)).toEqual(['18-3', 'bereg', 'korsakov']);
    expect(p.items.find((i) => i.slug === '18-3')?.deadline).toBe('Сдан');
    expect(p.indexable).toBe(true);
    expect(p.catalog?.href).toBe('/catalog?region_id=9');
    expect(p.description.length).toBeLessThanOrEqual(220);
    expect(sp(p.intro[0])).toContain('3 жилых комплекса в Анапе, в продаже 300 квартир');
  });

  it('комнатность: цена «от» по своей категории, ссылка в каталог с rooms', () => {
    const p = page('/novostroyki/anapa/studii');
    expect(p.items.map((i) => [i.slug, i.priceFrom])).toEqual([['bereg', 8_274_750], ['korsakov', 12_230_300]]);
    expect(p.catalog?.href).toBe('/catalog?region_id=9&rooms=0');
    expect(p.indexable).toBe(true);
  });

  it('узкий срез с одним ЖК — noindex; пустой — noindex и без каталога', () => {
    expect(page('/novostroyki/anapa/sdacha-2026').items).toHaveLength(1);
    expect(page('/novostroyki/anapa/sdacha-2026').indexable).toBe(false);
    const empty = page('/novostroyki/krasnodar');
    expect(empty.items).toHaveLength(0);
    expect(empty.indexable).toBe(false);
    expect(empty.catalog).toBeNull();
  });

  it('срок сдачи: сданные не попадают, квартал в карточке', () => {
    const p = page('/novostroyki/sdacha-2027');
    expect(p.items.map((i) => i.slug).sort()).toEqual(['bereg', 'dolina', 'eden']);
    expect(sp(p.items.find((i) => i.slug === 'bereg')!.deadline!)).toBe('II кв. 2027');
    expect(p.faq.some((f) => f.q.includes('сдаются в 2027 году'))).toBe(true);
  });

  it('у моря — только приморские города', () => {
    const slugs = page('/novostroyki/u-morya').items.map((i) => i.slug);
    expect(slugs).toContain('eden');
    expect(slugs).not.toContain('dolina');
  });

  it('апартаменты: честно про ипотеку', () => {
    const p = page('/novostroyki/anapa/apartamenty');
    expect(p.items.map((i) => i.slug)).toEqual(['eden']);
    expect(p.faq.some((f) => f.a.includes('не распространяются'))).toBe(true);
  });

  it('участки: без выдуманных лотов, индексируется как услуга', () => {
    const p = page('/uchastki/anapa');
    expect(p.items).toHaveLength(0);
    expect(p.intro[0]).toContain('нет участков');
    expect(p.indexable).toBe(true);
    expect(p.catalog).toBeNull();
    const withLand = buildLanding(findLandingDef('/uchastki/anapa', NOW)!, blocks, { ...ctx, landCount: { anapa: 3 } });
    expect(withLand.intro[0]).toContain('3 участка');
    expect(withLand.catalog?.href).toBe('/catalog?region_id=9&type=land');
  });

  it('«Как мы работаем»: шаги и адрес офиса из настроек', () => {
    const p = buildLanding(findLandingDef('/kak-my-rabotaem', NOW)!, blocks, { ...ctx, address: 'г. Анапа, ул. Терская, 88', workHours: 'Пн-Пт 9:00-18:00' });
    expect(p.sections[0].items.length).toBeGreaterThanOrEqual(5);
    expect(p.faq.find((f) => f.q === 'Где находится офис?')?.a).toContain('Терская');
  });
});

describe('landingJsonLd', () => {
  it('CollectionPage + ItemList + BreadcrumbList + FAQPage', () => {
    const p = page('/novostroyki/anapa/studii');
    const j = landingJsonLd(p, ctx);
    const graph = j['@graph'] as Record<string, unknown>[];
    expect(graph.map((g) => g['@type'])).toEqual(['CollectionPage', 'ItemList', 'BreadcrumbList', 'FAQPage']);
    const crumbs = (graph[2].itemListElement as { item: string }[]).map((i) => i.item);
    expect(crumbs).toEqual([
      'https://www.ugakcent.ru/',
      'https://www.ugakcent.ru/novostroyki',
      'https://www.ugakcent.ru/novostroyki/anapa',
      'https://www.ugakcent.ru/novostroyki/anapa/studii',
    ]);
    expect(JSON.parse(JSON.stringify(j))).toEqual(j);
  });

  it('участок — Service, «Как мы работаем» — HowTo', () => {
    expect(JSON.stringify(landingJsonLd(page('/uchastki/maykop'), ctx))).toContain('"serviceType":"Подбор земельного участка"');
    expect(JSON.stringify(landingJsonLd(page('/kak-my-rabotaem'), ctx))).toContain('"@type":"HowTo"');
  });
});
