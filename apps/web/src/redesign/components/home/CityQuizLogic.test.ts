import { describe, expect, it } from 'vitest';
import { pickQuizComplexes, quizSummary, recommendCity } from './CityQuizLogic';

describe('recommendCity', () => {
  it('море: Анапа, при бюджете от 8 млн — Новороссийск', () => {
    expect(recommendCity({ priority: 'sea', budget: 'lt5' }).city).toBe('Анапа');
    expect(recommendCity({ priority: 'sea', budget: '5-8' }).city).toBe('Анапа');
    expect(recommendCity({ priority: 'sea', budget: '8-12' }).city).toBe('Новороссийск');
    expect(recommendCity({ priority: 'sea', budget: 'gt12' }).city).toBe('Новороссийск');
  });

  it('город — Краснодар, природа — Майкоп', () => {
    expect(recommendCity({ priority: 'city', budget: 'gt12' }).city).toBe('Краснодар');
    expect(recommendCity({ priority: 'nature', budget: 'lt5' }).city).toBe('Майкоп');
  });

  it('инвестиции зависят от бюджета', () => {
    expect(recommendCity({ priority: 'invest', budget: '5-8' }).city).toBe('Краснодар');
    expect(recommendCity({ priority: 'invest', budget: '8-12' }).city).toBe('Анапа');
  });

  it('без ответа — Анапа, и всегда есть пояснение', () => {
    const rec = recommendCity({});
    expect(rec.city).toBe('Анапа');
    expect(rec.reason.length).toBeGreaterThan(10);
  });
});

describe('quizSummary', () => {
  it('собирает ответы для комментария к заявке', () => {
    const answers = { family: '3-4', budget: '5-8', priority: 'sea', timing: '3months' };
    expect(quizSummary(answers, recommendCity(answers))).toBe(
      '3–4 чел.; 5–8 млн; Море; В течение 3 месяцев; → Анапа',
    );
  });
});

describe('pickQuizComplexes', () => {
  const row = (name: string, city: string, price: number | null, listings = 10, extra: Record<string, unknown> = {}) => ({
    name,
    region: { name: city },
    listingPriceMin: price,
    _count: { listings },
    images: [{ url: `/${name}.jpg` }],
    housingType: 'flat',
    ...extra,
  });

  const rows = [
    row('Дорогой', 'Новороссийск', 15_000_000, 900),
    row('Южно', 'Новороссийск', 6_100_000, 267),
    row('Резиденция', 'Новороссийск', 7_300_000, 1176),
    row('Анапский', 'Анапа', 4_000_000, 500),
    row('Без фото', 'Новороссийск', 5_000_000, 50, { images: [] }),
    row('Без квартир', 'Новороссийск', 5_000_000, 0),
  ];

  it('только город рекомендации, с фото и квартирами в продаже', () => {
    const names = pickQuizComplexes(rows, 'Новороссийск', {}).map((r) => r.name);
    expect(names).toHaveLength(3);
    expect(names).not.toContain('Анапский');
    expect(names).not.toContain('Без фото');
    expect(names).not.toContain('Без квартир');
  });

  it('сначала ЖК в бюджете (по числу квартир), потом остальные по цене', () => {
    const names = pickQuizComplexes(rows, 'Новороссийск', { budget: '8-12' }).map((r) => r.name);
    expect(names).toEqual(['Резиденция', 'Южно', 'Дорогой']);
  });

  it('если в бюджет ничего не входит — ближайшие по цене', () => {
    const names = pickQuizComplexes(rows, 'Новороссийск', { budget: 'lt5' }, 2).map((r) => r.name);
    expect(names).toEqual(['Южно', 'Резиденция']);
  });

  it('апарт-отели в конце, кроме инвестиций', () => {
    const list = [row('Отель', 'Анапа', 3_000_000, 300, { housingType: 'aparthotel' }), row('Квартиры', 'Анапа', 4_000_000, 100)];
    expect(pickQuizComplexes(list, 'Анапа', { budget: '5-8' }).map((r) => r.name)).toEqual(['Квартиры', 'Отель']);
    expect(pickQuizComplexes(list, 'Анапа', { budget: '5-8', priority: 'invest' }).map((r) => r.name)).toEqual(['Отель', 'Квартиры']);
  });

  it('пусто, если в городе нет подходящих ЖК', () => {
    expect(pickQuizComplexes(rows, 'Майкоп', {})).toEqual([]);
  });
});
