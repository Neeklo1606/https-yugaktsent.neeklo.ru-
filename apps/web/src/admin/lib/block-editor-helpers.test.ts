import { describe, expect, it } from 'vitest';
import { absoluteMediaUrl, parseCoordinates, splitCoordinatePair, yandexMapsPointUrl } from './block-editor-helpers';

describe('координаты ЖК', () => {
  it('пусто — точку не трогаем', () => {
    expect(parseCoordinates('', ' ')).toEqual({ kind: 'empty' });
  });
  it('обычные координаты Анапы, запятая как десятичный знак', () => {
    expect(parseCoordinates('44.8956', '37,3163')).toEqual({ kind: 'ok', lat: 44.8956, lng: 37.3163 });
  });
  it('заполнено одно поле — ошибка', () => {
    expect(parseCoordinates('44.89', '')).toMatchObject({ kind: 'error' });
  });
  it('перепутаны широта и долгота', () => {
    const r = parseCoordinates('37.3163', '44.8956');
    expect(r.kind).toBe('error');
    expect(r.kind === 'error' && r.message).toMatch(/перепутаны/);
  });
  it('не числа и точка вне России', () => {
    expect(parseCoordinates('abc', '37')).toMatchObject({ kind: 'error' });
    expect(parseCoordinates('10', '10')).toMatchObject({ kind: 'error' });
  });
  it('пара из Яндекс.Карт делится на два поля', () => {
    expect(splitCoordinatePair('44.895600, 37.316300')).toEqual({ lat: '44.895600', lng: '37.316300' });
    expect(splitCoordinatePair('44,8956 37,3163')).toEqual({ lat: '44.8956', lng: '37.3163' });
    expect(splitCoordinatePair('44.8956')).toBeNull();
    expect(splitCoordinatePair('44,8956')).toBeNull();
  });
  it('ссылка на точку', () => {
    expect(yandexMapsPointUrl(44.9, 37.3)).toBe('https://yandex.ru/maps/?pt=37.3,44.9&z=16&l=map');
  });
});

describe('адрес обложки', () => {
  it('фото из галереи /uploads/… получает адрес сайта', () => {
    expect(absoluteMediaUrl('/uploads/media/a.jpg', 'https://yugaktsent.neeklo.ru/')).toBe('https://yugaktsent.neeklo.ru/uploads/media/a.jpg');
  });
  it('полные ссылки не меняются', () => {
    expect(absoluteMediaUrl('https://cdn.ru/a.jpg', 'https://x.ru')).toBe('https://cdn.ru/a.jpg');
    expect(absoluteMediaUrl('', 'https://x.ru')).toBe('');
  });
});
