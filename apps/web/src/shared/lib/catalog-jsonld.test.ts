import { describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- .mjs без типов
// @ts-ignore
import { catalogJsonLd } from '../../../scripts/prerender-seo.mjs';

describe('catalogJsonLd (С3 акта 02.12)', () => {
  it('крошки и список ЖК со ссылками на страницы', () => {
    const ld = catalogJsonLd('https://example.ru', [
      { slug: 'сердце', name: 'Сердце', city: 'Анапа' },
      { slug: 'без-города', name: 'Без города', city: null },
      { slug: '', name: 'Пустой' },
    ]);
    expect(ld[0]['@type']).toBe('BreadcrumbList');
    expect(ld[0].itemListElement[1].item).toBe('https://example.ru/catalog');
    const list = ld[1];
    expect(list['@type']).toBe('ItemList');
    expect(list.numberOfItems).toBe(2);
    expect(list.itemListElement[0]).toMatchObject({
      position: 1,
      url: `https://example.ru/complex/${encodeURIComponent('сердце')}`,
      name: 'ЖК «Сердце», Анапа',
    });
    expect(list.itemListElement[1].name).toBe('ЖК «Без города»');
  });

  it('без списка ЖК — только крошки', () => {
    expect(catalogJsonLd('https://example.ru', [])).toHaveLength(1);
  });
});
