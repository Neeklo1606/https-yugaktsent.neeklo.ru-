import { describe, expect, it } from 'vitest';
import { isTabActive, isTypingTarget } from './mobile-tab-bar';

describe('нижнее меню', () => {
  it('главная активна только на корне', () => {
    expect(isTabActive('/', '/')).toBe(true);
    expect(isTabActive('/', '/catalog')).toBe(false);
  });

  it('раздел активен на своих подстраницах, но не на похожих адресах', () => {
    expect(isTabActive('/catalog', '/catalog')).toBe(true);
    expect(isTabActive('/catalog', '/catalog/anapa')).toBe(true);
    expect(isTabActive('/map', '/mapping')).toBe(false);
    expect(isTabActive('/favorites', '/favorites')).toBe(true);
  });

  it('клавиатуру открывают только текстовые поля', () => {
    const make = (html: string) => {
      const d = document.createElement('div');
      d.innerHTML = html;
      return d.firstElementChild;
    };
    expect(isTypingTarget(make('<input type="search">'))).toBe(true);
    expect(isTypingTarget(make('<input>'))).toBe(true);
    expect(isTypingTarget(make('<input type="tel">'))).toBe(true);
    expect(isTypingTarget(make('<textarea></textarea>'))).toBe(true);
    expect(isTypingTarget(make('<input type="checkbox">'))).toBe(false);
    expect(isTypingTarget(make('<button>Ок</button>'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
