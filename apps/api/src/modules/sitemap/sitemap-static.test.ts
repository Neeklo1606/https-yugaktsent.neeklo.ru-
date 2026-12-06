import { describe, expect, it } from 'vitest';
import { STATIC_SITEMAP_PATHS } from './sitemap.service';

describe('STATIC_SITEMAP_PATHS', () => {
  it('нет несуществующих и редиректных адресов (06.12: /belgorod отдавал 404)', () => {
    for (const p of ['/belgorod', '/catalog/houses', '/catalog/land', '/catalog/commercial']) {
      expect(STATIC_SITEMAP_PATHS).not.toContain(p);
    }
  });

  it('юридические страницы и главная на месте', () => {
    expect(STATIC_SITEMAP_PATHS).toEqual(expect.arrayContaining(['/', '/catalog', '/privacy', '/personal-data-consent', '/cookies', '/terms']));
  });
});
