import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { adminErrorText } from './admin-error';

describe('текст ошибки в админке', () => {
  it('русское сообщение сервера показываем как есть', () => {
    expect(adminErrorText(new ApiError(400, '{"statusCode":400,"message":"Укажите заголовок новости"}'))).toBe('Укажите заголовок новости');
    expect(adminErrorText(new ApiError(400, '{"message":["Ставка — число","Нет названия"]}'))).toBe('Ставка — число; Нет названия');
  });
  it('английское — заменяем объяснением по коду', () => {
    expect(adminErrorText(new ApiError(400, '{"message":["url must be a URL address"]}'))).toMatch(/Проверьте заполнение/);
    expect(adminErrorText(new ApiError(401, ''))).toMatch(/Войдите/);
    expect(adminErrorText(new ApiError(403, 'Forbidden resource'))).toMatch(/прав/);
    expect(adminErrorText(new ApiError(502, '<html>Bad gateway</html>'))).toMatch(/сервере/);
  });
  it('нет сети', () => {
    expect(adminErrorText(new TypeError('Failed to fetch'))).toMatch(/связи/);
  });
  it('обычная ошибка с русским текстом и запасной вариант', () => {
    expect(adminErrorText(new Error('Исправьте координаты'))).toBe('Исправьте координаты');
    expect(adminErrorText(new Error('boom'), 'Не вышло')).toBe('Не вышло');
    expect(adminErrorText(null)).toBe('Не удалось сохранить');
  });
});
