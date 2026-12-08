import { describe, expect, it } from 'vitest';
import { jsonSettingError, parseRateRows, serializeRateRows } from './mortgage-settings-form';

describe('таблица «Ипотека» в настройках', () => {
  it('пустая настройка — пустая таблица', () => {
    expect(parseRateRows('')).toEqual([]);
    expect(parseRateRows(undefined)).toEqual([]);
    expect(parseRateRows('{битый')).toEqual([]);
  });

  it('JSON из настроек раскладывается по строкам, ставка с запятой', () => {
    expect(parseRateRows('[{"name":"Семейная","rate":6,"note":"с детьми"},{"name":"IT","rate":5.5}]')).toEqual([
      { name: 'Семейная', rate: '6', note: 'с детьми' },
      { name: 'IT', rate: '5,5', note: '' },
    ]);
  });

  it('строки → JSON в формате калькулятора; запятая и знак % в ставке понимаются', () => {
    const res = serializeRateRows(
      [
        { name: ' Семейная ', rate: '6', note: 'с детьми' },
        { name: 'IT-ипотека', rate: '5,9 %', note: '' },
        { name: '', rate: '', note: '' },
      ],
      { withNote: true },
    );
    expect(res.error).toBeNull();
    expect(JSON.parse(res.value)).toEqual([
      { name: 'Семейная', rate: 6, note: 'с детьми' },
      { name: 'IT-ипотека', rate: 5.9 },
    ]);
  });

  it('у банков примечание не сохраняется', () => {
    expect(JSON.parse(serializeRateRows([{ name: 'Сбер', rate: '5', note: 'x' }], { withNote: false }).value)).toEqual([
      { name: 'Сбер', rate: 5 },
    ]);
  });

  it('пустой список сохраняется пустой строкой — калькулятор берёт значения по умолчанию', () => {
    expect(serializeRateRows([], { withNote: true })).toEqual({ value: '', error: null });
  });

  it('ошибки заполнения — понятным текстом', () => {
    expect(serializeRateRows([{ name: '', rate: '6', note: '' }], { withNote: true }).error).toMatch(/название/);
    expect(serializeRateRows([{ name: 'Семейная', rate: 'шесть', note: '' }], { withNote: true }).error).toMatch(/ставка/);
    expect(serializeRateRows([{ name: 'Семейная', rate: '', note: '' }], { withNote: true }).error).toMatch(/ставка/);
    expect(serializeRateRows([{ name: 'Семейная', rate: '120', note: '' }], { withNote: true }).error).toMatch(/0 до 100/);
  });

  it('JSON-поля настроек проверяются перед сохранением', () => {
    expect(jsonSettingError('FAQ', '')).toBeNull();
    expect(jsonSettingError('FAQ', '[{"q":"a","a":"b"}]')).toBeNull();
    expect(jsonSettingError('FAQ', '[{"q":')).toMatch(/JSON/);
  });
});
