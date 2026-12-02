import { describe, expect, it } from 'vitest';
import { completionQuarterPassed } from '@/redesign/lib/card-visual';
import { formatCompactPrice, formatCompactPriceRange } from '@/redesign/lib/display-price';
import { complexDataUpdatedAt, formatUpdatedAtRu } from '@/redesign/lib/complex-freshness';
import { cityLocative } from '@/redesign/lib/city-case';
import {
  calcMortgage,
  DEFAULT_MORTGAGE_PROGRAMS,
  defaultMonthlyPayment,
} from '@/redesign/components/mortgage/mortgage-math';
import { yandexRouteUrl } from '@/redesign/components/ComplexLocationSection';

const NBSP = ' ';

describe('completionQuarterPassed', () => {
  const now = new Date(2026, 11, 2);
  it('прошедший квартал', () => {
    expect(completionQuarterPassed('3 кв. 2024', now)).toBe(true);
  });
  it('текущий квартал ещё не прошёл', () => {
    expect(completionQuarterPassed('4 кв. 2026', now)).toBe(false);
  });
  it('диапазон — по самому позднему кварталу', () => {
    expect(completionQuarterPassed('1 кв. 2024 – 1 кв. 2027', now)).toBe(false);
    expect(completionQuarterPassed('1 кв. 2024 – 2 кв. 2025', now)).toBe(true);
  });
  it('без квартала — не утверждаем', () => {
    expect(completionQuarterPassed('Строится', now)).toBe(false);
    expect(completionQuarterPassed('', now)).toBe(false);
  });
});

describe('defaultMonthlyPayment', () => {
  it('та же формула и параметры, что у калькулятора по умолчанию', () => {
    const price = 7_980_000;
    const expected = calcMortgage({ price, downPayment: price * 0.2, years: 20, ratePct: DEFAULT_MORTGAGE_PROGRAMS[0].rate }).monthlyPayment;
    expect(defaultMonthlyPayment(price, DEFAULT_MORTGAGE_PROGRAMS)).toBeCloseTo(expected, 6);
  });
  it('ставка — первая программа из настроек', () => {
    const a = defaultMonthlyPayment(5_000_000, [{ name: 'X', rate: 10 }]);
    const b = defaultMonthlyPayment(5_000_000, [{ name: 'Y', rate: 6 }]);
    expect(a!).toBeGreaterThan(b!);
  });
  it('нет цены — нет строки', () => {
    expect(defaultMonthlyPayment(0, DEFAULT_MORTGAGE_PROGRAMS)).toBeNull();
    expect(defaultMonthlyPayment(null, DEFAULT_MORTGAGE_PROGRAMS)).toBeNull();
  });
});

describe('formatCompactPrice', () => {
  it('формат шахматки: два знака до 10 млн', () => {
    expect(formatCompactPrice(7_980_000, 'от')).toBe(`от 7,98${NBSP}млн${NBSP}₽`);
    expect(formatCompactPrice(25_400_000, 'до')).toBe(`до 25,4${NBSP}млн${NBSP}₽`);
  });
  it('скрытая цена', () => {
    expect(formatCompactPrice(0, 'от')).toBe('Цена по запросу');
  });
  it('диапазон', () => {
    expect(formatCompactPriceRange(7_980_000, 12_500_000)).toBe(`от 7,98${NBSP}млн${NBSP}₽ до 12,5${NBSP}млн${NBSP}₽`);
    expect(formatCompactPriceRange(7_980_000, 7_980_000)).toBe(`7,98${NBSP}млн${NBSP}₽`);
  });
});

describe('complex freshness', () => {
  it('самая поздняя дата из полей ЖК', () => {
    const d = complexDataUpdatedAt({ updatedAt: '2026-11-27T07:15:59.831Z', lastSyncedAt: '2026-12-02T09:03:00.000Z' });
    expect(d?.toISOString()).toBe('2026-12-02T09:03:00.000Z');
    expect(complexDataUpdatedAt({})).toBeNull();
  });
  it('«2 декабря в 12:03» по Москве', () => {
    const now = new Date('2026-12-02T10:00:00Z');
    expect(formatUpdatedAtRu(new Date('2026-12-02T09:03:00Z'), now)).toBe('2 декабря в 12:03');
    expect(formatUpdatedAtRu(new Date('2025-12-02T09:03:00Z'), now)).toBe('2 декабря 2025 в 12:03');
  });
});

describe('cityLocative', () => {
  it('города сайта', () => {
    expect(cityLocative('Анапа')).toBe('Анапе');
    expect(cityLocative('Новороссийск')).toBe('Новороссийске');
    expect(cityLocative('Майкоп')).toBe('Майкопе');
    expect(cityLocative(undefined)).toBeNull();
  });
});

describe('yandexRouteUrl', () => {
  it('маршрут до координат ЖК', () => {
    expect(yandexRouteUrl(44.875751, 37.322223)).toBe('https://yandex.ru/maps/?rtext=~44.875751,37.322223&rtt=auto');
  });
});
