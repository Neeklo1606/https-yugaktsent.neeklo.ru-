import { describe, expect, it } from 'vitest';
import { cityVsAllText, complexesAndFlatsText, flatsCountText } from './catalog-totals';

/** toLocaleString ставит неразрывный пробел — в проверке сводим к обычному */
const norm = (s: string | null) => s?.replace(/[\u00a0\u202f]/g, ' ') ?? null;

describe('подписи с числом квартир', () => {
  it('склонение по последней цифре', () => {
    expect(norm(flatsCountText(18291))).toBe('18 291 квартира');
    expect(norm(flatsCountText(6626))).toBe('6 626 квартир');
    expect(norm(flatsCountText(312))).toBe('312 квартир');
    expect(norm(flatsCountText(2643))).toBe('2 643 квартиры');
  });
  it('ЖК и квартиры', () => {
    expect(norm(complexesAndFlatsText(23, 18291))).toBe('23 ЖК и 18 291 квартира');
  });
  it('город и все города', () => {
    expect(norm(cityVsAllText('Анапа', 6626, 18291))).toBe('Анапа: 6 626 квартир · все города: 18 291');
  });
  it('нечего сравнивать — подписи нет', () => {
    expect(cityVsAllText('Анапа', 6626, 6626)).toBeNull();
    expect(cityVsAllText('Анапа', undefined, 18291)).toBeNull();
    expect(cityVsAllText(null, 6626, 18291)).toBeNull();
  });
});
