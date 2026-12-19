import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANALYTICS_CONSENT_KEY } from './analytics-consent';
import { goalForHref, reachGoal, setMetrikaCounter } from './metrika-goals';

type W = Window & { ym?: unknown };

afterEach(() => {
  localStorage.clear();
  setMetrikaCounter(null);
  delete (window as W).ym;
});

describe('reachGoal', () => {
  it('без согласия на cookie цель не отправляется', () => {
    const ym = vi.fn();
    (window as W).ym = ym;
    setMetrikaCounter(114195169);
    expect(reachGoal('lead_submit')).toBe(false);
    localStorage.setItem(ANALYTICS_CONSENT_KEY, 'no');
    expect(reachGoal('lead_submit')).toBe(false);
    expect(ym).not.toHaveBeenCalled();
  });

  it('без загруженного счётчика — ничего', () => {
    localStorage.setItem(ANALYTICS_CONSENT_KEY, 'yes');
    expect(reachGoal('phone_click')).toBe(false);
  });

  it('согласие и счётчик — reachGoal с параметрами', () => {
    const ym = vi.fn();
    (window as W).ym = ym;
    localStorage.setItem(ANALYTICS_CONSENT_KEY, 'yes');
    setMetrikaCounter(114195169);
    expect(reachGoal('lead_submit', { source: 'quiz' })).toBe(true);
    expect(ym).toHaveBeenCalledWith(114195169, 'reachGoal', 'lead_submit', { source: 'quiz' });
  });
});

describe('goalForHref', () => {
  it('телефон и мессенджеры', () => {
    expect(goalForHref('tel:+78002345715')).toBe('phone_click');
    expect(goalForHref('https://t.me/ug_akcent')).toBe('messenger_click');
    expect(goalForHref('https://max.ru/u/abc')).toBe('messenger_click');
    expect(goalForHref('https://vk.ru/ug_novostroyki')).toBe('messenger_click');
    expect(goalForHref('/catalog')).toBeNull();
    expect(goalForHref(null)).toBeNull();
  });
});
