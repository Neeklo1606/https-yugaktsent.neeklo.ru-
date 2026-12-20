import { pluralRu } from '@/redesign/lib/listing-format';

const FLATS = ['квартира', 'квартиры', 'квартир'] as const;

/** «18 291 квартира»: число с разрядами и верным склонением */
export function flatsCountText(n: number): string {
  return `${n.toLocaleString('ru-RU')} ${pluralRu(n, FLATS)}`;
}

/** «23 ЖК и 18 291 квартира» */
export function complexesAndFlatsText(complexes: number, flats: number): string {
  return `${complexes.toLocaleString('ru-RU')} ЖК и ${flatsCountText(flats)}`;
}

/**
 * Каталог всегда показывает один город, и его число легко принять за весь сайт.
 * Подпись рядом называет оба: «Анапа: 6 626 квартир · все города: 18 291».
 * null — сравнивать не с чем (данных нет или город один).
 */
export function cityVsAllText(city: string | null | undefined, cityFlats: number | null | undefined, allFlats: number | null | undefined): string | null {
  if (!city || cityFlats == null || allFlats == null || allFlats <= cityFlats) return null;
  return `${city}: ${flatsCountText(cityFlats)} · все города: ${allFlats.toLocaleString('ru-RU')}`;
}
