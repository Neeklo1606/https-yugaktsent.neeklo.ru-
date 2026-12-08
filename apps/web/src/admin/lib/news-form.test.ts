import { describe, expect, it } from 'vitest';
import { newsHtmlToPlain, newsStatusView, plainToNewsHtml, seoLengthHint } from './news-form';

describe('текст новости', () => {
  it('абзацы через пустую строку становятся <p>, перенос строки — <br>', () => {
    expect(plainToNewsHtml('Первый абзац\nвторая строка\n\nВторой абзац')).toBe('<p>Первый абзац<br>вторая строка</p>\n<p>Второй абзац</p>');
  });
  it('HTML из текста экранируется, ссылки кликабельные', () => {
    expect(plainToNewsHtml('<b>x</b> и https://наш.дом.рф/obj.')).toBe(
      '<p>&lt;b&gt;x&lt;/b&gt; и <a href="https://наш.дом.рф/obj" target="_blank" rel="noopener noreferrer">https://наш.дом.рф/obj</a>.</p>',
    );
  });
  it('HTML с сервера → текст для редактора и обратно без потерь абзацев', () => {
    const plain = newsHtmlToPlain('<p>Раз &amp; два</p>\n<p>Три<br>четыре</p>');
    expect(plain).toBe('Раз & два\n\nТри\nчетыре');
    expect(plainToNewsHtml(plain)).toBe('<p>Раз &amp; два</p>\n<p>Три<br>четыре</p>');
  });
  it('обычный текст без тегов не трогается', () => {
    expect(newsHtmlToPlain('  просто текст ')).toBe('просто текст');
    expect(newsHtmlToPlain(null)).toBe('');
  });
});

describe('подсказки SEO и статус', () => {
  it('пустые SEO-поля объясняют, что будет вместо них', () => {
    expect(seoLengthHint('title', '', 'Старт продаж').text).toMatch(/Старт продаж/);
    expect(seoLengthHint('description', '', 'x').text).toMatch(/начало текста/);
  });
  it('длина', () => {
    expect(seoLengthHint('title', 'a'.repeat(70), '').warn).toBe(true);
    expect(seoLengthHint('description', 'a'.repeat(140), '').warn).toBe(false);
    expect(seoLengthHint('description', 'коротко', '').warn).toBe(true);
  });
  it('статус как на сайте', () => {
    expect(newsStatusView({ isPublished: true, workflowStatus: 'DRAFT' }).label).toBe('На сайте');
    expect(newsStatusView({ isPublished: false, workflowStatus: 'PUBLISHED' }).label).toBe('Черновик');
    expect(newsStatusView({ isPublished: false, workflowStatus: 'ERROR' }).label).toBe('Ошибка');
  });
});
