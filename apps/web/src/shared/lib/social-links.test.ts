import { describe, expect, it } from 'vitest';
import { DEFAULT_SOCIAL_URLS, socialUrl } from './social-links';

describe('socialUrl', () => {
  it('без загруженных настроек — адрес заказчика по умолчанию (MAX не пропадает из шапки)', () => {
    expect(socialUrl(undefined, 'max_url')).toBe(DEFAULT_SOCIAL_URLS.max_url);
    expect(socialUrl(new Map(), 'telegram_url')).toBe('https://t.me/ug_akcent');
  });

  it('адрес из настроек важнее умолчания', () => {
    expect(socialUrl(new Map([['max_url', ' https://max.ru/u/other ']]), 'max_url')).toBe('https://max.ru/u/other');
  });

  it('пустая строка в настройках скрывает канал', () => {
    expect(socialUrl(new Map([['youtube_url', '  ']]), 'youtube_url')).toBeUndefined();
  });

  it('Rutube без адреса по умолчанию и не-http адреса не рисуются', () => {
    expect(socialUrl(undefined, 'rutube_url')).toBeUndefined();
    expect(socialUrl(new Map([['vk_url', 'javascript:alert(1)']]), 'vk_url')).toBeUndefined();
  });
});
