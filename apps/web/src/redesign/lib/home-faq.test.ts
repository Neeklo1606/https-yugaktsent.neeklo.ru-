import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_FAQ, homeFaqToText, parseHomeFaq } from './home-faq';

describe('parseHomeFaq', () => {
  it('пустое поле — стандартный список', () => {
    expect(parseHomeFaq('')).toBe(DEFAULT_HOME_FAQ);
    expect(parseHomeFaq(undefined)).toBe(DEFAULT_HOME_FAQ);
  });
  it('вопрос первой строкой, ответ дальше, блоки через пустую строку', () => {
    const items = parseHomeFaq('Вопрос 1?\nОтвет 1.\nПродолжение.\r\n\r\nВопрос 2?\nОтвет 2.\n\nБез ответа');
    expect(items).toEqual([
      { q: 'Вопрос 1?', a: 'Ответ 1. Продолжение.' },
      { q: 'Вопрос 2?', a: 'Ответ 2.' },
    ]);
  });
  it('текст по умолчанию разбирается обратно в тот же список', () => {
    expect(parseHomeFaq(homeFaqToText(DEFAULT_HOME_FAQ))).toEqual(DEFAULT_HOME_FAQ);
  });
});
