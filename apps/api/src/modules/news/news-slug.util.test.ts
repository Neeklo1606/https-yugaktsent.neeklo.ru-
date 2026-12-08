import { describe, expect, it } from 'vitest';
import { normalizeNewsSlug, slugifyNewsTitle, uniqueNewsSlug } from './news-slug.util';

describe('адрес страницы новости', () => {
  it('латиница из русского заголовка', () => {
    expect(slugifyNewsTitle('Старт продаж в ЖК «Море»!')).toBe('start-prodazh-v-zhk-more');
  });
  it('пустой адрес — из заголовка, введённый — чистится', () => {
    expect(normalizeNewsSlug('', 'Ипотека 2027')).toBe('ipoteka-2027');
    expect(normalizeNewsSlug('  Моя Новость ', 'x')).toBe('moya-novost');
    expect(normalizeNewsSlug(null, '!!!')).toBe('novost');
  });
  it('занятый адрес получает номер', async () => {
    const taken = new Set(['a', 'a-2']);
    expect(await uniqueNewsSlug('a', async (s) => taken.has(s))).toBe('a-3');
    expect(await uniqueNewsSlug('b', async (s) => taken.has(s))).toBe('b');
  });
});
