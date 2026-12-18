import { describe, expect, it } from 'vitest';
// @ts-ignore — .mjs-скрипт пререндера без типов
import { fitTitle, htmlToParagraphs } from '../../../scripts/prerender-seo.mjs';

describe('пререндер новостей', () => {
  it('htmlToParagraphs: абзацы из HTML админки, без тегов и скриптов', () => {
    const html = '<p>Первый&nbsp;абзац &laquo;ЖК&raquo;</p><p>Второй<br>третий</p><script>alert(1)</script><ul><li>пункт</li></ul>';
    expect(htmlToParagraphs(html)).toEqual(['Первый абзац «ЖК»', 'Второй', 'третий', 'пункт']);
    expect(htmlToParagraphs('')).toEqual([]);
  });

  it('fitTitle: не длиннее 65 знаков — сначала без бренда, потом по слову', () => {
    expect(fitTitle('Короткая новость', 'Южный акцент')).toBe('Короткая новость | Южный акцент');
    const mid = 'Ставки по семейной ипотеке в декабре: что изменилось для покупателей';
    expect(mid.length).toBeLessThanOrEqual(70);
    const t = fitTitle(mid, 'Южный акцент');
    expect(t.length).toBeLessThanOrEqual(65);
    expect(t.endsWith('…') || !t.includes('|')).toBe(true);
    const long = 'Очень длинный заголовок новости про новостройки Анапы и Новороссийска с подробностями';
    const cut = fitTitle(long, 'Южный акцент');
    expect(cut.length).toBeLessThanOrEqual(65);
    expect(cut.endsWith('…')).toBe(true);
  });
});
