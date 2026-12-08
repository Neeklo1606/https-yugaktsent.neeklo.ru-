import { describe, expect, it } from 'vitest';
import {
  bestFaqAnswer,
  buildComplexStats,
  dedupeHighlights,
  faqChipLabel,
  highlightIcon,
  isCityOnly,
  joinAddress,
  lngLatToWorld,
  searchFaq,
  splitDescription,
  splitPricePrefix,
  twoGisRouteUrl,
  yandexSearchUrl,
} from './complex-about';
import { DEFAULT_MORTGAGE_PROGRAMS, defaultMonthlyPayment, calcMortgage } from '@/redesign/components/mortgage/mortgage-math';
import { DEFAULT_ESTIMATE_RATE_PCT, MORTGAGE_ESTIMATE_DISCLAIMER } from './mortgage-estimate';
import { paymentShares, priceSliderRange } from '@/redesign/components/mortgage/MortgageCalculator';

describe('buildComplexStats', () => {
  it('строит цифры только из имеющихся данных', () => {
    const stats = buildComplexStats({
      deadline: '1 кв. 2027',
      buildingNames: ['Корпус 1', 'Корпус 2', 'Корпус 3'],
      housesCount: 3,
      priceFromText: 'от 8,93 млн ₽',
      priceToText: 'до 23,5 млн ₽',
      availableCount: 21,
      housingType: 'aparthotel',
    });
    expect(stats.map((s) => s.key)).toEqual(['deadline', 'buildings', 'price', 'available']);
    expect(stats[1]).toMatchObject({ value: '3', label: 'корпуса' });
    expect(stats[2]).toMatchObject({ prefix: 'от', value: '8,93 млн ₽', sub: 'до 23,5 млн ₽' });
    expect(stats[3]).toMatchObject({ value: '21', label: 'апартамент в продаже' });
  });

  it('литер с секциями считает домами, секции — припиской', () => {
    const [s] = buildComplexStats({ buildingNames: ['Литер 1, секция 1', 'Литер 1, секция 2', 'Литер 2'], housesCount: 2 });
    expect(s).toMatchObject({ value: '2', label: 'дома', sub: '3 секции' });
  });

  it('пропускает пустые, прочерки и «цена по запросу»', () => {
    expect(buildComplexStats({ deadline: '—', priceFromText: 'Цена по запросу', availableCount: 0 })).toEqual([]);
  });

  it('квартиры склоняет по числу', () => {
    expect(buildComplexStats({ availableCount: 5 })[0].label).toBe('квартир в продаже');
    expect(buildComplexStats({ availableCount: 2 })[0].label).toBe('квартиры в продаже');
  });
});

describe('splitPricePrefix', () => {
  it('отделяет «от/до»', () => {
    expect(splitPricePrefix('от 7 млн ₽')).toEqual({ prefix: 'от', value: '7 млн ₽' });
    expect(splitPricePrefix('7 млн ₽')).toEqual({ value: '7 млн ₽' });
  });
});

describe('splitDescription', () => {
  it('короткое описание целиком', () => {
    const r = splitDescription('Первый.\n\nВторой.');
    expect(r.paragraphs).toHaveLength(2);
    expect(r.previewCount).toBe(2);
  });
  it('длинное — первые абзацы до лимита, но не меньше одного', () => {
    const long = ['а'.repeat(300), 'б'.repeat(300), 'в'.repeat(300)].join('\n\n');
    expect(splitDescription(long, 420).previewCount).toBe(1);
    expect(splitDescription('я'.repeat(1000), 420).previewCount).toBe(1);
  });
});

describe('highlightIcon и dedupeHighlights', () => {
  it('подбирает иконку по словам', () => {
    expect(highlightIcon('Бассейн во дворе около 2 700 м²')).toBe('pool');
    expect(highlightIcon('Около 7 минут пешком до пляжа')).toBe('beach');
    expect(highlightIcon('Территория около 10 га')).toBe('area');
    expect(highlightIcon('Апарт-отель категории 4★')).toBe('star');
    expect(highlightIcon('Подземный паркинг')).toBe('parking');
    expect(highlightIcon('Что-то своё')).toBe('home');
  });
  it('убирает дубль срока сдачи и повторы', () => {
    expect(dedupeHighlights(['Ввод в эксплуатацию — I кв. 2027', 'Бассейн', 'бассейн'], '1 кв. 2027')).toEqual(['Бассейн']);
    expect(dedupeHighlights(['Ввод в эксплуатацию — I кв. 2027'], null)).toHaveLength(1);
  });
});

describe('адрес и ссылки', () => {
  it('склеивает город и улицу без повтора', () => {
    expect(joinAddress('Анапа', 'проезд Сосновый, 10')).toBe('Анапа, проезд Сосновый, 10');
    expect(joinAddress('Анапа', 'Анапа, ул. Верхняя дорога, 76')).toBe('Анапа, ул. Верхняя дорога, 76');
    expect(joinAddress('Анапа', '—')).toBe('Анапа');
    expect(joinAddress(null, null)).toBe('');
  });
  it('узнаёт адрес «только город»', () => {
    expect(isCityOnly('Анапа', 'Анапа')).toBe(true);
    expect(isCityOnly('Анапа, ул. Ленина, 1', 'Анапа')).toBe(false);
  });
  it('2ГИС получает долготу первой', () => {
    expect(twoGisRouteUrl(44.9, 37.3)).toBe('https://2gis.ru/routeSearch/rsType/car/to/37.3,44.9');
    expect(yandexSearchUrl('Анапа, ул. Ленина')).toContain('text=%D0%90');
  });
  it('Web Mercator: начало координат в центре мира', () => {
    const p = lngLatToWorld(0, 0, 1);
    expect(p.x).toBeCloseTo(256);
    expect(p.y).toBeCloseTo(256);
  });
});

const FAQ = [
  { q: 'Сколько стоит апартамент в «Мореград»?', a: 'Цены — от 8,93 млн ₽.' },
  { q: 'Когда сдача ЖК «Мореград»?', a: 'Срок сдачи по данным застройщика — 1 кв. 2027.' },
  { q: 'Можно купить в ипотеку?', a: 'Да, апартаменты покупают в ипотеку.' },
  { q: 'Что такое эскроу-счёт и зачем он нужен?', a: 'Деньги хранятся в банке до сдачи дома.' },
];

describe('searchFaq', () => {
  it('пустой запрос — все вопросы по порядку', () => {
    expect(searchFaq(FAQ, '  ')).toBe(FAQ);
  });
  it('находит по разным формам слова', () => {
    expect(searchFaq(FAQ, 'ипотека')[0]).toBe(FAQ[2]);
    expect(searchFaq(FAQ, 'эскроу')[0]).toBe(FAQ[3]);
    expect(searchFaq(FAQ, 'сдачи')[0]).toBe(FAQ[1]);
  });
  it('совпадение в вопросе выше, чем в ответе', () => {
    expect(searchFaq(FAQ, 'банк')).toEqual([FAQ[3]]);
  });
  it('нет совпадений — пусто', () => {
    expect(searchFaq(FAQ, 'парковка для яхт')).toEqual([]);
  });
});

describe('bestFaqAnswer', () => {
  it('отвечает только готовым ответом', () => {
    expect(bestFaqAnswer(FAQ, 'а когда сдают дом?')).toBe(FAQ[1]);
    expect(bestFaqAnswer(FAQ, 'сколько стоит')).toBe(FAQ[0]);
  });
  it('не находит — null, без выдумок', () => {
    expect(bestFaqAnswer(FAQ, 'есть ли тренажёрный зал')).toBeNull();
    expect(bestFaqAnswer(FAQ, '')).toBeNull();
  });
});

describe('faqChipLabel', () => {
  it('убирает название ЖК и укорачивает', () => {
    expect(faqChipLabel('Когда сдача ЖК «Мореград»?')).toBe('Когда сдача?');
    expect(faqChipLabel('Сколько стоит апартамент в «Мореград»?')).toBe('Сколько стоит апартамент?');
    expect(faqChipLabel('Что такое эскроу-счёт и зачем он нужен вообще всем?').endsWith('…')).toBe(true);
  });
});

describe('ипотека: программы по умолчанию и ползунки', () => {
  it('первая — семейная с одним ребёнком, 10 %; затем 8 и 6 %; IT-ипотеки нет', () => {
    expect(DEFAULT_MORTGAGE_PROGRAMS.map((p) => p.rate)).toEqual([10, 8, 6, 20]);
    expect(DEFAULT_MORTGAGE_PROGRAMS[0].name).toBe('Семейная, 1 ребёнок');
    expect(DEFAULT_MORTGAGE_PROGRAMS.some((p) => /IT/i.test(p.name))).toBe(false);
    expect(DEFAULT_ESTIMATE_RATE_PCT).toBe(10);
    expect(MORTGAGE_ESTIMATE_DISCLAIMER).toContain('ставке 10%');
  });
  it('«Ипотека от» на карточках считается по 10 %', () => {
    const price = 8_000_000;
    expect(defaultMonthlyPayment(price, DEFAULT_MORTGAGE_PROGRAMS)).toBeCloseTo(
      calcMortgage({ price, downPayment: 1_600_000, years: 20, ratePct: 10 }).monthlyPayment,
      6,
    );
  });
  it('диапазон цены включает цену объекта', () => {
    expect(priceSliderRange(8_930_000)).toEqual({ min: 1_000_000, max: 30_000_000, step: 100_000 });
    expect(priceSliderRange(23_500_000).max).toBe(47_000_000);
    expect(priceSliderRange(0).max).toBe(30_000_000);
  });
  it('доли выплат складываются в 100 %', () => {
    const s = paymentShares(2_000_000, 8_000_000, 10_000_000);
    expect(s).toEqual({ down: 10, loan: 40, over: 50 });
    expect(paymentShares(0, 0, 0)).toEqual({ down: 0, loan: 0, over: 0 });
  });
});
